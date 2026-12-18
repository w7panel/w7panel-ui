const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const terminalHelpers = {};
runInNewContext(ts.transpileModule(readFileSync(join(__dirname, '../src/utils/pod-terminal.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports: terminalHelpers, require: () => ({}) });

for (const name of ['webshell-tty', 'web-shell']) {
    test(`${name}: fit the container and send its latest size to each connection`, async () => {
        const element = { clientWidth: 800, clientHeight: 300 };
        const frames = [];
        const requests = [];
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
            podTerminalCommandArgs: terminalHelpers.podTerminalCommandArgs,
            ResizeObserver: class {
                constructor(callback) { this.resize = callback; observer = this; }
                observe(target) { assert.equal(target, element); }
                disconnect() { this.disconnected = true; }
            },
            WebSocket: { OPEN: 1 },
            createPanelWebSocket: async url => { requests.push(new URL(url, 'http://test')); return connections.shift(); },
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
        if (name === 'web-shell') {
            assert.equal(requests[0].pathname, '/panel-api/v1/exec');
            assert.equal(requests[0].searchParams.get('tty'), 'true');
            const args = requests[0].searchParams.getAll('command');
            assert.deepEqual(args, Array.from(terminalHelpers.podTerminalCommandArgs('/bin/sh')));
            assert.match(args[2], /export COLORTERM=truecolor/);
        } else {
            assert.equal(requests[0].pathname, '/panel-api/v1/tty');
            assert.equal(requests[0].searchParams.has('command'), false);
        }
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

test('TUI bounds short attach failures, restores the retry budget after stable output, and stops on session end', async () => {
    const file = join(__dirname, '../src/components/web-shell.vue');
    const script = readFileSync(file, 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
    const module = {};
    let timer, connections = 0, now = 0;
    const events = [];
    const component = runInNewContext(script.replace(/^import .*$/gm, '').replace('export default', 'module.exports ='), {
        module, ...terminalHelpers, URLSearchParams,
        window: { location: { protocol: 'http:', host: 'test' } },
        createPanelWebSocket: async () => {
            connections++;
            return { close() {} };
        },
        Date: { now: () => now },
        setTimeout(fn) { timer = fn; return 1; },
        clearTimeout() { timer = null; },
        setInterval: () => 1, clearInterval() {},
        console: { error() {} },
    }, { filename: file });
    const child = {
        ...component.data(), show: true, disconnectOnly: true,
        term: { write() {}, writeln() {} }, $refs: {}, $emit(name) {
            events.push(name);
        },
    };
    for (const [name, method] of Object.entries(component.methods)) child[name] = method.bind(child);
    const disconnect = () => {
        child.socket.onopen();
        child.socket.onmessage({ data: 'exec output' });
        child.socket.onclose();
    };
    const retry = async () => {
        assert.ok(timer);
        timer();
        await new Promise(resolve => setImmediate(resolve));
    };
    await child.initSocket();
    disconnect();
    await retry();
    child.socket.onopen();
    child.socket.onmessage({ data: 'tmux screen' });
    now += 10_000;
    child.socket.onclose();

    for (let i = 0; i < child.maxReconnectAttempts; i++) {
        await retry();
        disconnect();
    }
    assert.equal(connections, 7);
    assert.equal(timer, null);
    assert.match(child.disconnectReasonText, /自动重连次数已耗尽/);

    child.manualReconnect();
    await new Promise(resolve => setImmediate(resolve));
    child.socket.onopen();
    const socket = child.socket;
    const marker = terminalHelpers.TUI_SESSION_ENDED;
    socket.onmessage({ data: '\r\n' + marker.slice(0, 10) });
    socket.onmessage({ data: marker.slice(10) + '\r\n' });
    socket.onclose();
    assert.deepEqual(events, [...Array(8).fill('opened'), 'session-ended']);
    assert.equal(child.socket, null);
    assert.equal(timer, null);
});
