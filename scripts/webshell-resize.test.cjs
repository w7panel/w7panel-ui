const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

for (const name of ['webshell-tty', 'web-shell']) {
    test(`${name}: fit the container and send its latest size to each connection`, async () => {
        const element = { clientWidth: 800, clientHeight: 300 };
        const frames = [];
        const socket = () => ({
            readyState: 0,
            send(data) { frames.push(typeof data === 'string' ? data : [...new Uint16Array(data)]); },
            close() { this.readyState = 3; },
        });
        const connections = [socket(), socket()];
        let observer;
        let focusCount = 0;
        class Terminal {
            open() {}
            loadAddon(addon) { addon.term = this; }
            onData(callback) { this.input = callback; }
            focus() { focusCount++; }
            writeln() {}
            dispose() {}
        }
        class FitAddon {
            fit() {
                assert(element.clientWidth && element.clientHeight);
                this.term.rows = Math.floor(element.clientHeight / 10);
                this.term.cols = Math.floor(element.clientWidth / 10);
            }
        }
        const file = join(__dirname, '../src/components', name + '.vue');
        const script = readFileSync(file, 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
        const module = {};
        const component = runInNewContext(script.replace(/^import .*$/gm, '').replace('export default', 'module.exports ='), {
            module, Terminal, FitAddon, AdventureTime: {},
            ResizeObserver: class {
                constructor(callback) { this.resize = callback; observer = this; }
                observe(target) { assert.equal(target, element); }
                disconnect() { this.disconnected = true; }
            },
            WebSocket: { OPEN: 1 },
            createPanelWebSocket: async () => connections.shift(),
            window: { location: { protocol: 'http:', host: 'test' } },
            URLSearchParams,
            setInterval: () => 1, clearInterval() {},
            console: { log() {} },
        }, { filename: file });
        const child = {
            ...component.data(), show: true, keepAliveOnHide: true, $refs: { terminal: element },
            $nextTick: callback => callback(),
        };
        for (const [method, fn] of Object.entries(component.methods)) child[method] = fn.bind(child);
        child.initTerm();
        await child.initSocket();
        const open = () => {
            child.socket.readyState = 1;
            child.socket.onopen();
        };
        open();
        const original = child.socket;
        element.clientWidth = 650;
        observer.resize();
        observer.resize();
        assert.equal(focusCount, 1);

        child.show = false;
        component.watch.show.call(child, false);
        element.clientHeight = 0;
        observer.resize();
        assert.equal(child.socket, original);
        assert.deepEqual(frames, [[30, 80], [30, 65]]);

        child.show = true;
        element.clientHeight = 260;
        component.watch.show.call(child, true);
        observer.resize();
        child.manualReconnect();
        await new Promise(resolve => setImmediate(resolve));
        open();
        original.onclose();
        assert.notEqual(child.socket, original);
        child.term.input('echo hello\r');
        assert.deepEqual(frames, [[30, 80], [30, 65], [26, 65], [26, 65], 'echo hello\r']);

        component.beforeUnmount.call(child);
        assert.equal(observer.disconnected, true);
        assert.equal(frames.at(-1), 'exit\n');
    });
}
