<template>
    <main ref="root" class="site-panel-embed">
        <a-alert v-if="error" type="error">
            {{ error }}<a-button type="text" @click="load">重试</a-button>
        </a-alert>
        <a-spin v-if="loading" class="site-panel-loading" tip="加载中..." />
        <template v-else-if="hasLoaded">
            <div v-if="view === 'files'" class="site-panel-files">
                <app-files ref="files" :is_component="true" :componentData="fileData" :compact="true" />
            </div>
            <template v-else>
                <pod-terminal v-if="view === 'terminal' && selectedPod" :key="terminalKey" :pod="selectedPod"
                    :namespace="resourceNamespace" :container-options="terminalContainers" :requested-container="container"
                    :initial-mode="$route.query.mode" :auto-start="$route.query.mode !== 'tui'" :history-key="scopeKey"
                    :can-resume="canResumeTerminal" @selection-change="selectTerminalTarget">
                    <template #actions>
                        <a-button :loading="refreshing" @click="load">刷新实例</a-button>
                    </template>
                </pod-terminal>
                <template v-else-if="view === 'logs' || !error">
                    <div class="site-panel-toolbar">
                        <pod-instance-select v-if="view === 'logs'" v-model="podName" :pods="pods" show-phase />
                        <a-button :loading="refreshing" @click="load">刷新实例</a-button>
                    </div>
                    <a-empty v-if="!selectedPod" :description="view === 'terminal' ? '暂无运行中的应用容器' : '暂无可查看日志的容器实例'" />
                    <pod-log v-else-if="view === 'logs'" ref="log" :key="podKey" :show="logReady" mode="inline" :podName="podName" :namespace="resourceNamespace" :containers="logContainers" :container="logContainers[0] || ''" :height="logHeight" />
                </template>
            </template>
        </template>
    </main>
</template>
<script>
import { getAppGroupApi, logicalGroupName } from '@/utils/appgroup';
import AppFiles from './files.vue';
import PodTerminal from '@/components/pod-terminal.vue';
import PodInstanceSelect from '@/components/pod-instance-select.vue';
import { selectTerminalContainer, terminalSelection } from '@/utils/pod-terminal';
import { getWebshell } from '@/utils/auth';
import PodLog from '@/components/pod-log.vue';
import { k8sproxy } from '@/utils/api';
import { resolveSiteFileTarget } from '@/utils/site-file-menu';
import { SITE_PANEL_VIEWS, selectTerminalPod, siteDeployment, sitePodSelector, sitePanelPods, siteTerminalContainers } from '@/utils/site-panel';

export default {
    name: 'SitePanelEmbed',
    props: {
        workload: Object,
        tool: String,
    },
    components: { AppFiles, PodTerminal, PodInstanceSelect, PodLog },
    data: () => ({ loading: false, refreshing: false, loadedScope: '', error: '', fileData: null, application: null, pods: [], podName: '', container: '', logReady: false, logHeight: 520, requestId: 0 }),
    computed: {
        view() { return this.tool || this.$route.params.view; },
        group() { return this.$route.params.group; },
        namespace() { return typeof this.$route.query.namespace === 'string' ? this.$route.query.namespace : 'default'; },
        resourceNamespace() { return this.application?.metadata?.namespace || this.namespace; },
        scopeKey() {
            const pod = this.view === 'terminal' ? this.$route.query.pod : undefined;
            const { groupUid, workload, workloadUid, resourceNamespace } = this.$route.query;
            return JSON.stringify([this.view, this.group, this.namespace, pod === undefined ? [] : [pod], groupUid, workload, workloadUid, resourceNamespace]);
        },
        hasLoaded() { return this.loadedScope === this.scopeKey; },
        canResumeTerminal() { return getWebshell() !== 'false'; },
        selectedPod() { return this.pods.find(pod => pod.metadata.name === this.podName); },
        podKey() { return JSON.stringify([this.resourceNamespace, this.selectedPod?.metadata.uid || this.podName]); },
        terminalKey() {
            const status = this.selectedPod?.status?.containerStatuses?.find(item => item.name === this.container);
            return JSON.stringify([this.podKey, this.container, status?.containerID || '', this.$route.query.mode]);
        },
        terminalContainers() {
            return siteTerminalContainers(this.application, this.selectedPod);
        },
        logContainers() { return [...(this.selectedPod?.spec?.containers || []), ...(this.selectedPod?.spec?.initContainers || [])].map(item => item.name); }
    },
    watch: {
        '$route.fullPath': { immediate: true, handler() { this.load(); } },
        podKey(key) {
            this.logReady = false;
            // PodLog initializes its stream immediately; mount only after the frame has a layout.
            this.$nextTick(() => { if (key === this.podKey) this.logReady = true; });
        }
    },
    mounted() {
        if (!this.workload) {
            this.frameBridge = { canLeave: () => this.canLeave() };
            window.__W7_SITE_PANEL__ = this.frameBridge;
            this.beforeUnload = event => {
                if (!this.hasFileDraft()) return;
                event.preventDefault(); event.returnValue = '';
            };
            window.addEventListener('beforeunload', this.beforeUnload);
        }
        this.resizeObserver = new ResizeObserver(() => {
            this.logHeight = Math.max(240, this.$refs.root.clientHeight - 68);
            window.dispatchEvent(new Event('resize'));
        });
        this.resizeObserver.observe(this.$refs.root);
    },
    beforeUnmount() {
        this.requestId++;
        this.resizeObserver?.disconnect();
        window.removeEventListener('beforeunload', this.beforeUnload);
        if (window.__W7_SITE_PANEL__ === this.frameBridge) delete window.__W7_SITE_PANEL__;
    },
    methods: {
        selectTerminalTarget({ containerName }) {
            if (containerName) this.container = containerName;
        },
        logTargetKey(log) {
            if (!log?.currentContainer || !this.selectedPod) return '';
            const statuses = [...(this.selectedPod.status?.containerStatuses || []), ...(this.selectedPod.status?.initContainerStatuses || [])];
            const status = statuses.find(item => item.name === log.currentContainer);
            return JSON.stringify([this.podKey, log.currentContainer, status?.containerID || '', status?.restartCount || 0]);
        },
        hasFileDraft() {
            const files = this.$refs.files;
            return !!(files?.file?.openTabs?.some(tab => tab.modified) || files?.fileCatch?.length || files?.mfEdit);
        },
        async canLeave() {
            if (!this.hasFileDraft()) return true;
            return new Promise(resolve => this.$modal.confirm({
                title: '未保存的文件', content: '文件有未保存的修改，确定离开吗？',
                okText: '放弃并离开', cancelText: '继续编辑',
                onOk: () => resolve(true), onCancel: () => resolve(false),
                hideCancel: false, maskClosable: false, closable: false,
            }));
        },
        async load() {
            const requestId = ++this.requestId;
            const scope = this.scopeKey, view = this.view, namespace = this.namespace, groupName = this.group;
            // Refresh the list without disposing a usable terminal or resetting log controls.
            this.refreshing = this.hasLoaded;
            this.loading = !this.hasLoaded;
            this.error = '';
            if (this.loading) this.logReady = false;
            try {
                if (!SITE_PANEL_VIEWS.includes(view)) throw new Error('不支持的站点工具');
                if (!groupName || !namespace) throw new Error('缺少站点或命名空间');
                let application = this.workload;
                if (!application) {
                    const appGroup = (await k8sproxy.get(getAppGroupApi(groupName), { noAlert: true })).data;
                    if (requestId !== this.requestId) return;
                    const main = siteDeployment(appGroup, logicalGroupName(appGroup), namespace, this.$route.query);
                    const ns = encodeURIComponent(main.namespace);
                    application = (await k8sproxy.get(`/apis/apps/v1/namespaces/${ns}/deployments/${encodeURIComponent(main.name)}`, { noAlert: true })).data;
                    if (requestId !== this.requestId) return;
                    const meta = application.metadata;
                    const binding = meta?.annotations?.['w7panel.com/group-name'] || meta?.labels?.['w7panel.com/group-name'];
                    if (meta?.deletionTimestamp || (binding && binding !== groupName) ||
                        (this.$route.query.workloadUid && (meta?.uid !== this.$route.query.workloadUid ||
                            meta.name !== main.name || meta.namespace !== main.namespace)) ||
                        (main.creationTimestamp && meta?.creationTimestamp !== main.creationTimestamp)) {
                        throw new Error('站点工作负载已变化，请刷新后重试');
                    }
                    if (view === 'files') {
                        const target = resolveSiteFileTarget(groupName);
                        this.fileData = { kind: target.kind, id: main.name, namespace: main.namespace,
                            workload: application, path: decodeURIComponent(target.path) };
                        this.loadedScope = scope;
                        return;
                    }
                }
                const ns = encodeURIComponent(application.metadata?.namespace || namespace);
                const { data } = await k8sproxy.get(`/api/v1/namespaces/${ns}/pods`, { params: { labelSelector: sitePodSelector(application) }, noAlert: true });
                if (requestId !== this.requestId) return;
                const log = view === 'logs' ? this.$refs.log : null;
                const previousLogTarget = this.logTargetKey(log);
                this.application = application;
                this.pods = sitePanelPods(data?.items || [], view)
                    .filter(pod => view !== 'terminal' || siteTerminalContainers(application, pod).length > 0);
                const requestedPod = this.$route.query.pod;
                const saved = view === 'terminal' ? terminalSelection(scope) : undefined;
                if (view === 'terminal') {
                    const targetPod = requestedPod === undefined ? saved?.podName : requestedPod;
                    this.podName = selectTerminalPod(this.pods, targetPod)?.metadata.name || '';
                    if (targetPod !== undefined && !this.podName) {
                        this.error = `指定的 Pod「${targetPod ?? ''}」不可用，请确认它属于当前工作负载且有运行中的应用容器。`;
                    }
                } else if (scope !== this.loadedScope || !this.pods.some(pod => pod.metadata.name === this.podName)) {
                    this.podName = this.pods.find(pod => pod.metadata.name === requestedPod)?.metadata.name || this.pods[0]?.metadata.name || '';
                }
                if (scope !== this.loadedScope || !this.terminalContainers.includes(this.container)) {
                    this.container = saved?.containerName
                        || selectTerminalContainer(this.terminalContainers, this.$route.query.containerName);
                }
                this.loadedScope = scope;
                const nextLogTarget = this.logTargetKey(log);
                if (log && previousLogTarget !== nextLogTarget) {
                    await this.$nextTick();
                    // Reconnect a restarted container without resetting the selected log controls.
                    if (requestId === this.requestId && this.$refs.log === log && this.logTargetKey(log) === nextLogTarget) log.fetchLog();
                }
            } catch (error) {
                if (requestId === this.requestId) this.error = error.response?.data?.message || error.message || '站点工具加载失败';
            } finally {
                if (requestId === this.requestId) {
                    this.loading = false;
                    this.refreshing = false;
                    await this.$nextTick();
                    if (requestId === this.requestId && this.loadedScope === scope) this.logReady = true;
                }
            }
        }
    }
};
</script>
<style scoped>
.site-panel-embed{box-sizing:border-box;height:100vh;min-height:0;display:flex;flex-direction:column;gap:16px;padding:16px;background:var(--color-bg-1);overflow:hidden}.site-panel-loading{margin:auto}.site-panel-files{flex:1;min-height:0;overflow:auto}.site-panel-toolbar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;flex-shrink:0}.site-panel-embed :deep(.pod-log-inline){min-height:0;max-height:100%}
</style>
