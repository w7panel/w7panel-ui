const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');
const vm = require('node:vm');

const filename = path.resolve(__dirname, '../src/utils/pod-terminal.ts');
const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const target = { namespace: 'tenant', podName: 'web-0', containerName: 'web' };

function harness(responses = []) {
    const commands = [];
    const exports = {};
    vm.runInNewContext(code, {
        exports, URLSearchParams, setTimeout, clearTimeout,
        window: { location: { origin: 'https://panel.example' } },
        require: () => ({
            async createPanelWebSocket(url) {
                const request = new URL(url);
                assert.equal(request.pathname, '/panel-api/v1/exec');
                for (const [key, value] of Object.entries(target)) assert.equal(request.searchParams.get(key), value);
                assert.equal(request.searchParams.get('tty'), 'false');
                commands.push(request.searchParams.getAll('command'));
                const next = responses.shift();
                const socket = { close() {} };
                setImmediate(() => {
                    for (const data of next?.chunks || []) socket.onmessage?.({ data });
                    socket.onclose?.();
                });
                return socket;
            },
        }),
    }, { filename });
    return { helpers: exports, commands };
}

const success = (...chunks) => ({ chunks: [...chunks, '\n__W7PANEL_TUI_', 'OK__\n'] });

test('TUI checks tmux, installs only when missing, and passes annotation as container argv', async () => {
    const { helpers, commands } = harness([success('missing\n'), success('installed'), success()]);
    const phases = [];
    const annotation = "printf '%s\\n' \"$(hostname)\";\nprintf '%s' done;";
    await helpers.prepareTui(target, 'test-socket', annotation, new AbortController().signal, phase => phases.push(phase));
    assert.deepEqual(phases, ['checking', 'installing', 'starting']);
    assert.equal(commands.length, 3);
    assert.deepEqual(commands[2].slice(0, 2), ['/bin/sh', '-c']);
    assert.equal(commands[2][3], 'sh');
    assert.equal(commands[2][4], 'test-socket');
    assert.equal(commands[2][5], helpers.tuiPaneCommand(annotation));
    assert.ok(!commands[2][2].includes('hostname'));
});

test('installed tmux skips package managers, and a failed install prevents session startup', async () => {
    const ready = harness([success('installed\n'), success(), success()]);
    await ready.helpers.prepareTui(target, 'test-socket', '', new AbortController().signal, () => {});
    assert.equal(ready.commands.length, 2);
    assert.equal(ready.commands[1][5], '');
    await ready.helpers.endTui(target, 'test-socket', new AbortController().signal);
    assert.match(ready.commands[2][2], /kill-session -t =terminal/);
    const failed = harness([success('missing\n'), { chunks: ['Permission denied'] }]);
    await assert.rejects(failed.helpers.prepareTui(target, 'test-socket', '', new AbortController().signal, () => {}), /Permission denied/);
    assert.equal(failed.commands.length, 2);
});

test('cancelling detection prevents installation on the previous target', async () => {
    const { helpers, commands } = harness([success('missing\n')]);
    const controller = new AbortController();
    const pending = helpers.prepareTui(target, 'test-socket', '', controller.signal, () => {});
    controller.abort();
    await assert.rejects(pending, /已取消/);
    assert.equal(commands.length, 1);
});

test('TUI commands require a non-blank string annotation', () => {
    const { helpers } = harness();
    assert.equal(helpers.hasTuiCommand('  echo ready  '), true);
    for (const value of [undefined, '', ' \t', true]) {
        assert.equal(helpers.hasTuiCommand(value), false);
        assert.equal(helpers.tuiPaneCommand(value), '');
    }
});

test('CLI resolves bash then sh and an empty container selects the first', t => {
    const { helpers } = harness();
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'p-cli-'));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const run = () => spawnSync('/bin/sh', ['-c', helpers.AUTO_SHELL], {
        cwd: temp,
        env: { PATH: temp, HOME: temp, ENV: '', TERM: 'xterm' },
        input: 'echo fallback-sh\nexit\n', encoding: 'utf8',
    });
    assert.match(run().stdout, /fallback-sh/);
    fs.writeFileSync(path.join(temp, 'bash'), '#!/bin/sh\necho preferred-bash\n', { mode: 0o755 });
    assert.equal(run().stdout.trim(), 'preferred-bash');
    assert.equal(helpers.selectTerminalContainer(['web', 'sidecar'], ''), 'web');
    assert.equal(helpers.selectTerminalContainer(['web', 'sidecar'], 'sidecar'), 'sidecar');
    assert.equal(helpers.selectTerminalContainer(['web', 'sidecar'], 'unknown'), '');
});

test('Pod shell sets supported terminal capabilities and preserves its command argv', t => {
    const { helpers } = harness();
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'p-terminal-env-'));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    fs.writeFileSync(path.join(temp, 'tput'), '#!/bin/sh\n[ "$TEST_TERMINFO" = yes ] && echo 256\n', { mode: 0o755 });
    fs.writeFileSync(path.join(temp, 'locale'), [
        '#!/bin/sh',
        'case "${LC_ALL:-$LANG}" in',
        '    en_US.UTF-8) echo UTF-8 ;;',
        '    C.UTF-8) [ "$TEST_LOCALE" = yes ] && echo UTF-8 ;;',
        '    *) echo ANSI_X3.4-1968 ;;',
        'esac',
    ].join('\n'), { mode: 0o755 });
    const command = `printf '%s|%s|%s|%s' "$TERM" "$COLORTERM" "$LC_ALL" '中文;$literal'`;
    const run = extra => spawnSync('/bin/sh', helpers.podTerminalCommandArgs('/bin/sh', command).slice(1), {
        env: { PATH: temp, TERM: 'xterm', LANG: 'C', LC_ALL: 'C', TEST_TERMINFO: 'yes', TEST_LOCALE: 'yes', ...extra },
        encoding: 'utf8',
    }).stdout;
    assert.equal(run({}), 'xterm-256color|truecolor|C.UTF-8|中文;$literal');
    assert.equal(run({ LC_ALL: '', LANG: 'en_US.UTF-8' }), 'xterm-256color|truecolor||中文;$literal');
    assert.equal(run({ TEST_TERMINFO: 'no', TEST_LOCALE: 'no' }), 'xterm|truecolor|C|中文;$literal');
});

test('real isolated tmux starts an annotation once, restores the pane, and ends only the target session', {
    skip: spawnSync('tmux', ['-V']).error ? 'tmux unavailable' : false,
}, async t => {
    const { helpers } = harness();
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'p-tui-'));
    const env = { ...process.env, HOME: temp, TMUX_TMPDIR: temp, TMUX: '', TERM: 'xterm', COLORTERM: '' };
    const socket = helpers.tuiSocketName('test-pod-uid', 0);
    const other = helpers.tuiSocketName('test-pod-uid', 1);
    const tmux = (name, ...args) => spawnSync('tmux', ['-L', name, ...args], { env, encoding: 'utf8' });
    t.after(() => {
        for (const name of [socket, other]) tmux(name, 'kill-server');
        fs.rmSync(temp, { recursive: true, force: true });
    });
    const marker = path.join(temp, "quote'd");
    const annotation = "printf '%s\\n' '$literal;中文' >> " + "'" + marker.replaceAll("'", "'\\''") + "';\n";
    const paneCommand = helpers.tuiPaneCommand(annotation);
    const run = (script, ...args) => spawnSync('/bin/sh', ['-c', script, 'sh', ...args], { env, encoding: 'utf8' });
    const start = () => new Promise((resolve, reject) => {
        const child = spawn('/bin/sh', ['-c', helpers.startTmux, 'sh', socket, paneCommand], { env, stdio: 'ignore' });
        child.on('error', reject);
        child.on('close', status => status === 0 ? resolve() : reject(new Error(`start exited ${status}`)));
    });
    await Promise.all([start(), start()]);
    const first = tmux(socket, 'display-message', '-p', '-t', 'terminal:', '#{pane_id}').stdout;
    assert.ok(first.trim());
    assert.equal(tmux(socket, 'show-environment', '-g', 'COLORTERM').stdout.trim(), 'COLORTERM=truecolor');
    assert.match(tmux(socket, 'show-options', '-gs', 'terminal-overrides').stdout, /xterm-256color:Tc/);
    assert.equal(run(helpers.startTmux, socket, helpers.tuiPaneCommand('exit 99')).status, 0);
    assert.equal(tmux(socket, 'display-message', '-p', '-t', 'terminal:', '#{pane_id}').stdout, first);
    for (let i = 0; i < 40 && !fs.existsSync(marker); i++) await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(fs.readFileSync(marker, 'utf8'), '$literal;中文\n');
    assert.equal(run(helpers.startTmux, other, '').status, 0);
    assert.equal(run(helpers.stopTmux, socket).status, 0);
    assert.notEqual(tmux(socket, 'has-session', '-t', '=terminal').status, 0);
    const missing = run(helpers.tuiAttachCommand(helpers.tuiSocketName('missing-pod-uid', 0)));
    assert.match(missing.stdout, new RegExp(helpers.TUI_SESSION_ENDED), missing.stderr);
    assert.doesNotMatch(run(helpers.tuiAttachCommand(other)).stdout, new RegExp(helpers.TUI_SESSION_ENDED));
    assert.equal(tmux(other, 'has-session', '-t', '=terminal').status, 0);
    assert.equal(run(helpers.stopTmux, socket).status, 0);
});

test('the installer uses the target package manager and rechecks tmux after installation', t => {
    const { helpers } = harness();
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'p-install-'));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const tmux = path.join(temp, 'tmux');
    const called = path.join(temp, 'calls');
    const env = { PATH: temp, TEST_TMUX: tmux, TEST_CALLS: called };
    const run = () => spawnSync('/bin/sh', ['-c', helpers.installTmux], { env, encoding: 'utf8' });
    const unavailable = run();
    assert.equal(unavailable.status, 1);
    assert.match(unavailable.stderr, /未找到支持的 tmux 包管理器/);
    fs.writeFileSync(path.join(temp, 'apt-get'), [
        '#!/bin/sh', 'echo "$*" >> "$TEST_CALLS"',
        'if [ "$1" = install ]; then printf "#!/bin/sh\\n" > "$TEST_TMUX"; /bin/chmod +x "$TEST_TMUX"; fi',
    ].join('\n'), { mode: 0o755 });
    assert.equal(run().status, 0);
    assert.equal(run().status, 0);
    assert.equal(fs.readFileSync(called, 'utf8'), 'update\ninstall -y tmux\n');
});
