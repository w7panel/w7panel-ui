import { createPanelWebSocket } from './panel-websocket';

export const TUI_ANNOTATION = 'app.w7panel.com/tui';
export const TUI_SESSION_ENDED = '__W7PANEL_TUI_SESSION_ENDED__';
export const AUTO_SHELL = 'if command -v bash >/dev/null 2>&1; then exec bash -i; fi; exec /bin/sh -i';
const terminalEnvironment = `
if [ "$(TERM=xterm-256color tput colors 2>/dev/null)" = 256 ]; then
    export TERM=xterm-256color
fi
export COLORTERM=truecolor
case "$(locale charmap 2>/dev/null)" in
    UTF-8|UTF8|utf-8|utf8) ;;
    *)
        if [ "$(LC_ALL=C.UTF-8 locale charmap 2>/dev/null)" = UTF-8 ]; then
            export LC_ALL=C.UTF-8
        fi
        ;;
esac
`;

export function podTerminalCommandArgs(shell: string, command = '') {
    const input = command.trim();
    return ['/bin/sh', '-c', terminalEnvironment + 'exec "$@"', 'sh', shell, ...(input ? ['-c', input] : [])];
}

const session = '=terminal';
const complete = '__W7PANEL_TUI_OK__';

type Target = { namespace: string; podName: string; containerName: string };
type TerminalSelection = Target & { podUid: string; mode: string; opened: boolean };

export function terminalSelection(key: string): TerminalSelection | undefined {
    const saved = window.history?.state?.podTerminalSelection;
    if (saved && saved.key === key) return saved.selection;
}

export function saveTerminalSelection(key: string, selection: TerminalSelection) {
    const state = window.history.state;
    window.history.replaceState({ ...state, podTerminalSelection: { key, selection } }, '');
}

type Phase = 'checking' | 'installing' | 'starting';
const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";

export function selectTerminalContainer(containers: string[], requested: unknown) {
    return typeof requested === 'string' && requested
        ? containers.find(name => name === requested) || ''
        : containers[0] || '';
}

export function tuiSocketName(podUid: string, containerIndex: number) {
    if (!/^[a-z0-9-]+$/.test(podUid) || !Number.isInteger(containerIndex) || containerIndex < 0) {
        throw new Error('无法识别目标 Pod 或容器');
    }
    return `w7tui-${podUid}-${containerIndex}`;
}

export function tuiAttachCommand(socket: string) {
    return `session_status() { LC_ALL=C tmux -L ${quote(socket)} has-session -t ${session} 2>&1; }
if status=$(session_status); then
    tmux -L ${quote(socket)} attach-session -t ${session}
    status=$(session_status)
fi
case "$status" in
    'no sessions'|'no server running on '*|"can't find session: "*|'error connecting to '*'(No such file or directory)')
        printf '\\n%s\\n' ${TUI_SESSION_ENDED} ;;
esac`;
}

export const installTmux = `
if command -v tmux >/dev/null 2>&1; then exit 0; fi
if command -v apk >/dev/null 2>&1; then
    apk add --no-cache tmux
elif command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update && apt-get install -y tmux
elif command -v dnf >/dev/null 2>&1; then
    dnf -y install tmux
elif command -v yum >/dev/null 2>&1; then
    yum -y install tmux
elif command -v microdnf >/dev/null 2>&1; then
    microdnf -y install tmux
elif command -v zypper >/dev/null 2>&1; then
    zypper --non-interactive install tmux
elif command -v pacman >/dev/null 2>&1; then
    pacman --noconfirm -S tmux
elif command -v pkg >/dev/null 2>&1; then
    pkg install -y tmux
else
    echo '未找到支持的 tmux 包管理器' >&2
    exit 1
fi
result=$?
if [ "$result" -ne 0 ]; then exit "$result"; fi
command -v tmux >/dev/null 2>&1
`;

export const startTmux = `
if tmux -L "$1" has-session -t =terminal 2>/dev/null; then exit 0; fi
${terminalEnvironment}SHELL=$(command -v bash || printf /bin/sh)
export SHELL
socket=$1
shift
if [ -z "$1" ]; then set --; fi
# Advertise RGB only for the browser client's outer terminal.
tmux -L "$socket" -f /dev/null new-session -d -s terminal "$@" \\; set-option -as terminal-overrides ',xterm-256color:Tc'
# A concurrent opener can win the session creation race.
[ "$?" -eq 0 ] || tmux -L "$socket" has-session -t =terminal
`;

export function hasTuiCommand(annotation: unknown): annotation is string {
    return typeof annotation === 'string' && !!annotation.trim();
}

export function tuiPaneCommand(annotation: string) {
    if (!hasTuiCommand(annotation)) return '';
    // This argument is parsed only by the shell in the target tmux pane.
    const run = '"$SHELL" -c "$1"; result=$?; if [ "$result" -ne 0 ]; then printf "\\nTUI command exited (%s)\\n" "$result"; fi; exec "$SHELL" -i';
    return `/bin/sh -c ${quote(run)} sh ${quote(annotation)}`;
}

export const stopTmux = `
if tmux -L "$1" has-session -t =terminal 2>/dev/null; then
    tmux -L "$1" kill-session -t =terminal || ! tmux -L "$1" has-session -t =terminal 2>/dev/null
fi
`;

async function runInPod(target: Target, script: string, args: string[], signal: AbortSignal) {
    const params = new URLSearchParams({ ...target, tty: 'false' });
    ['/bin/sh', '-c', `(\n${script}\n) && printf '\\n%s\\n' ${complete}`, 'sh', ...args]
        .forEach(arg => params.append('command', arg));
    const micro = (window as any).__MICRO_APP_ENVIRONMENT__ && (window as any).microApp?.getData()?.requestUrl;
    const base = micro || window.location.origin;
    const socket = await createPanelWebSocket(`${base.replace(/\/$/, '')}/panel-api/v1/exec?${params}`);
    return new Promise<string>((resolve, reject) => {
        let output = '';
        const finish = (error?: Error) => {
            clearTimeout(timer);
            signal.removeEventListener('abort', abort);
            socket.onclose = socket.onerror = socket.onmessage = null;
            socket.close();
            if (error) reject(error);
            else resolve(output);
        };
        const abort = () => finish(new Error('已取消'));
        const timer = setTimeout(() => finish(new Error('等待容器执行超时')), 300_000);
        signal.addEventListener('abort', abort, { once: true });
        socket.onmessage = event => {
            if (typeof event.data !== 'string') return;
            output = (output + event.data).slice(-8192);
            if (output.endsWith(`\n${complete}\n`)) finish();
        };
        socket.onerror = () => finish(new Error('无法连接 Pod exec，请检查网络和终端权限'));
        socket.onclose = () => finish(new Error(output.trim().slice(-800) || '容器命令执行失败'));
        if (signal.aborted) abort();
    });
}

export async function prepareTui(target: Target, socket: string, annotation: string, signal: AbortSignal, onPhase: (phase: Phase) => void) {
    onPhase('checking');
    const output = await runInPod(target, 'if command -v tmux >/dev/null 2>&1; then echo installed; else echo missing; fi', [], signal);
    if (signal.aborted) return;
    if (output.startsWith('missing\n')) {
        onPhase('installing');
        await runInPod(target, installTmux, [], signal);
    } else if (!output.startsWith('installed\n')) {
        throw new Error('无法确认容器的 tmux 安装状态');
    }
    if (signal.aborted) return;
    onPhase('starting');
    await runInPod(target, startTmux, [socket, tuiPaneCommand(annotation)], signal);
}

export function endTui(target: Target, socket: string, signal: AbortSignal) {
    return runInPod(target, stopTmux, [socket], signal);
}
