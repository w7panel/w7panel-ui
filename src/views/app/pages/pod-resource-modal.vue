<template>
    <a-modal visible :title="app.metadata.name + ' · Pod 资源限制'" width="min(920px, 96vw)"
        :mask-closable="false" :closable="!saving" :esc-to-close="!saving"
        :cancel-button-props="{disabled: saving}" :ok-loading="saving" :ok-button-props="{disabled: !context}"
        :on-before-ok="save" @cancel="$emit('close')">
        <a-spin :loading="saving || (!context && !error)" style="width:100%">
            <workload-resources v-if="context" :form="form" :slider-max="sliderMax" :limit-min="limitMin"
                :remaining="context.remaining">
                <template #options>
                    <a-checkbox v-model="predict" class="ml-16">多副本预测</a-checkbox>
                </template>
                <template v-if="predict" #before>
                    <div class="replica-row">
                        <span>副本数</span>
                        <a-slider v-if="sliderReplicas > 1" :model-value="Math.min(forecastCount, sliderReplicas)" :min="1" :max="sliderReplicas"
                            :step="1" aria-label="预测副本数" @update:model-value="replicas = $event" />
                        <span v-else />
                        <a-input-number v-model="replicas" :min="1" :max="context.replicaMax" :precision="0"
                            size="large" :input-attrs="{ 'aria-label': '副本数' }" model-event="input"
                            @blur="replicas = forecastCount" />
                        <a-select model-value="个" :options="['个']" disabled size="large" aria-label="副本数单位" />
                        <span v-if="context.replicaMax" class="replica-quota">
                            剩余 {{ Number.isFinite(context.remaining.pods) ? context.remaining.pods : '-' }} / {{ context.replicaMax }} 个
                        </span>
                        <span v-else-if="sliderReplicas" class="replica-quota">集群容量 {{ sliderReplicas }} 个</span>
                        <span v-else class="replica-quota">Pod 数未设限</span>
                    </div>
                </template>
                <template #summary="{ row }">
                    <div class="sum" :aria-label="row.label + '合计'">
                        <div v-for="line in summary(row)" :key="line.key">
                            <strong :class="{ over: line.status === '超出' }">{{ line.total }}</strong>
                            <a-tag size="small" :color="statusColors[line.status]">{{ line.status }}</a-tag>
                            <div class="formula">{{ line.formula }}</div>
                        </div>
                    </div>
                </template>
            </workload-resources>
            <a-alert v-if="notice && !error" :type="notice.type" class="mt-16" role="status">{{ notice.text }}</a-alert>
            <div v-if="predict" class="hint">准入状态与合计仅用于资源限制预估，副本数修改后实时重算，提交时不会真正修改副本数量。</div>
        </a-spin>
        <a-alert v-if="error" type="error" class="mt-10">{{ error }}</a-alert>
    </a-modal>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { Message } from '@arco-design/web-vue';
import WorkloadResources from '@/components/workload-resources.vue';
import { k8sproxy, panelApi } from '@/utils/api';
import { podResourceMinima, resourceForm, resourceUnitFactor, resourceUnitLabel } from '@/utils/workload-resources.mjs';
import { loadClusterTotals, loadPodQuotaContext, podSliderMaxima, previewPodResources, savePodResources } from '@/utils/app-overview.mjs';

const props = defineProps({
    app: { type: Object, required: true },
    group: { type: Object, required: true },
    apps: Array,
    clusterPods: Number,
});
const emit = defineEmits(['close', 'saved']);
const template = props.app.spec.template;
const form = ref(resourceForm(template.spec.resources, template.metadata?.annotations || {}));
const sliderMax = computed(() => podSliderMaxima(props.group));
const limitMin = computed(() => podResourceMinima(template.spec));
const saving = ref(false);
const error = ref('');
watch(form, () => { error.value = ''; }, { deep: true });
const controller = new AbortController();
onBeforeUnmount(() => controller.abort());

const context = shallowRef();
const predict = ref(false);
const replicas = ref(1);
loadPodQuotaContext(k8sproxy, props.group, props.app, props.apps, controller.signal).then(result => {
    if (controller.signal.aborted) return;
    context.value = result;
    replicas.value = Math.min(result.replicaMax ?? Infinity, Math.max(1, result.row.targetReplicas));
}).catch(() => {
    if (!controller.signal.aborted) error.value = '无法获取应用组配额，请刷新后重试。';
});
const forecastCount = computed(() => Math.min(context.value.replicaMax ?? Infinity, Math.max(1, Math.round(replicas.value || 1))));
// 概览已有集群容量，详情页首次开启预测时按需读取。参考刻度不参与准入校验。
const detailPods = ref();
watch(predict, async () => {
    if (context.value.replicaMax || props.apps || props.clusterPods) return;
    const { signal } = controller;
    const totals = await loadClusterTotals(panelApi, k8sproxy, [{ key: 'pods', total: null }], signal);
    if (!signal.aborted) detailPods.value = totals.pods;
}, { once: true });
const sliderReplicas = computed(() => context.value.replicaMax ?? props.clusterPods ?? detailPods.value);
const preview = computed(() => context.value && previewPodResources(context.value, form.value, predict.value ? forecastCount.value : undefined));
const statusColors = { '正常': 'green', '超出': 'red' };
const number = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 8, useGrouping: false });
function summary(row) {
    const { fields, shared } = preview.value;
    const unit = form.value[row.key + 'Dw'];
    const display = value => number.format(value / resourceUnitFactor(unit)) + ' ' + resourceUnitLabel(unit);
    const directions = row.key === 'up' && (fields.up.value !== fields.down.value || fields.up.status !== fields.down.status);
    return (directions ? row.pair : [row.key]).map(key => {
        const { total, value, count, status } = fields[key];
        const prefix = directions ? (key === 'up' ? '上行 ' : '下行 ') : '';
        return {
            key, status,
            total: prefix + (Number.isFinite(total) ? display(total) : '-'),
            formula: key === 'disk' && shared ? '共享卷按最大声明计一次' : '单副本 ' + display(value) + ' × ' + count + ' 副本',
        };
    });
}
const notice = computed(() => {
    if (!preview.value) return;
    const { exceeded, actualExceeded, unknown, error: invalid } = preview.value;
    if (invalid) return { type: 'error', text: invalid };
    if (unknown) return { type: 'warning', text: '无法确认同组资源用量，请刷新后重试。' };
    if (exceeded.length) return { type: 'error', text: '准入拦截：' + exceeded.join('、') + '超出 AppGroup 配额，请调整副本数或单副本规格。' };
    if (predict.value) {
        if (actualExceeded.length) return { type: 'warning', text: '预测准入通过，实际目标副本数下' + actualExceeded.join('、') + '仍超出配额。' };
        return { type: 'success', text: '准入通过：CPU、内存、带宽' + (form.value.hasDisk ? '、系统盘' : '') + '均在 AppGroup 配额内，可提交保存。' };
    }
});

async function save() {
    if (saving.value || !context.value) return false;
    saving.value = true;
    error.value = '';
    try {
        const changed = await savePodResources(k8sproxy, props.group, props.app, form.value, props.apps, controller.signal, panelApi);
        if (controller.signal.aborted) return false;
        emit('close');
        if (changed) {
            Message.success('Pod 资源限制已更新');
            emit('saved');
        }
        return true;
    } catch (err) {
        error.value = [404,409].includes(err.response?.status) ? '工作负载已变化，请刷新后重试'
            : err.response?.data?.message || err.message || '资源限制保存失败';
        return false;
    } finally {
        saving.value = false;
    }
}
</script>

<style scoped>
.replica-row { display:grid; grid-template-columns:var(--resource-slider-columns); gap:8px; align-items:center; }
.replica-row .arco-slider { box-sizing:border-box; padding:0 10px; }
.replica-quota, .sum { text-align:right; }
.replica-quota, .formula, .hint { font-size:12px; line-height:18px; color:var(--color-text-3); }
.sum > div + div { margin-top:6px; }
.sum strong { margin-right:8px; font-weight:600; }
.over { color:rgb(var(--danger-6)); }
.hint { margin-top:12px; }
@media (max-width:820px) {
    .sum { grid-column:1 / -1; display:flex; flex-wrap:wrap; justify-content:flex-end; gap:8px 20px; }
    .sum > div + div { margin-top:0; }
    .replica-quota { grid-column:1 / -1; }
}
@media (max-width:640px) {
    .replica-row > :nth-child(2) { grid-area:2 / 1 / 3 / -1; }
}
</style>
