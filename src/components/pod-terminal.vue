<template>
    <section class="pod-terminal">
        <div class="pod-terminal-controls">
            <div class="pod-terminal-selectors">
                <slot name="before-selectors" />
                <!-- Keep the input labels while preventing a second click from label activation. -->
                <label v-if="!fixedContainer">容器
                    <a-select v-model="container" :disabled="phase === 'ending'" placeholder="请选择容器" style="width: 180px" @click.prevent>
                        <a-option v-for="name in containers" :key="name" :value="name">{{ name }}</a-option>
                    </a-select>
                </label>
                <label>终端模式
                    <a-select v-model="mode" :disabled="phase === 'ending'" style="width: 140px" @click.prevent>
                        <a-option value="cli">CLI 模式</a-option>
                        <a-option value="tui">TUI 模式</a-option>
                    </a-select>
                </label>
            </div>
            <slot name="actions" />
            <a-button v-if="!connected && phase !== 'ending'" type="primary" :disabled="!canConnect || !container" :loading="!!phase" @click="connect()">
                打开终端
            </a-button>
            <a-popconfirm v-if="mode === 'tui' && connected" content="结束此容器的 TUI 会话？所有连接到此会话的终端都会断开。" @ok="endSession">
                <a-button status="danger">结束会话</a-button>
            </a-popconfirm>
        </div>
        <a-alert v-if="!canConnect" type="warning">当前没有终端访问权限。</a-alert>
        <a-alert v-if="phase" role="status">{{ phaseLabels[phase] }}</a-alert>
        <a-alert v-if="error" type="error">{{ error }}</a-alert>
        <a-alert v-if="sessionEnded" role="status">TUI 会话已结束或不存在。点击“打开终端”可开始新会话。</a-alert>
        <div v-if="connected" class="pod-terminal-screen" :class="{ 'pod-terminal-screen--tui': mode === 'tui' }">
            <div class="pod-terminal-viewport">
                <slot v-if="mode === 'cli'" name="cli" :container="container" :command="cliCommand" :type="shellType" :on-opened="markOpened">
                    <web-shell :key="container" :show="true" :pod="pod.metadata.name" :namespace="namespace"
                        :container-name="container" :type="shellType" :default-command="cliCommand" @opened="markOpened" />
                </slot>
                <web-shell v-else :show="true" :pod="pod.metadata.name" :namespace="namespace" :container-name="container"
                    :default-command="attachCommand" :disconnect-only="true" @opened="markOpened" @session-ended="showSessionEnded" />
            </div>
        </div>
    </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import WebShell from '@/components/web-shell.vue';
import { AUTO_SHELL, TUI_ANNOTATION, endTui, prepareTui, saveTerminalSelection, selectTerminalContainer, terminalSelection, tuiAttachCommand, tuiSocketName } from '@/utils/pod-terminal';

const props = defineProps({
    pod: { type: Object, required: true },
    namespace: { type: String, required: true },
    requestedContainer: String,
    fixedContainer: Boolean,
    initialMode: String,
    autoStart: Boolean,
    historyKey: String,
    canConnect: { type: Boolean, default: true },
    canResume: { type: Boolean, default: true },
    shell: String,
    command: String,
    containerOptions: Array,
});
const emit = defineEmits(['selection-change']);
const podContainers = computed(() => [...(props.pod.spec?.containers || []), ...(props.pod.spec?.initContainers || [])].map(item => item.name));
const containers = computed(() => props.containerOptions || podContainers.value);
const saved = props.historyKey ? terminalSelection(props.historyKey) : undefined;
const samePod = saved?.namespace === props.namespace && saved.podName === props.pod.metadata.name
    && saved.podUid === props.pod.metadata.uid;
const container = ref(selectTerminalContainer(containers.value, samePod ? saved.containerName : props.requestedContainer));
const mode = ref((samePod ? saved.mode : props.initialMode) === 'tui' ? 'tui' : 'cli');
const phase = ref('');
const error = ref('');
const connected = ref(false);
const sessionEnded = ref(false);
const attachCommand = ref('');
const shellType = computed(() => /^(?:\/?bin\/)(?:sh|bash)$/.test(props.shell || '') ? props.shell : 'bin/sh');
const cliCommand = computed(() => props.command || (props.shell?.match(/^(?:\/?bin\/)(?:sh|bash)$/) ? '' : AUTO_SHELL));
const phaseLabels = {
    checking: '正在检测目标容器中的 tmux…',
    installing: '正在目标容器中安装 tmux…',
    starting: '正在创建或恢复 TUI 会话…',
    ending: '正在结束 TUI 会话…',
};
let pending;

function cancel() {
    pending?.abort();
    pending = undefined;
    connected.value = false;
    phase.value = '';
    error.value = '';
    sessionEnded.value = false;
}

watch([container, mode], () => {
    cancel();
    saveConnection(false);
    emit('selection-change', { ...target(), mode: mode.value });
}, { flush: 'sync' });
onBeforeUnmount(cancel);
onMounted(() => {
    const statuses = [...(props.pod.status?.containerStatuses || []), ...(props.pod.status?.initContainerStatuses || [])];
    if (saved?.opened && samePod && props.canResume && !props.pod.metadata.deletionTimestamp
        && statuses.some(status => status.name === container.value && status.state?.running)) connect(true);
    else if (!saved && props.autoStart) connect();
    if ((saved?.containerName || props.requestedContainer) && !container.value) error.value = '未找到指定容器，请重新选择';
});

function target() {
    return { namespace: props.namespace, podName: props.pod.metadata.name, containerName: container.value };
}

function socketName() {
    return tuiSocketName(props.pod.metadata.uid, podContainers.value.indexOf(container.value));
}

function saveConnection(opened) {
    if (props.historyKey) {
        saveTerminalSelection(props.historyKey, { ...target(), podUid: props.pod.metadata.uid, mode: mode.value, opened });
    }
}

function markOpened() {
    if (connected.value) saveConnection(true);
}

function showSessionEnded() {
    connected.value = false;
    sessionEnded.value = true;
    saveConnection(false);
}

async function connect(resume = false) {
    if (!props.canConnect || !container.value || phase.value || connected.value) return;
    error.value = '';
    sessionEnded.value = false;
    if (!resume) saveConnection(false);
    if (mode.value === 'cli') {
        connected.value = true;
        return;
    }
    const request = pending = new AbortController();
    try {
        const socket = socketName();
        if (!resume) {
            await prepareTui(target(), socket, props.pod.metadata.annotations?.[TUI_ANNOTATION] || '',
                request.signal, step => { phase.value = step; });
        }
        if (pending !== request) return;
        attachCommand.value = tuiAttachCommand(socket);
        connected.value = true;
    } catch (failure) {
        if (pending === request) error.value = `${phaseLabels[phase.value]?.replace(/^正在|…$/g, '') || '启动 TUI'}失败：${failure.message}`;
    } finally {
        if (pending === request) {
            pending = undefined;
            phase.value = '';
        }
    }
}

async function endSession() {
    if (!connected.value || mode.value !== 'tui' || phase.value) return;
    const request = pending = new AbortController();
    phase.value = 'ending';
    error.value = '';
    connected.value = false;
    saveConnection(false);
    try {
        await endTui(target(), socketName(), request.signal);
        if (pending === request) showSessionEnded();
    } catch (failure) {
        if (pending === request) {
            error.value = `结束 TUI 会话失败：${failure.message}`;
            connected.value = true;
        }
    } finally {
        if (pending === request) {
            pending = undefined;
            phase.value = '';
        }
    }
}
</script>

<style scoped>
.pod-terminal { display: flex; flex-direction: column; gap: 12px; flex: 1; min-height: 0; }
.pod-terminal-controls { display: flex; flex-wrap: wrap; flex-shrink: 0; align-items: center; gap: 12px; }
.pod-terminal-selectors { display: flex; align-items: center; gap: 12px; min-width: 0; }
.pod-terminal-selectors > :deep(label) { display: flex; align-items: center; gap: 8px; min-width: 0; white-space: nowrap; }
.pod-terminal-selectors :deep(.arco-select) { min-width: 0; }
.pod-terminal-screen { position: relative; flex: 1; min-height: 0; background: #1f1d45; overflow: hidden; }
/* Keep xterm's scrollbar measurement stable when tmux switches buffers. */
.pod-terminal-screen--tui :deep(.xterm-viewport) { overflow-y: auto; scrollbar-gutter: stable; }
/* Give WebShell a definite height even when a modal sizes the terminal with min-height. */
.pod-terminal-viewport { position: absolute; inset: 16px; }
</style>
