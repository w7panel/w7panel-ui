<template>
    <main class="workload-terminal">
        <a-alert v-if="error" type="error">{{ error }}<a-button type="text" @click="load">重试</a-button></a-alert>
        <a-spin v-else-if="loading && !pod" tip="正在读取容器实例…" />
        <template v-else>
            <a-empty v-if="!pod" description="暂无运行中的应用容器" />
            <pod-terminal v-else :key="pod.metadata.uid" :pod="pod" :namespace="namespace" :container-options="containerOptions"
                :requested-container="requestedContainer" :initial-mode="initialMode" :auto-start="autoStart"
                :history-key="historyKey" :can-connect="webshellAllowed"
                @selection-change="saveSelection" />
        </template>
    </main>
</template>

<script>
import PodTerminal from '@/components/pod-terminal.vue';
import { k8sproxy } from '@/utils/api';
import { getWebshell } from '@/utils/auth';
import { TUI_ANNOTATION, hasTuiCommand, terminalSelection } from '@/utils/pod-terminal';
import { selectTerminalPod, sitePanelPods, sitePodSelector, siteTerminalContainers } from '@/utils/site-panel';

export default {
    props: ['data'],
    components: { PodTerminal },
    data: () => ({ pods: [], podName: '', loading: false, requestId: 0, error: '', launchRequested: false, autoStart: false, selectionRoute: null }),
    computed: {
        namespace() { return this.data?.metadata?.namespace; },
        pod() { return this.pods.find(pod => pod.metadata.name === this.podName); },
        containerOptions() { return siteTerminalContainers(this.data, this.pod); },
        webshellAllowed() { return getWebshell() === 'true'; },
        historyKey() {
            const { namespace, resourceNamespace } = this.$route.query;
            return JSON.stringify([this.$route.path, namespace, resourceNamespace]);
        },
        requestedContainer() {
            const { containerName } = this.$route.query;
            return typeof containerName === 'string' ? containerName : undefined;
        },
        routeTarget() {
            const { namespace, resourceNamespace, pod, containerName, mode, autoStart } = this.$route.query;
            return JSON.stringify({ namespace, resourceNamespace, pod, containerName, mode, autoStart });
        },
        initialMode() {
            const { mode } = this.$route.query;
            if (!this.autoStart || mode === 'cli' || mode === 'tui') return mode;
            return hasTuiCommand(this.pod.metadata.annotations?.[TUI_ANNOTATION]) ? 'tui' : 'cli';
        },
    },
    watch: {
        data() { this.load(); },
        routeTarget() {
            if (this.$route.fullPath !== this.selectionRoute?.fullPath) this.loadRoute();
        },
    },
    created() { this.loadRoute(); },
    beforeUnmount() { this.requestId++; },
    methods: {
        async saveSelection({ podName, containerName, mode }) {
            if (!containerName) return;
            const { path, query, hash } = this.$route;
            const location = { path, query: { ...query, pod: podName, containerName, mode }, hash };
            const { fullPath } = this.$router.resolve(location);
            if (fullPath === this.$route.fullPath && !this.selectionRoute) return;
            // The terminal already applied this selection and disconnected the previous session.
            this.selectionRoute = { fullPath };
            const selection = this.selectionRoute;
            try {
                await this.$router.replace(location);
            } finally {
                if (this.selectionRoute === selection) this.selectionRoute = null;
            }
        },
        loadRoute() {
            const state = window.history.state;
            const query = this.$route.query;
            // Fresh links launch as before. PodTerminal handles connections saved on this history entry.
            const launch = query.autoStart === '1'
                ? typeof query.pod === 'string' && !!query.pod && (query.mode === 'cli' || query.mode === 'tui')
                : state?.podTerminalLaunch === performance.timeOrigin;
            this.launchRequested = launch && getWebshell() === 'true';
            if (state?.podTerminalLaunch) {
                window.history.replaceState({ ...state, podTerminalLaunch: null }, '');
            }
            this.autoStart = false;
            this.podName = '';
            this.pods = [];
            this.load();
        },
        async load() {
            const id = ++this.requestId;
            const routeTarget = this.routeTarget;
            this.loading = true;
            this.error = '';
            try {
                const labelSelector = sitePodSelector(this.data);
                const { data } = await k8sproxy.get(`/api/v1/namespaces/${encodeURIComponent(this.namespace)}/pods`, { params: { labelSelector }, noAlert: true });
                if (id !== this.requestId || routeTarget !== this.routeTarget) return;
                this.pods = sitePanelPods(data?.items || [], 'terminal').filter(pod => siteTerminalContainers(this.data, pod).length);
                const saved = terminalSelection(this.historyKey);
                const routePod = this.$route.query.pod;
                const requestedPod = routePod === undefined ? saved?.podName : routePod;
                this.podName = selectTerminalPod(this.pods, requestedPod)?.metadata.name || '';
                if (requestedPod !== undefined && !this.podName) {
                    this.error = `指定的 Pod「${requestedPod ?? ''}」不可用，请确认它属于当前工作负载且有运行中的应用容器。`;
                }
                const { autoStart, namespace, resourceNamespace, containerName } = this.$route.query;
                const matchesNamespace = autoStart !== '1' || (!!this.namespace && (resourceNamespace ?? namespace) === this.namespace);
                this.autoStart = this.launchRequested && !!this.podName && getWebshell() === 'true'
                    && matchesNamespace && (containerName === undefined || this.containerOptions.includes(containerName));
                this.launchRequested = false;
                if (this.autoStart) this.$nextTick(() => { this.autoStart = false; });
            } catch (error) {
                if (id === this.requestId) {
                    this.launchRequested = false;
                    this.error = error.response?.data?.message || error.message || '无法读取容器实例';
                }
            } finally {
                if (id === this.requestId) this.loading = false;
            }
        },
    },
};
</script>

<style scoped>
.workload-terminal { box-sizing: border-box; display: flex; flex-direction: column; gap: 12px; padding: 16px; height: 100%; min-height: 0; }
</style>
