<template>
    <main class="workload-terminal">
        <a-alert v-if="error" type="error">{{ error }}<a-button type="text" @click="load">重试</a-button></a-alert>
        <a-spin v-else-if="loading" tip="正在读取容器实例…" />
        <template v-else>
            <a-empty v-if="!pod" description="暂无运行中的应用容器" />
            <pod-terminal v-else :key="pod.metadata.uid" :pod="pod" :namespace="namespace" :container-options="containerOptions"
                :requested-container="$route.query.containerName" :initial-mode="$route.query.mode">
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
import { sitePanelPods, sitePodSelector, siteTerminalContainers } from '@/utils/site-panel';

export default {
    props: ['data'],
    components: { PodTerminal, PodInstanceSelect },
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
.workload-terminal { box-sizing: border-box; display: flex; flex-direction: column; gap: 12px; padding: 16px; height: 100%; min-height: 0; }
</style>
