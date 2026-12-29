<template>
    <div class="runtime-page">
        <section class="runtime-overview" aria-label="运行概览">
            <div class="runtime-heading">
                <div>
                    <h2>运行概览</h2>
                    <a-tag :color="health.color">{{ health.label }}</a-tag>
                </div>
                <a-space wrap>
                    <a-button :loading="podsLoading" @click="refresh"><template #icon><icon-refresh /></template>刷新</a-button>
                </a-space>
            </div>
            <dl class="runtime-summary">
                <div>
                    <dt>就绪副本</dt>
                    <dd class="replica-count">{{ podsReady ? runtime.ready : '—' }} <span>/ {{ runtime.desired ?? '—' }}</span></dd>
                    <a-progress v-if="podsReady && runtime.desired > 0" :percent="Math.min(1, runtime.ready / runtime.desired)" :show-text="false" :color="runtime.pending ? 'rgb(var(--orange-6))' : 'rgb(var(--green-6))'" size="small" />
                </div>
                <div>
                    <dt>异常或未就绪 Pod</dt>
                    <dd class="replica-count" :class="{ 'has-issues': podsReady && runtime.affected }">{{ podsReady ? runtime.affected : '—' }}</dd>
                </div>
                <div class="runtime-reason">
                    <dt>最近异常原因</dt>
                    <dd>{{ podsReady ? (runtime.latest?.reason || '暂无异常') : '—' }}</dd>
                    <span v-if="podsReady && runtime.latest" class="pod-identity">{{ runtime.latest.name }}</span>
                </div>
            </dl>
        </section>

        <a-alert v-if="podsError" type="warning">{{ podsError }}</a-alert>

        <section v-if="podsReady && podNames.length" class="runtime-monitor" aria-label="Pod 监控">
            <h2>Pod 监控</h2>
            <a-tabs v-if="monitorState === 'available'" v-model:active-key="monitorTab">
                <a-tab-pane key="overview" title="资源与网络趋势">
                    <pods-cilium-charts v-if="monitorTab === 'overview'" :list="podNames"
                        :namespace="namespace" mode="overview" />
                </a-tab-pane>
                <a-tab-pane key="diagnostics" title="高级诊断">
                    <pods-cilium-charts v-if="monitorTab === 'diagnostics'" :list="podNames"
                        :namespace="namespace" mode="diagnostics" />
                </a-tab-pane>
            </a-tabs>
            <a-alert v-else :type="monitorState === 'error' ? 'warning' : 'info'">
                {{ monitorMessage }}
                <router-link v-if="monitorState === 'unavailable'" :to="installMonitorRoute">安装监控</router-link>
            </a-alert>
        </section>
    </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { k8sproxy, panelApi } from '@/utils/api';
import { useNamespaceStore } from '@/store';
import { sitePodSelector } from '@/utils/site-panel';
import { workloadRuntime } from '@/utils/pod-runtime.mjs';
import PodsCiliumCharts from '@/components/pods-cilium-charts.vue';

defineOptions({ inheritAttrs: false });
const props = defineProps({ data: Object });
const namespaceStore = useNamespaceStore();
const namespace = computed(() => props.data?.metadata?.namespace || namespaceStore.namespace || 'default');
const podScope = computed(() => [namespace.value, props.data?.metadata?.uid, props.data?.spec?.selector]);
const pods = ref([]);
const podsReady = ref(false);
const podsLoading = ref(false);
const podsError = ref('');
const monitorState = ref('loading');
const monitorTab = ref('overview');
const runtime = computed(() => workloadRuntime(props.data, pods.value));
const podNames = computed(() => runtime.value.rows.map(row => row.name));
const health = computed(() => {
    if (podsError.value) return { label: '状态未知', color: 'orange' };
    if (!podsReady.value) return { label: '读取中', color: 'gray' };
    const { rows, desired, ready, pending, affected } = runtime.value;
    if (!rows.length) return { label: desired === 0 ? '已缩容' : '暂无 Pod', color: 'gray' };
    if (pending || affected) return { label: ready ? '部分未就绪' : '未就绪', color: 'orange' };
    return ready ? { label: '正常', color: 'green' } : { label: '暂无运行中的 Pod', color: 'gray' };
});
const installMonitorRoute = { path: '/app/store-install', query: { path: 'https://zpk.w7.cc/zpk/respo/info/w7panel_metrics' } };
const monitorMessage = computed(() => ({
    loading: '正在检查监控状态',
    unavailable: '监控未安装，暂无历史指标。',
    error: '无法读取监控状态，请刷新重试。',
})[monitorState.value]);

let podController;
let monitorController;

async function loadPods() {
    podController?.abort();
    const controller = new AbortController();
    podController = controller;
    podsError.value = '';

    let selector;
    try {
        selector = sitePodSelector(props.data);
    } catch {
        pods.value = [];
        podsReady.value = false;
        podsLoading.value = false;
        podsError.value = '无法定位此工作负载的 Pod，请检查工作负载选择器。';
        return;
    }

    podsLoading.value = true;
    try {
        const { data } = await k8sproxy.get(`/api/v1/namespaces/${encodeURIComponent(namespace.value)}/pods`, {
            params: { labelSelector: selector }, signal: controller.signal, noAlert: true,
        });
        if (controller.signal.aborted) return;
        if (!Array.isArray(data?.items)) throw new Error('Pod 列表不可用');
        pods.value = data.items;
        podsReady.value = true;
    } catch {
        if (controller.signal.aborted) return;
        podsReady.value = false;
        podsError.value = '无法读取 Pod 列表，请刷新重试。';
    } finally {
        if (!controller.signal.aborted) podsLoading.value = false;
    }
}

async function loadMonitorState() {
    monitorController?.abort();
    const controller = new AbortController();
    monitorController = controller;
    try {
        const { data } = await panelApi.get('/metrics/state', { signal: controller.signal, noAlert: true });
        if (controller.signal.aborted) return;
        if (typeof data?.canShowPodMetrics !== 'boolean') throw new Error('监控状态不可用');
        monitorState.value = data.canShowPodMetrics ? 'available' : 'unavailable';
    } catch {
        if (!controller.signal.aborted) monitorState.value = 'error';
    }
}

function refresh() {
    loadPods();
    loadMonitorState();
}

watch(podScope, ([nextNamespace, nextUid, selector], previous = []) => {
    if (nextNamespace === previous[0] && nextUid === previous[1] && JSON.stringify(selector) === JSON.stringify(previous[2])) return;
    monitorTab.value = 'overview';
    pods.value = [];
    podsReady.value = false;
    loadPods();
}, { immediate: true });
loadMonitorState();
onBeforeUnmount(() => {
    podController?.abort();
    monitorController?.abort();
});
</script>

<style scoped>
.runtime-page{flex:1;min-width:0;min-height:0;overflow:auto;padding:20px;display:grid;gap:16px;align-content:start;}
.runtime-overview,.runtime-monitor{min-width:0;padding:18px;background:var(--color-bg-2);border:1px solid var(--color-border-2);border-radius:8px;}
.runtime-heading,.runtime-heading>div:first-child{display:flex;align-items:center;gap:12px;flex-wrap:wrap;}
.runtime-heading{justify-content:space-between;}
.runtime-page h2{margin:0;font-size:16px;font-weight:600;}
.runtime-summary{margin:16px 0 0;display:grid;grid-template-columns:1fr 1fr 1.5fr;background:var(--color-fill-1);border:1px solid var(--color-border-2);border-radius:6px;}
.runtime-summary>div{min-width:0;padding:14px 16px;}
.runtime-summary>div+div{border-left:1px solid var(--color-border-2);}
.runtime-summary dt{color:var(--color-text-2);}
.runtime-summary dd{margin:6px 0;line-height:1.35;}
.replica-count{font-size:28px;font-weight:650;font-variant-numeric:tabular-nums;}
.replica-count span{font-size:18px;color:var(--color-text-3);}
.has-issues{color:rgb(var(--orange-7));}
.pod-identity{font-family:ui-monospace,monospace;overflow-wrap:anywhere;}
.runtime-monitor h2{margin-bottom:12px;}
@media(max-width:640px){
    .runtime-page{padding:10px;gap:10px;}
    .runtime-overview,.runtime-monitor{padding:12px;}
    .runtime-summary{grid-template-columns:1fr 1fr;}
    .runtime-summary>div{padding:10px;}
    .runtime-summary .runtime-reason{grid-column:1/-1;border-left:0;border-top:1px solid var(--color-border-2);}
}
</style>
