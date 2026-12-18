const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const Vue = require('vue');
const { compile } = require(require.resolve('@vue/compiler-dom', { paths: [path.dirname(require.resolve('vue/package.json'))] }));
const { compileScript, parse } = require('vue/compiler-sfc');
const root = path.resolve(__dirname, '..');

function load(relative, dependencies = {}, globals = {}) {
    const source = fs.readFileSync(path.join(root, relative), 'utf8');
    const descriptor = relative.endsWith('.vue') ? parse(source, { filename: relative }).descriptor : null;
    const script = descriptor?.scriptSetup ? compileScript(descriptor, { id: relative, inlineTemplate: true }).content
        : descriptor?.script.content || source;
    const exports = {};
    vm.runInNewContext(ts.transpileModule(script, { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
    } }).outputText, {
        exports, URL, URLSearchParams, AbortController, setTimeout, clearTimeout, setInterval, clearInterval,
        WebSocket: { OPEN: 1 }, document: { getElementById: () => null },
        window: { addEventListener() {}, removeEventListener() {}, requestAnimationFrame: setImmediate, cancelAnimationFrame: clearImmediate },
        require: name => dependencies[name] || {},
        ...globals,
    }, { filename: relative });
    return { exports, source };
}
const helpers = load('src/utils/site-panel.ts').exports;
const tick = async () => {
    for (let i = 0; i < 3; i++) { await new Promise(resolve => setImmediate(resolve)); await Vue.nextTick(); }
};
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const pod = (name = 'site-pod', uid = name, id = 'container-1') => ({
    metadata: { name, uid }, spec: { containers: [{ name: 'web' }, { name: 'sidecar' }] },
    status: { phase: 'Running', containerStatuses: [
        { name: 'web', containerID: id, state: { running: {} } },
        { name: 'sidecar', containerID: 'sidecar-1', state: { running: {} } },
    ] },
});

function mountPanel(view, mode, resourceNamespace, workloadTerminal) {
    const application = { metadata: { namespace: resourceNamespace }, spec: { selector: { matchLabels: { app: 'site' } }, template: { spec: { containers: [{ name: 'web' }, { name: 'sidecar' }] } } } };
    const state = { pods: workloadTerminal?.pods || [pod()], requests: [], blocked: null, exits: [], closes: 0, streams: 0, aborts: 0, prepares: [], ends: [], shellCommands: [], targets: [] };
    const api = { async get(url) {
        state.requests.push(url);
        if (url.includes('/appgroups/')) return { data: { status: { runtime: { items: [{ kind: 'Deployment', name: url.split('/').pop().replace(/^w7ns\.tenant\./, ''), namespace: resourceNamespace }] } } } };
        if (url.includes('/deployments/')) return { data: application };
        if (url.endsWith('/pods')) {
            const block = state.blocked;
            if (block) return block.promise;
            return { data: { items: state.pods } };
        }
        throw new Error(url);
    } };
    const shell = load('src/components/web-shell.vue').exports.default;
    shell.created = function () {
        state.targets.push([this.namespace, this.pod, this.containerName, this.disconnectOnly === true]);
        state.shellCommands.push(this.defaultCommand);
        this.socket = { readyState: 1, send: value => state.exits.push(value), close: () => state.closes++ };
    };
    shell.render = () => Vue.h('div');
    const log = load('src/components/pod-log.vue', {
        '@xterm/xterm': { Terminal: class { open() {} loadAddon() {} dispose() {} reset() {} } },
        '@xterm/addon-fit': { FitAddon: class { fit() {} } },
        '@/utils/api': { k8sproxy: { async get() { state.streams++; return { data: 'log text' }; } } },
    }).exports.default;
    // Keep production initialization, DOM-ref timing, and teardown; mock the transport and xterm backend.
    log.methods.streamLog = function () { state.streams++; this.controller = { abort: () => state.aborts++ }; };
    log.render = () => Vue.h('div', { ref: 'terminal' });
    const terminalHelpers = load('src/utils/pod-terminal.ts').exports;
    terminalHelpers.prepareTui = async (target, socket, annotation) => state.prepares.push({ target, socket, annotation });
    terminalHelpers.endTui = async (target, socket) => state.ends.push({ target, socket });
    const terminal = load('src/components/pod-terminal.vue', {
        vue: Vue, '@/utils/pod-terminal': terminalHelpers, '@/components/web-shell.vue': { default: shell },
    }).exports.default;
    const loaded = load(workloadTerminal ? 'src/views/app/pages/pod-webshell.vue' : 'src/views/app/pages/site-panel.vue', {
        '@/utils/appgroup': load('src/utils/appgroup.ts').exports,
        '@/utils/site-panel': helpers, '@/utils/api': { k8sproxy: api }, '@/utils/pod-terminal': terminalHelpers,
        '@/components/pod-terminal.vue': { default: terminal }, '@/components/pod-log.vue': { default: log },
        '@/utils/auth': { getWebshell: () => workloadTerminal?.permission ?? 'true' },
    }, workloadTerminal ? {
        performance: { timeOrigin: 1 },
        window: { history: { state: workloadTerminal?.history, replaceState(next) { this.state = next; } } },
    } : {});
    const component = loaded.exports.default;
    component.mounted = () => {};
    component.render = new Function('Vue', compile(parse(loaded.source).descriptor.template.content, { mode: 'function', prefixIdentifiers: true }).code)(Vue);
    const node = () => ({ children: [], parent: null, clientWidth: 800, clientHeight: 400 });
    const renderer = Vue.createRenderer({
        createElement: node, createText: node, createComment: node, setText() {}, setElementText() {}, patchProp() {},
        insert(child, parent, anchor) { if (child.parent) child.parent.children = child.parent.children.filter(n => n !== child); child.parent = parent; const at = anchor ? parent.children.indexOf(anchor) : -1; if (at >= 0) parent.children.splice(at, 0, child); else parent.children.push(child); },
        remove(child) { if (child?.parent) child.parent.children = child.parent.children.filter(n => n !== child); },
        parentNode: child => child.parent,
        nextSibling(child) { return child?.parent?.children[child.parent.children.indexOf(child) + 1] || null; },
    });
    const app = renderer.createApp(component, workloadTerminal ? { data: application } : undefined);
    const route = Vue.reactive({ params: { group: 'site', view }, query: workloadTerminal?.query || { namespace: 'tenant', mode }, path: `/site/${view}`, fullPath: `/site/${view}`, hash: '' });
    const resolve = ({ path, query, hash }) => ({ fullPath: `${path}?${new URLSearchParams(query)}${hash}` });
    app.config.globalProperties.$router = {
        resolve,
        async replace(location) { Object.assign(route, location, resolve(location)); },
    };
    app.config.warnHandler = () => {};
    app.config.globalProperties.$route = route;
    for (const name of ['a-alert', 'a-button', 'a-spin', 'a-select', 'a-option', 'a-empty', 'a-popconfirm']) app.component(name, { name, render() { return Vue.h('div', this.$slots.default?.()); } });
    const ctx = app.mount(node());
    function child(name, predicate = () => true, instance = app._instance) {
        if (instance.type.name === name && predicate(instance.proxy)) return instance.proxy;
        function walk(vnode) {
            if (!vnode) return;
            if (vnode.component) { const found = child(name, predicate, vnode.component); if (found) return found; }
            if (Array.isArray(vnode.children)) for (const n of vnode.children) { const found = walk(n); if (found) return found; }
        }
        return walk(instance.subTree);
    }
    return { state, ctx, route, app, child };
}

const openWs = load('src/views/app/pages/pod.vue').exports.default.methods.openWs;
function rowTerminalLink(mode, containerName, webshell = 'true', status = 'RUNNING') {
    return openWs.call({
        webshell, namespaceActive: 'workloads',
        $route: { query: { namespace: 'tenant', containerName }, params: { group: 'site', kind: 'deployments', id: 'site' } },
        $router: { push: location => location },
    }, { name: 'older-pod', namespace: 'workloads', status }, mode);
}

for (const mode of ['cli', 'tui']) {
    test(`container list ${mode} opens once and reloads the explicit target without history state`, async () => {
        const location = rowTerminalLink(mode, 'sidecar');
        assert.equal(location.name, 'app-detail-pod-webshell');
        assert.deepEqual(Array.from(Object.values(location.params)), ['site', 'deployments', 'site']);
        assert.equal(location.state, undefined);
        const url = new URL('https://panel.example/app/appgroup/site/deployments/site/pod-webshell');
        url.search = new URLSearchParams(location.query);
        for (const query of [location.query, Object.fromEntries(new URL(url.href).searchParams)]) {
            const h = mountPanel('terminal', undefined, 'workloads', { query, pods: [pod(), pod('older-pod')] });
            try {
                await tick();
                assert.deepEqual(h.state.requests, ['/api/v1/namespaces/workloads/pods']);
                assert.deepEqual(h.state.targets, [['workloads', 'older-pod', 'sidecar', mode === 'tui']]);
                assert.equal(h.state.prepares.length, mode === 'tui' ? 1 : 0);
                await h.ctx.load(); await tick();
                assert.equal(h.state.targets.length, 1, 'a workload refresh does not reconnect');
                const select = h.child('a-select', control => control.$attrs.modelValue === mode);
                const nextMode = mode === 'cli' ? 'tui' : 'cli';
                select.$attrs['onUpdate:modelValue'](nextMode);
                await tick();
                assert.equal(h.state.closes, 1);
                assert.equal(h.state.targets.length, 1, 'changing mode leaves the next connection manual');
                assert.equal(h.child('a-select', control => control.$attrs.modelValue === nextMode), select);
                assert.equal(h.state.requests.length, 2, 'saving selection does not look up Pods again');
                assert.deepEqual({ ...h.route.query }, { ...query, mode: nextMode });
                const restored = mountPanel('terminal', undefined, 'workloads', {
                    query: Object.fromEntries(new URL(h.route.fullPath, url.origin).searchParams), pods: [pod(), pod('older-pod')],
                });
                try {
                    await tick();
                    assert.deepEqual(restored.state.targets, [['workloads', 'older-pod', 'sidecar', nextMode === 'tui']]);
                } finally {
                    restored.app.unmount();
                }
            } finally {
                h.app.unmount();
            }
        }
    });
}

test('app terminal restore requires permission, a matching namespace, and a usable explicit target', async () => {
    assert.equal(rowTerminalLink('cli', undefined, 'false'), undefined);
    assert.equal(rowTerminalLink('cli', undefined, 'true', 'PENDING'), undefined);
    const { query } = rowTerminalLink('tui');
    const pods = [pod(), pod('older-pod')];
    for (const [options, error] of [
        [{ query, pods, permission: 'false' }],
        [{ query: { ...query, resourceNamespace: 'different' }, pods }],
        [{ query: { ...query, containerName: 'missing' }, pods }],
        [{ query: { ...query, containerName: ['web', 'sidecar'] }, pods }],
        [{ query: { ...query, autoStart: undefined }, pods }],
        [{ query: { ...query, pod: undefined }, pods }],
        [{ query, pods: [pod()] }, /指定的 Pod「older-pod」不可用/],
    ]) {
        const h = mountPanel('terminal', undefined, 'workloads', options);
        try {
            await tick();
            assert.deepEqual(h.state.targets, []);
            assert.deepEqual(h.state.prepares, []);
            if (error) assert.match(h.ctx.error, error);
        } finally {
            h.app.unmount();
        }
    }
});

test('ordinary app terminal menu launch remains one-shot', async () => {
    const query = { namespace: 'workloads' };
    const podWithCommand = pod();
    podWithCommand.metadata.annotations = { [load('src/utils/pod-terminal.ts').exports.TUI_ANNOTATION]: 'echo ready' };
    for (const history of [{ podTerminalLaunch: 1 }, { podTerminalLaunch: 2 }, undefined]) {
        const h = mountPanel('terminal', undefined, 'workloads', { query, history, pods: [podWithCommand] });
        try {
            await tick();
            assert.equal(h.state.prepares.length, history?.podTerminalLaunch === 1 ? 1 : 0);
            if (history?.podTerminalLaunch === 1) {
                const pick = (current, next) => h.child('a-select', control => control.$attrs.modelValue === current).$attrs['onUpdate:modelValue'](next);
                pick('tui', 'cli');
                await tick();
                pick('web', 'sidecar');
                await tick();
                assert.equal(h.state.closes, 1);
                assert.equal(h.state.requests.length, 1);
                assert.deepEqual({ ...h.route.query }, { namespace: 'workloads', pod: 'site-pod', containerName: 'sidecar', mode: 'cli' });
                const restored = mountPanel('terminal', undefined, 'workloads', { query: h.route.query, pods: [pod('another-pod'), podWithCommand] });
                try {
                    await tick();
                    assert.equal(restored.state.targets.length, 0, 'a menu refresh still waits for the user to connect');
                    assert(restored.child('a-select', control => control.$attrs.modelValue === 'cli'));
                    restored.child('a-button', button => button.$attrs.type === 'primary').$attrs.onClick();
                    await tick();
                    assert.deepEqual(restored.state.targets, [['workloads', 'site-pod', 'sidecar', false]]);
                } finally {
                    restored.app.unmount();
                }
            }
        } finally {
            h.app.unmount();
        }
    }
});

test('changing the app terminal route during a Pod lookup discards the old launch', async t => {
    const first = rowTerminalLink('cli', 'web').query;
    const h = mountPanel('terminal', undefined, 'workloads', { query: first, pods: [pod(), pod('older-pod')] });
    t.after(() => h.app.unmount());
    await tick();
    const block = h.state.blocked = deferred();
    h.route.query = { ...first, pod: 'site-pod' };
    await tick();
    h.state.blocked = null;
    h.route.query = { ...first, mode: 'tui', containerName: 'sidecar' };
    await tick();
    block.resolve({ data: { items: [pod()] } });
    await tick();
    assert.deepEqual(h.state.targets, [
        ['workloads', 'older-pod', 'web', false],
        ['workloads', 'older-pod', 'sidecar', true],
    ]);
    assert.equal(h.state.closes, 1);
    assert.equal(h.ctx.error, '');
    h.route.query = { ...first, pod: undefined, autoStart: undefined };
    await tick();
    assert.equal(h.ctx.podName, 'site-pod');
    h.route.query.pod = null;
    await tick();
    assert.match(h.ctx.error, /指定的 Pod「」不可用/);
    assert.equal(h.state.targets.length, 2);
});

test('refreshing the same terminal target preserves its socket while pending, successful, or failed', async t => {
    const h = mountPanel('terminal'); t.after(() => h.app.unmount()); await tick();
    assert.equal(h.ctx.container, 'web');
    const block = h.state.blocked = deferred();
    const refresh = h.ctx.load(); await tick();
    assert.equal(h.state.closes, 0, 'the real WebShell teardown must not run while a list refresh is pending');
    assert.deepEqual(h.state.exits, []);
    block.resolve({ data: { items: [pod()] } }); await refresh; await tick();
    assert.equal(h.state.closes, 0);
    const failed = h.state.blocked = deferred(); const failure = h.ctx.load(); await tick();
    failed.reject(new Error('temporary network failure')); await failure; await tick();
    assert.match(h.ctx.error, /network/);
    assert.equal(h.state.closes, 0, 'a failed refresh keeps the last usable terminal');
});


test('TUI URL selects the mode, a click connects, and only explicit end closes the tmux session', async t => {
    const h = mountPanel('terminal', 'tui', 'workloads'); t.after(() => h.app.unmount()); await tick();
    assert.match(h.state.requests[0], /\/appgroups\/w7ns\.tenant\.site$/);
    assert.equal(h.state.requests[1], '/apis/apps/v1/namespaces/workloads/deployments/site');
    assert.equal(h.state.requests[2], '/api/v1/namespaces/workloads/pods');
    assert.equal(h.state.prepares.length, 0, 'a URL alone must not start container commands');
    const open = () => h.child('a-button', button => button.$attrs.type === 'primary');
    open().$attrs.onClick();
    await tick();
    assert.equal(h.state.prepares.length, 1);
    assert.equal(h.state.prepares[0].target.namespace, 'workloads');
    assert.match(h.state.shellCommands[0], /attach-session -t =terminal\n/);
    const confirm = h.child('a-popconfirm');
    confirm.$attrs.onOk();
    await tick();
    assert.equal(h.state.ends.length, 1);
    assert.equal(h.state.ends[0].socket, h.state.prepares[0].socket);
    assert.equal(h.state.closes, 1);
    assert.deepEqual(h.state.exits, [], 'closing an attached TUI must not send exit to its pane');
    open().$attrs.onClick();
    await tick();
    h.ctx.container = 'sidecar';
    await tick();
    assert.equal(h.state.closes, 2);
    assert.deepEqual(h.state.exits, []);
    assert.equal(h.state.ends.length, 1, 'switching containers detaches without ending the session');
});

test('refreshing logs retains the selected container, follow mode, tail count, and stream', async t => {
    const h = mountPanel('logs', undefined, 'workloads'); t.after(() => h.app.unmount()); await tick();
    const log = h.child('PodLog'); assert(log);
    assert.equal(log.namespace, 'workloads');
    assert(log.term, 'the real terminal initialization waits until its DOM ref exists');
    log.currentContainer = 'sidecar'; log.follow = false; log.currentTailLines = 500;
    const streams = h.state.streams;
    const block = h.state.blocked = deferred(); const refresh = h.ctx.load(); await tick();
    assert.equal(h.child('PodLog'), log);
    assert.equal(h.state.aborts, 0);
    block.resolve({ data: { items: [pod()] } }); await refresh; await tick();
    assert.equal(h.child('PodLog'), log);
    assert.equal(log.currentContainer, 'sidecar'); assert.equal(log.follow, false); assert.equal(log.currentTailLines, 500);
    assert.equal(h.state.streams, streams);
    const failure = h.state.blocked = deferred(); const request = h.ctx.load(); await tick();
    failure.reject(new Error('offline')); await request; await tick();
    assert.equal(h.child('PodLog'), log); assert.equal(h.state.aborts, 0);
});

test('a replacement Pod with the same name initializes its log terminal after the new DOM is mounted', async t => {
    const h = mountPanel('logs'); t.after(() => h.app.unmount()); await tick();
    const first = h.child('PodLog'); assert(first.term);
    h.state.pods = [pod('site-pod', 'replacement')]; await h.ctx.load(); await tick();
    const second = h.child('PodLog');
    assert.notEqual(second, first); assert(second.term, 'a same-name Pod replacement must not leave a blank log terminal');
    assert.equal(h.state.streams, 2); assert.equal(h.state.aborts, 1);
});

test('a selected log container restart reconnects the stream while preserving the controls and terminal', async t => {
    const h = mountPanel('logs'); t.after(() => h.app.unmount()); await tick();
    const log = h.child('PodLog'), terminal = log.term;
    log.currentContainer = 'sidecar'; log.follow = false; log.currentTailLines = 500;
    const nextPod = pod(); nextPod.status.containerStatuses[1].containerID = 'sidecar-restarted';
    h.state.pods = [nextPod]; await h.ctx.load(); await tick();
    assert.equal(h.child('PodLog'), log); assert.equal(log.term, terminal);
    assert.equal(log.currentContainer, 'sidecar'); assert.equal(log.follow, false); assert.equal(log.currentTailLines, 500);
    assert.equal(h.state.streams, 2, 'refresh reconnects the newly selected running container instance');
    const count = h.state.streams;
    h.state.pods = [pod('site-pod', 'site-pod', 'unselected-web-restart')];
    h.state.pods[0].status.containerStatuses[1].containerID = 'sidecar-restarted';
    await h.ctx.load(); await tick(); assert.equal(h.state.streams, count, 'an unrelated container restart does not reopen the selected stream');
});

test('replacing, restarting, switching, or removing a terminal target tears down only the old session', async t => {
    const h = mountPanel('terminal', undefined, 'workloads'); t.after(() => h.app.unmount()); await tick();
    h.state.pods = [pod('site-pod', 'replacement')]; await h.ctx.load(); await tick();
    assert.equal(h.state.closes, 1, 'a new Pod UID with the same name is a new target');
    h.state.pods = [pod('site-pod', 'replacement', 'container-2')]; await h.ctx.load(); await tick();
    assert.equal(h.state.closes, 2, 'a restarted container needs a new connection');
    h.state.pods.push(pod('other-pod'));
    h.route.query.pod = 'other-pod'; h.route.fullPath += '?pod=other-pod'; await tick();
    assert.equal(h.ctx.podName, 'other-pod');
    assert.equal(h.state.requests.at(-1), '/api/v1/namespaces/workloads/pods');
    assert.equal(h.state.closes, 3);
    h.state.pods.pop(); await h.ctx.load(); await tick();
    assert.equal(h.state.closes, 4);
    assert.equal(h.ctx.selectedPod, undefined);
    assert.match(h.ctx.error, /指定的 Pod「other-pod」不可用/);
    assert.deepEqual(h.state.exits, Array(4).fill('exit\n'));
});

test('a stale refresh cannot restore a previous application after navigation', async t => {
    const h = mountPanel('terminal'); t.after(() => h.app.unmount()); await tick();
    const block = h.state.blocked = deferred(); const old = h.ctx.load(); await tick();
    h.state.blocked = null; h.state.pods = [pod('new-site-pod')];
    h.route.params.group = 'new-site'; h.route.fullPath = '/new-site/terminal'; await tick();
    assert.equal(h.ctx.podName, 'new-site-pod');
    block.resolve({ data: { items: [pod()] } }); await old; await tick();
    assert.equal(h.ctx.podName, 'new-site-pod');
    assert.equal(h.ctx.loading, false);
});

test('a first-load error shows no old tool and can recover on retry', async t => {
    const h = mountPanel('terminal'); t.after(() => h.app.unmount());
    h.state.blocked = deferred(); await tick();
    assert.equal(h.ctx.loading, true); assert.equal(h.state.closes, 0);
    h.state.blocked.reject(new Error('not available')); await tick();
    assert.equal(h.ctx.loading, false); assert.match(h.ctx.error, /not available/); assert.equal(h.ctx.selectedPod, undefined);
    h.state.blocked = null; await h.ctx.load(); await tick();
    assert.equal(h.ctx.error, ''); assert.equal(h.ctx.podName, 'site-pod');
});

test('saving a permanent file remains a draft until apply, with cancel/leave decisions preserved', async () => {
    const fileComponent = load('src/views/app/pages/files.vue').exports.default;
    const panelComponent = load('src/views/app/pages/site-panel.vue').exports.default;
    const tab = { name: 'config.php', path: '/config.php', mf: '/config.php', checkForever: true, modified: true };
    const file = { ...fileComponent.data(), currentTab: tab, showPath: '/',
        editor: { state: { doc: { toString: () => 'updated config' } } },
        $message: { success() {} }, refreshCatch() {}, getMfList: async () => {}, getFileList() {}, $emit() {},
        mfList: [{ mountPath: '/config.php' }], findMfByPath: () => file.mfList[0], editMf: async () => {},
    };
    file.file.openTabs = [tab];
    let confirmation;
    const panel = { $refs: { files: file }, $modal: { confirm: options => { confirmation = options; } } };
    for (const [name, method] of Object.entries(panelComponent.methods)) panel[name] = method.bind(panel);
    assert.equal(panel.hasFileDraft(), true);
    await fileComponent.methods.savefile.call(file);
    assert.equal(tab.modified, false); assert.equal(file.mfEdit, true);
    assert.equal(panel.hasFileDraft(), true, 'a saved-but-unapplied permanent file must still trigger the guard');
    const cancel = panel.canLeave(); confirmation.onCancel(); assert.equal(await cancel, false);
    const leave = panel.canLeave(); confirmation.onOk(); assert.equal(await leave, true);
    fileComponent.methods.submitCatch.call(file); await tick();
    assert.equal(panel.hasFileDraft(), false); assert.equal(await panel.canLeave(), true);
    file.fileCatch = [{ fileName: 'new.php', fileValue: 'pending', path: '/' }];
    assert.equal(panel.hasFileDraft(), true, 'staged new permanent files are protected even without an editor tab');
});
