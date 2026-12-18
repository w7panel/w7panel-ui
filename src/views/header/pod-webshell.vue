<template>
    <main class="pod-webshell" :class="{ 'pod-webshell-dialog': $route.name === 'dialog-pod-webshell' }">
        <pod-cli-tabs v-if="query.origin === 'nodes'" :ip="query.ip" :origin="query.origin" :type="query.type" />
        <a-spin v-else-if="loading" tip="正在读取容器…" />
        <a-alert v-else-if="error" type="error">{{ error }}<a-button type="text" @click="load">重试</a-button></a-alert>
        <pod-terminal v-else-if="pod" :key="targetKey" :pod="pod" :namespace="query.namespace"
            :requested-container="query.containerName" :initial-mode="query.mode" :shell="query.type" :command="query.command"
            :auto-start="query.mode !== 'tui' && query.setup !== '1'" :history-key="historyKey" :can-resume="canResumeTerminal">
            <template #cli="{ container, command, type, onOpened }">
                <pod-cli-tabs :key="container" :pod="pod.metadata.name" :namespace="query.namespace"
                    :container-name="container" :default-command="command" :type="type" @opened="onOpened" />
            </template>
        </pod-terminal>
    </main>
</template>

<script>
import PodTerminal from '@/components/pod-terminal.vue';
import PodCliTabs from '@/components/pod-cli-tabs.vue';
import { k8sproxy } from '@/utils/api';
import { getWebshell } from '@/utils/auth';

export default {
    components: { PodTerminal, PodCliTabs },
    data: () => ({ pod: null, loading: false, error: '', requestId: 0 }),
    computed: {
        query() { return this.$route.query; },
        targetKey() { return this.$route.fullPath; },
        historyKey() { return JSON.stringify([this.$route.path, this.query.namespace, this.query.pod]); },
        canResumeTerminal() { return getWebshell() !== 'false'; },
    },
    watch: {
        targetKey: { immediate: true, handler() { this.load(); } },
    },
    beforeUnmount() { this.requestId++; },
    methods: {
        async load() {
            const id = ++this.requestId;
            const { origin, namespace, pod } = this.query;
            this.pod = null;
            this.error = '';
            this.loading = origin !== 'nodes';
            if (origin === 'nodes') return;
            try {
                if (typeof namespace !== 'string' || !namespace || typeof pod !== 'string' || !pod) {
                    throw new Error('缺少终端的命名空间或 Pod');
                }
                const response = await k8sproxy.get(`/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(pod)}`, { noAlert: true });
                if (id === this.requestId) this.pod = response.data;
            } catch (error) {
                if (id === this.requestId) this.error = error.response?.data?.message || error.message || '无法读取目标 Pod';
            } finally {
                if (id === this.requestId) this.loading = false;
            }
        },
    },
};
</script>

<style scoped>
.pod-webshell { display: flex; flex-direction: column; box-sizing: border-box; height: 100%; padding: 20px; }
.pod-webshell-dialog { height: 100vh; }
</style>
