<template>
    <statistics-analysis-charts
        v-model="activeType"
        :groups="metricGroups"
        :show-tabs="false"
        selector-style="buttons"
        :picker-value="timeRange"
        :step="step"
        :step-options="stepOptions"
        :retention-seconds="METRIC_RETENTION_SECONDS"
        allow-partial-range
    >
        <template #toolbar>
            <div class="pod-metrics-controls">
                <a-range-picker v-model:model-value="timeRange" show-time :allow-clear="false"
                    :disabled-date="disabledMetricDate" :shortcuts="metricShortcuts" shortcuts-position="right" />
                <a-select v-model="step" aria-label="采样步长" :options="stepOptions" style="width:120px" />
            </div>
        </template>
    </statistics-analysis-charts>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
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
const chartKeys = computed(() => props.mode === 'diagnostics'
    ? ['flow', 'drop', 'dns', 'tcp', 'http']
    : ['cpu', 'memory', 'bandwidth', 'packets']);
const activeType = ref();
watch(chartKeys, keys => { activeType.value = keys[0]; }, { immediate: true });
const multiplePods = computed(() => props.list.length > 1);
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
const chartState = ref({});
const activeChart = computed(() => {
    const key = activeType.value;
    const definition = definitions[key];
    const { scale, unit = definition.unit } = podMetricDisplay(key, chartState.value.series);
    const formatter = value => formatPodMetric(value, key, scale);
    return {
        key,
        ...chartState.value,
        unit,
        option: {
            xAxis: { splitNumber: 4, axisLabel: { hideOverlap: true } },
            yAxis: { axisLabel: { formatter } },
            tooltip: {
                valueFormatter: value => {
                    const formatted = formatter(value);
                    return key === 'bandwidth' || formatted === '-' ? formatted : formatted + ' ' + unit;
                },
            },
            legend: { show: multiplePods.value || props.mode !== 'overview' || Boolean(definition.counter) },
        },
        emptyText: chartState.value.error ? '无法读取指标，请调整时间范围后重试。'
            : definition.emptyText || (definition.metric ? '暂无观测数据' : '当前时间范围暂无指标数据'),
    };
});
const metricGroups = computed(() => chartKeys.value.map(key => ({
    key,
    title: definitions[key].title,
    charts: key === activeType.value ? [activeChart.value] : [],
})));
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

watch([activeType, timeRange, step, podContext], async ([key, selectedRange, interval, context], _, onCleanup) => {
    const range = selectedRange?.length === 2
        ? clipMetricQueryRange(dayjs(selectedRange[0]).unix(), dayjs(selectedRange[1]).unix()) : null;
    const canQuery = Boolean(range && context.names.size);
    chartState.value = { loading: canQuery };
    if (!canQuery) return;

    const controller = new AbortController();
    onCleanup(() => controller.abort());
    try {
        const { data } = await panelApi.get('/metrics/query-range', {
            params: { ...range, step: interval, query: getQuery(key, context), local: 1 },
            signal: controller.signal,
            noAlert: true,
        });
        if (controller.signal.aborted) return;
        const rows = data?.data?.result || data?.result;
        if (!Array.isArray(rows)) throw new Error('指标查询结果不可用');
        chartState.value = { series: chartSeries(key, rows, context.names) };
    } catch {
        if (!controller.signal.aborted) chartState.value = { error: true };
    }
}, { immediate: true });
</script>

<style scoped>
.pod-metrics-controls{display:flex;align-items:center;gap:12px;flex-wrap:wrap;max-width:100%;margin-inline-start:auto;justify-content:flex-end;}
.pod-metrics-controls :deep(.arco-picker){max-width:100%;}
@media(max-width:640px){.pod-metrics-controls :deep(.arco-picker){width:100%;}}
</style>
