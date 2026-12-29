<template>
    <div class="runtime-page">
        <section class="runtime-overview" aria-label="运行概览">
            <div class="runtime-heading">
                <div>
                    <h2>运行概览</h2>
                    <a-tag :color="health.color">{{ health.label }}</a-tag>
                </div>
                <a-space wrap>
                    <a-button v-if="monitorState === 'available' && runtime.rows.length > 1" @click="comparisonOpen = !comparisonOpen">
                        {{ comparisonOpen ? '收起副本对比' : '副本对比' }}
                    </a-button>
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
                    <dd>
                        <a-button v-if="podsReady && runtime.latest" type="text" @click="openPod(runtime.latest)">{{ runtime.latest.reason }}</a-button>
                        <span v-else>{{ podsReady ? '暂无异常' : '—' }}</span>
                    </dd>
                    <span v-if="podsReady && runtime.latest" class="pod-identity">{{ runtime.latest.name }}</span>
                </div>
            </dl>
        </section>

        <section class="runtime-pods" aria-label="Pod 列表">
            <h2>Pod 列表</h2>
            <a-alert v-if="podsError" type="warning">{{ podsError }}</a-alert>
            <a-table v-else row-key="uid" :data="runtime.rows" :loading="podsLoading" :scroll="{ x: 650 }"
                :pagination="{ pageSize: 10, hideOnSinglePage: true }" @row-click="openPod">
                <template #columns>
                    <a-table-column title="Pod" :width="240">
                        <template #cell="{ record }">
                            <a-button type="text" class="pod-link" @click.stop="openPod(record)">{{ record.name }}</a-button>
                        </template>
                    </a-table-column>
                    <a-table-column title="状态" :width="110">
                        <template #cell="{ record }"><a-tag :color="podHealth[record.health].color">{{ podHealth[record.health].label }}</a-tag></template>
                    </a-table-column>
                    <a-table-column title="节点" :width="130">
                        <template #cell="{ record }">{{ record.node || '—' }}</template>
                    </a-table-column>
                    <a-table-column title="重启次数" data-index="restarts" :width="90" />
                    <a-table-column title="当前原因">
                        <template #cell="{ record }">{{ record.reason || '—' }}</template>
                    </a-table-column>
                </template>
                <template #empty><a-empty description="暂无 Pod" /></template>
            </a-table>
        </section>

        <section v-if="comparisonOpen && monitorState === 'available' && runtime.rows.length > 1" class="runtime-pods" aria-label="副本对比">
            <h2>副本对比</h2>
            <pods-cilium-charts :list="podNames" :namespace="namespace" mode="comparison" />
        </section>

        <a-drawer :visible="Boolean(selectedPod)" width="min(960px, 100vw)" :footer="false" unmount-on-close
            role="dialog" aria-modal="true" aria-labelledby="runtime-pod-title" @cancel="selectedUid = ''"
            @open="detailTitle?.focus()" @close="restorePodFocus">
            <template #title><span id="runtime-pod-title" ref="detailTitle" class="pod-identity" tabindex="-1">{{ selectedPod?.name }}</span></template>
            <template v-if="selectedPod">
                <a-tabs v-model:active-key="detailTab">
                    <a-tab-pane key="overview" title="概览">
                        <div class="pod-facts">
                            <a-tag :color="podHealth[selectedPod.health].color">{{ podHealth[selectedPod.health].label }}</a-tag>
                            <span>节点 {{ selectedPod.node || '—' }}</span>
                            <span>重启 {{ selectedPod.restarts }} 次</span>
                            <span v-if="selectedPod.reason">{{ selectedPod.reason }}</span>
                        </div>

                        <section class="pod-section" aria-label="容器状态">
                            <h3>容器状态</h3>
                            <a-table row-key="name" :data="selectedPod.containers" :pagination="false" :scroll="{ x: 480 }" size="small">
                                <template #columns>
                                    <a-table-column title="容器" data-index="name" />
                                    <a-table-column title="状态">
                                        <template #cell="{ record }">{{ containerState(record) }}</template>
                                    </a-table-column>
                                    <a-table-column title="重启" data-index="restartCount" :width="70" />
                                    <a-table-column title="上次退出原因">
                                        <template #cell="{ record }">{{ record.lastState?.terminated?.reason || '—' }}</template>
                                    </a-table-column>
                                </template>
                                <template #empty><a-empty description="暂无容器状态" /></template>
                            </a-table>
                        </section>

                        <section class="pod-section" aria-label="最近事件">
                            <h3>最近事件</h3>
                            <a-spin :loading="eventsLoading" class="pod-events">
                                <a-alert v-if="eventsError" type="warning">无法读取此 Pod 的事件</a-alert>
                                <ol v-else-if="events.length">
                                    <li v-for="event in events" :key="event.id">
                                        <div><a-tag :color="event.type === 'Warning' ? 'orange' : 'gray'">{{ event.reason }}</a-tag><span>{{ formatEventTime(event.time) }}</span></div>
                                        <p>{{ event.message }}</p>
                                    </li>
                                </ol>
                                <a-empty v-else-if="!eventsLoading" description="暂无最近事件" />
                            </a-spin>
                        </section>

                        <section v-if="detailTab === 'overview'" class="pod-section" aria-label="资源与网络趋势">
                            <h3>资源与网络趋势</h3>
                            <pods-cilium-charts v-if="monitorState === 'available'" :key="selectedPod.uid"
                                :list="selectedPodNames" :namespace="namespace" mode="overview" />
                            <a-alert v-else :type="monitorState === 'error' ? 'warning' : 'info'">
                                {{ monitorMessage }}
                                <router-link v-if="monitorState === 'unavailable'" :to="installMonitorRoute">安装监控</router-link>
                            </a-alert>
                        </section>
                    </a-tab-pane>
                    <a-tab-pane key="diagnostics" title="高级诊断">
                        <pods-cilium-charts v-if="detailTab === 'diagnostics' && monitorState === 'available'" :key="selectedPod.uid"
                            :list="selectedPodNames" :namespace="namespace" mode="diagnostics" />
                        <a-alert v-else-if="detailTab === 'diagnostics'" :type="monitorState === 'error' ? 'warning' : 'info'">
                            {{ monitorMessage }}
                            <router-link v-if="monitorState === 'unavailable'" :to="installMonitorRoute">安装监控</router-link>
                        </a-alert>
                    </a-tab-pane>
                </a-tabs>
            </template>
        </a-drawer>
    </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import dayjs from 'dayjs';
import { k8sproxy, panelApi } from '@/utils/api';
import { useNamespaceStore } from '@/store';
import { sitePodSelector } from '@/utils/site-panel';
import { recentPodEvents, workloadRuntime } from '@/utils/pod-runtime.mjs';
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
const comparisonOpen = ref(false);
const selectedUid = ref('');
const detailTitle = ref(null);
const detailTab = ref('overview');
const events = ref([]);
const eventsLoading = ref(false);
const eventsError = ref(false);
const runtime = computed(() => workloadRuntime(props.data, pods.value));
const podNames = computed(() => runtime.value.rows.map(row => row.name));
const selectedPod = computed(() => runtime.value.rows.find(row => row.uid === selectedUid.value));
const selectedPodNames = computed(() => selectedPod.value ? [selectedPod.value.name] : []);
const podHealth = {
    failed: { label: '异常', color: 'red' },
    pending: { label: '未就绪', color: 'orange' },
    ready: { label: '已就绪', color: 'green' },
    terminating: { label: '终止中', color: 'gray' },
    completed: { label: '已完成', color: 'gray' },
};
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
let eventController;
let podTrigger;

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
        if (selectedUid.value && !selectedPod.value) selectedUid.value = '';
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
    if (selectedUid.value) loadEvents(selectedUid.value);
}

function openPod(row) {
    podTrigger = document.activeElement;
    detailTab.value = 'overview';
    selectedUid.value = row.uid;
}

function restorePodFocus() {
    if (!selectedUid.value && podTrigger?.isConnected) podTrigger.focus();
}

async function loadEvents(uid) {
    eventController?.abort();
    events.value = [];
    eventsError.value = false;
    eventsLoading.value = Boolean(uid);
    if (!uid) return;
    const controller = new AbortController();
    eventController = controller;
    try {
        const { data } = await k8sproxy.get(`/api/v1/namespaces/${encodeURIComponent(namespace.value)}/events`, {
            params: { fieldSelector: `involvedObject.kind=Pod,involvedObject.uid=${uid}` }, signal: controller.signal, noAlert: true,
        });
        if (controller.signal.aborted) return;
        if (!Array.isArray(data?.items)) throw new Error('Pod 事件不可用');
        events.value = recentPodEvents(data.items, uid);
    } catch {
        if (!controller.signal.aborted) eventsError.value = true;
    } finally {
        if (!controller.signal.aborted) eventsLoading.value = false;
    }
}

function containerState(container) {
    if (container.state?.running) return container.ready ? '已就绪' : '运行中，尚未就绪';
    return container.state?.waiting?.reason || container.state?.terminated?.reason || '—';
}

function formatEventTime(value) {
    return value && dayjs(value).isValid() ? dayjs(value).format('MM-DD HH:mm:ss') : '—';
}

watch(podScope, ([nextNamespace, nextUid, selector], previous = []) => {
    if (nextNamespace === previous[0] && nextUid === previous[1] && JSON.stringify(selector) === JSON.stringify(previous[2])) return;
    selectedUid.value = '';
    comparisonOpen.value = false;
    pods.value = [];
    podsReady.value = false;
    loadPods();
}, { immediate: true });
watch(selectedUid, loadEvents, { flush: 'sync' });
loadMonitorState();
onBeforeUnmount(() => {
    podController?.abort();
    monitorController?.abort();
    eventController?.abort();
});
</script>

<style scoped>
.runtime-page{flex:1;min-width:0;min-height:0;overflow:auto;padding:20px;display:grid;gap:16px;align-content:start;}
.runtime-overview,.runtime-pods{min-width:0;padding:18px;background:var(--color-bg-2);border:1px solid var(--color-border-2);border-radius:8px;}
.runtime-heading,.runtime-heading>div:first-child,.pod-facts{display:flex;align-items:center;gap:12px;flex-wrap:wrap;}
.runtime-heading{justify-content:space-between;}
.runtime-page h2,.pod-section h3{margin:0;font-size:16px;font-weight:600;}
.runtime-summary{margin:16px 0 0;display:grid;grid-template-columns:1fr 1fr 1.5fr;background:var(--color-fill-1);border:1px solid var(--color-border-2);border-radius:6px;}
.runtime-summary>div{min-width:0;padding:14px 16px;}
.runtime-summary>div+div{border-left:1px solid var(--color-border-2);}
.runtime-summary dt,.pod-facts,.pod-events li span{color:var(--color-text-2);}
.runtime-summary dd{margin:6px 0;line-height:1.35;}
.replica-count{font-size:28px;font-weight:650;font-variant-numeric:tabular-nums;}
.replica-count span{font-size:18px;color:var(--color-text-3);}
.has-issues{color:rgb(var(--orange-7));}
.runtime-reason .arco-btn,.pod-link{padding-inline:0;max-width:100%;text-align:left;height:auto;white-space:normal;overflow-wrap:anywhere;}
.pod-link,.pod-identity{font-family:ui-monospace,monospace;}
.pod-identity{overflow-wrap:anywhere;}
.runtime-pods h2,.pod-section h3{margin-bottom:12px;}
.runtime-pods :deep(tbody .arco-table-tr){cursor:pointer;}
.pod-facts{margin:4px 0 16px;}
.pod-section+.pod-section{margin-top:22px;}
.pod-events{display:block;}
.pod-events ol{list-style:none;margin:0;padding:0;border-top:1px solid var(--color-border-2);}
.pod-events li{padding:8px 0;border-bottom:1px solid var(--color-border-2);}
.pod-events li div{display:flex;align-items:center;justify-content:space-between;gap:8px;}
.pod-events li p{margin:5px 0 0;overflow-wrap:anywhere;}
@media(max-width:640px){
    .runtime-page{padding:10px;gap:10px;}
    .runtime-overview,.runtime-pods{padding:12px;}
    .runtime-summary{grid-template-columns:1fr 1fr;}
    .runtime-summary>div{padding:10px;}
    .runtime-summary .runtime-reason{grid-column:1/-1;border-left:0;border-top:1px solid var(--color-border-2);}
}
</style>
