<template>
    <main class="workload-terminal">
        <a-alert v-if="error" type="error">{{ error }}<a-button type="text" @click="load">重试</a-button></a-alert>
        <a-spin v-else-if="loading" tip="正在读取容器实例…" />
        <template v-else>
            <label v-if="pods.length">容器实例
                <a-select v-model="podName" style="width: 300px; max-width: 100%">
                    <a-option v-for="pod in pods" :key="pod.metadata.uid" :value="pod.metadata.name">{{ pod.metadata.name }}</a-option>
                </a-select>
            </label>
            <a-empty v-if="!pod" description="暂无运行中的应用容器" />
            <pod-terminal v-else :key="pod.metadata.uid" :pod="pod" :namespace="namespace" :container-options="containerOptions"
                :requested-container="$route.query.containerName" :initial-mode="$route.query.mode" />
        </template>
    </main>
</template>

<script>
import PodTerminal from '@/components/pod-terminal.vue';
import { k8sproxy } from '@/utils/api';
import { sitePanelPods, sitePodSelector, siteTerminalContainers } from '@/utils/site-panel';

export default {
    props: ['data'],
    components: { PodTerminal },
    data: () => ({ pods: [], podName: '', loading: false, requestId: 0, error: '' }),
    computed: {
        namespace() { return this.data?.metadata?.namespace; },
        pod() { return this.pods.find(pod => pod.metadata.name === this.podName); },
        containerOptions() { return siteTerminalContainers(this.data, this.pod); },
    },
    watch: {
        data: { immediate: true, handler() { this.load(); } },
    },
    beforeUnmount() { this.requestId++; },
    methods: {
        async load() {
            const id = ++this.requestId;
            this.loading = true;
            this.error = '';
            try {
                const labelSelector = sitePodSelector(this.data);
                const { data } = await k8sproxy.get(`/api/v1/namespaces/${encodeURIComponent(this.namespace)}/pods`, { params: { labelSelector }, noAlert: true });
                if (id !== this.requestId) return;
                this.pods = sitePanelPods(data?.items || [], 'terminal').filter(pod => siteTerminalContainers(this.data, pod).length);
                this.podName = this.pods.find(pod => pod.metadata.name === this.$route.query.pod)?.metadata.name
                    || this.pods[0]?.metadata.name || '';
            } catch (error) {
                if (id === this.requestId) this.error = error.response?.data?.message || error.message || '无法读取容器实例';
            } finally {
                if (id === this.requestId) this.loading = false;
            }
        },
    },
};
</script>

<style scoped>
.workload-terminal { display: flex; flex-direction: column; gap: 12px; padding: 16px; min-height: min(550px, 75vh); }
</style>
