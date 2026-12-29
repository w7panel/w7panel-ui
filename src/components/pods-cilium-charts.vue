<template>
    <div class="pod-metrics" :class="{ 'pod-metrics--overview': mode === 'overview' }">
        <div class="pod-metrics-toolbar">
            <a-radio-group v-if="mode === 'diagnostics'" v-model="activeType" type="button" aria-label="选择指标">
                <a-radio v-for="metric in diagnosticKeys" :key="metric" :value="metric">{{ definitions[metric].title }}</a-radio>
            </a-radio-group>
            <h2 v-else class="pod-metrics-title">Pod 监控</h2>
            <div class="pod-metrics-controls">
                <a-range-picker v-model:model-value="timeRange" show-time :allow-clear="false"
                    :disabled-date="disabledMetricDate" :shortcuts="metricShortcuts" shortcuts-position="right" />
                <a-select v-model="step" aria-label="采样步长" :options="stepOptions" style="width:120px" />
            </div>
        </div>
        <statistics-analysis-charts
            :model-value="mode"
            :groups="metricGroups"
            :show-tabs="false"
            :picker-value="timeRange"
            :step="step"
            :retention-seconds="METRIC_RETENTION_SECONDS"
            allow-partial-range
        />
    </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import CryptoJS from 'crypto-js';
import dayjs from 'dayjs';
import { panelApi } from '@/utils/api';
import { getUserInfo } from '@/utils/auth';
import StatisticsAnalysisCharts from '@/components/statistics-analysis-charts.vue';
import { clipMetricQueryRange, METRIC_30S_STEPS, METRIC_60S_STEPS, METRIC_RETENTION_SECONDS } from '@/config/monitor';
import { formatPodMetric, podMetricDisplay, podNetworkRateQuery } from '@/utils/pod-runtime.mjs';

const props = defineProps({
    list: { type: Array, required: true },
    namespace: { type: String, default: 'default' },
    mode: { type: String, default: 'overview' },
});
const definitions = {
    cpu: { title: 'CPU', unit: '核' },
    memory: { title: '内存', unit: 'MiB' },
    bandwidth: {
        title: '收发带宽',
        counter: 'bytes',
        unit: 'bps',
        emptyText: '暂无带宽数据',
    },
    packets: { title: '收发包速率', counter: 'packets', unit: '包/s', emptyText: '暂无收发包数据' },
    flow: { title: 'Hubble 流事件', unit: 'flow/s', metric: 'hubble_flows_processed_total' },
    drop: { title: 'Cilium 丢弃事件', unit: '次/s', metric: 'hubble_drop_total' },
    dns: { title: 'DNS 查询', unit: '次/s', metric: 'hubble_dns_queries_total' },
    tcp: { title: 'TCP 标志事件', unit: '次/s', metric: 'hubble_tcp_flags_total' },
    http: { title: 'HTTP 请求', unit: '次/s', metric: 'hubble_http_requests_total' },
};
const diagnosticKeys = ['flow', 'drop', 'dns', 'tcp', 'http'];
const activeType = ref('flow');
const multiplePods = computed(() => props.list.length > 1);
const chartKeys = computed(() => props.mode === 'overview' ? ['cpu', 'memory', 'bandwidth', 'packets'] : [activeType.value]);
const timeRange = ref([dayjs().subtract(1, 'hour').toDate(), dayjs().toDate()]);
const preferredStep = ref(null);
const stepOptions = computed(() => props.mode === 'diagnostics' ? METRIC_30S_STEPS : METRIC_60S_STEPS);
const step = computed({
    get: () => stepOptions.value.find(item => item.value === preferredStep.value)?.value ?? stepOptions.value[0].value,
    set: value => { preferredStep.value = value; },
});
const metricShortcuts = [5, 30, 60, 180, 720, 1440]
    .map(minutes => ({
        label: minutes < 60 ? `${minutes}分钟` : minutes < 1440 ? `${minutes / 60}小时` : '1天',
        value: () => [dayjs().subtract(minutes, 'minute').toDate(), dayjs().toDate()],
    }));
const states = ref({});
const metricGroups = computed(() => [{
    key: props.mode,
    charts: chartKeys.value.map(key => {
        const { scale, unit = definitions[key].unit } = podMetricDisplay(key, states.value[key]?.series);
        const formatter = value => formatPodMetric(value, key, scale);
        return {
            key,
            ...definitions[key],
            ...states.value[key],
            unit,
            option: {
                xAxis: { splitNumber: 4, axisLabel: { hideOverlap: true } },
                yAxis: { axisLabel: { formatter } },
                tooltip: {
                    valueFormatter: value => {
                        const formatted = formatter(value);
                        return key === 'bandwidth' || formatted === '—' ? formatted : formatted + ' ' + unit;
                    },
                },
                legend: { show: multiplePods.value || props.mode !== 'overview' || Boolean(definitions[key].counter) },
            },
            stepOptions: stepOptions.value,
            emptyText: states.value[key]?.error ? '无法读取指标，请调整时间范围后重试。'
                : definitions[key].emptyText || (definitions[key].metric ? '暂无观测数据' : '当前时间范围暂无指标数据'),
        };
    }),
}]);
const userInfo = getUserInfo() || {};
const isCkm = userInfo['w7.cc/is-ckm-req'] === 'true' || userInfo['w7.cc/is-cvm-req'] === 'true';

function translateToHostName(name, namespace, clusterName) {
    const namePrefix = `${name}-${namespace}-${clusterName}`;
    const nameKey = `${name}+${namespace}+${clusterName}`;
    const nameSuffix = CryptoJS.enc.Hex.stringify(CryptoJS.enc.Utf8.parse(nameKey));
    const fullPath = `${namePrefix}-${nameSuffix}`;
    if (fullPath.length < 64) return fullPath;
    const hash = CryptoJS.SHA256(fullPath).toString(CryptoJS.enc.Hex);
    return /[a-z0-9]/.test(fullPath[56])
        ? fullPath.substring(0, 57) + '-' + hash.substring(0, 5)
        : fullPath.substring(0, 56) + '-' + hash.substring(0, 6);
}

const podContext = computed(() => {
    const namespace = isCkm ? userInfo['w7.cc/k3k-namespace'] || props.namespace : props.namespace;
    const clusterName = userInfo['w7.cc/k3k-name'];
    const names = new Map(props.list.map(name => [
        isCkm && clusterName ? translateToHostName(name, props.namespace, clusterName) : name,
        name,
    ]));
    return { namespace, names };
});

function escapeRegex(value) {
    return value.replace(/[\\.*+?()[\]{}|^$]/g, '\\$&');
}

function getQuery(key, { namespace, names }) {
    const podNames = Array.from(names.keys(), escapeRegex).join('|');
    const podSelector = `namespace=${JSON.stringify(namespace)},pod=~${JSON.stringify(`^(${podNames})$`)}`;
    if (key === 'cpu') return `sum by (pod) (rate(pod_cpu_usage_seconds_total{${podSelector}}[5m]))`;
    if (key === 'memory') return `sum by (pod) (pod_memory_working_set_bytes{${podSelector}})`;
    if (definitions[key].counter) return podNetworkRateQuery(podSelector, definitions[key].counter);
    const match = JSON.stringify(`^${escapeRegex(namespace)}/(${podNames})$`);
    const metric = definitions[key].metric;
    return `sum by (source) (rate(${metric}{source=~${match}}[5m]))`
        + ` or sum by (destination) (rate(${metric}{destination=~${match}}[5m]))`;
}

function chartSeries(key, rows, names) {
    return rows.flatMap(row => {
        const { pod, direction, source, destination } = row.metric || {};
        const context = source || destination || '';
        const podName = names.get(pod || context.slice(context.indexOf('/') + 1));
        if (!podName) return [];
        const label = definitions[key].metric ? (source ? '出站' : '入站')
            : definitions[key].counter ? (direction === 'in' ? '入站' : '出站') : '';
        const name = props.mode === 'overview' && !multiplePods.value && label ? label : [podName, label].filter(Boolean).join(' / ');
        const data = (row.values || []).flatMap(([seconds, value]) => {
            const number = Number(value);
            if (value == null || !Number.isFinite(number)) return [];
            return [[seconds * 1000, key === 'memory' ? number / 1024 ** 2 : number]];
        });
        return data.length ? [{ name, data, smooth: false }] : [];
    });
}

function disabledMetricDate(current) {
    const now = dayjs();
    return dayjs(current).isAfter(now, 'day') || dayjs(current).isBefore(now.subtract(METRIC_RETENTION_SECONDS, 'second'), 'day');
}

let pending;
watch([chartKeys, timeRange, step, podContext], async ([keys, selectedRange, interval, context]) => {
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    const range = selectedRange?.length === 2
        ? clipMetricQueryRange(dayjs(selectedRange[0]).unix(), dayjs(selectedRange[1]).unix()) : null;
    const canQuery = Boolean(range && context.names.size);
    states.value = Object.fromEntries(keys.map(key => [key, { loading: canQuery }]));
    if (!canQuery) return;

    await Promise.all(keys.map(async key => {
        try {
            const { data } = await panelApi.get('/metrics/query-range', {
                params: { ...range, step: interval, query: getQuery(key, context), local: 1 },
                signal: controller.signal,
                noAlert: true,
            });
            if (controller.signal.aborted) return;
            const rows = data?.data?.result || data?.result;
            if (!Array.isArray(rows)) throw new Error('指标查询结果不可用');
            states.value[key] = { series: chartSeries(key, rows, context.names) };
        } catch {
            if (!controller.signal.aborted) states.value[key] = { error: true };
        }
    }));
}, { immediate: true });
onBeforeUnmount(() => pending?.abort());
</script>

<style scoped>
.pod-metrics{min-width:0;}
.pod-metrics-toolbar,.pod-metrics-controls{display:flex;align-items:center;gap:12px;flex-wrap:wrap;}
.pod-metrics-toolbar{justify-content:space-between;}
.pod-metrics-title{margin:0;font-size:16px;font-weight:600;}
.pod-metrics-controls{max-width:100%;margin-inline-start:auto;justify-content:flex-end;}
.pod-metrics-controls :deep(.arco-picker){max-width:100%;}
.pod-metrics-toolbar :deep(.arco-radio-group){flex-wrap:wrap;}
.pod-metrics--overview{container-type:inline-size;}
.pod-metrics--overview :deep(.statistics-analysis-chart),.pod-metrics--overview :deep(.monitor-stat-chart){min-height:300px;}
@container (min-width:840px){.pod-metrics--overview :deep(.statistics-analysis-grid){grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;}}
@media(max-width:640px){.pod-metrics-controls :deep(.arco-picker){width:100%;}.pod-metrics-toolbar{align-items:flex-start;}}
</style>
