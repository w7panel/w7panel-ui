<template>
    <main class="workload-terminal">
        <a-alert v-if="error" type="error">{{ error }}<a-button type="text" @click="load">重试</a-button></a-alert>
        <a-spin v-else-if="loading && !pod" tip="正在读取容器实例…" />
        <template v-else>
            <a-empty v-if="!pod" description="暂无运行中的应用容器" />
            <pod-terminal v-else :key="pod.metadata.uid" :pod="pod" :namespace="namespace" :container-options="containerOptions"
                :requested-container="autoStart ? undefined : $route.query.containerName" :initial-mode="initialMode" :auto-start="autoStart">
                <template #before-selectors>
                    <pod-instance-select v-model="podName" :pods="pods" />
                </template>
            </pod-terminal>
        </template>
    </main>
</template>

<script>
import PodTerminal from '@/components/pod-terminal.vue';
import PodInstanceSelect from '@/components/pod-instance-select.vue';
import { k8sproxy } from '@/utils/api';
import { getWebshell } from '@/utils/auth';
import { TUI_ANNOTATION, hasTuiCommand } from '@/utils/pod-terminal';
import { sitePanelPods, sitePodSelector, siteTerminalContainers } from '@/utils/site-panel';

export default {
    props: ['data'],
    components: { PodTerminal, PodInstanceSelect },
    data: () => ({ pods: [], podName: '', loading: false, requestId: 0, error: '', launchRequested: false, launchMode: null, autoStart: false }),
    computed: {
        namespace() { return this.data?.metadata?.namespace; },
        pod() { return this.pods.find(pod => pod.metadata.name === this.podName); },
        containerOptions() { return siteTerminalContainers(this.data, this.pod); },
        initialMode() {
            if (!this.autoStart) return this.$route.query.mode;
            if (this.launchMode === 'cli' || this.launchMode === 'tui') return this.launchMode;
            return hasTuiCommand(this.pod.metadata.annotations?.[TUI_ANNOTATION]) ? 'tui' : 'cli';
        },
    },
    watch: {
        data() { this.load(); },
        '$route.query.pod'() { this.loadRoute(); },
    },
    created() { this.loadRoute(); },
    beforeUnmount() { this.requestId++; },
    methods: {
        loadRoute() {
            const state = window.history.state;
            // History keeps the Pod query for refresh, but only this document can consume the launch.
            this.launchRequested = state?.podTerminalLaunch === performance.timeOrigin && getWebshell() === 'true';
            this.launchMode = this.launchRequested ? state.podTerminalMode : null;
            if (state?.podTerminalLaunch) {
                window.history.replaceState({ ...state, podTerminalLaunch: null, podTerminalMode: null }, '');
            }
            this.podName = '';
            this.pods = [];
            this.load();
        },
        async load() {
            const id = ++this.requestId;
            this.loading = true;
            this.error = '';
            try {
                const labelSelector = sitePodSelector(this.data);
                const { data } = await k8sproxy.get(`/api/v1/namespaces/${encodeURIComponent(this.namespace)}/pods`, { params: { labelSelector }, noAlert: true });
                if (id !== this.requestId) return;
                this.pods = sitePanelPods(data?.items || [], 'terminal').filter(pod => siteTerminalContainers(this.data, pod).length);
                const requestedPod = this.$route.query.pod;
                this.podName = this.pods.find(pod => pod.metadata.name === (this.podName || requestedPod))?.metadata.name
                    || this.pods[0]?.metadata.name || '';
                this.autoStart = this.launchRequested && !!this.podName && (requestedPod === undefined || this.podName === requestedPod);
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
