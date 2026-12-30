<template>
    <div class="resource-editor" :class="{ 'pod-editor': sliderMax }">
        <a-checkbox v-if="!limitsOnly" :model-value="form.merged" @change="changeMode">合并配置</a-checkbox>
        <div class="resource-box">
            <div v-for="row in rows" :key="row.key" class="resource-row" :class="{ 'with-slider': row.slider }">
                <span>{{ row.label }}</span>
                <a-slider v-if="row.slider" v-bind="row.slider" :model-value="sliderValue(row)" :aria-label="row.label"
                    @update:model-value="setSliderValue(row, $event)" />
                <resource-values v-if="!limitsOnly && !form.merged && row.pair.length === 2"
                    :label="row.label" :labels="row.labels" :values="row.pair.map(key => form[key])"
                    @input="(value, i) => form[row.pair[i]] = value" @change="checkLimit(row)" />
                <resource-values v-else :label="row.label" :placeholder="row.placeholder || row.label"
                    :values="[limitsOnly ? form[row.key] : mergedValue(form, row)]"
                    @input="setValue(row, $event)" @change="checkLimit(row)" />
                <a-select v-model="form[row.key + 'Dw']" :options="row.options" size="large" @change="changeUnit(row)" />
            </div>
            <slot />
        </div>
    </div>
</template>

<script setup>
import { computed } from 'vue';
import ResourceValues from './resource-values.vue';
import { getUserInfo } from '@/utils/auth';
import { quantity } from '@/utils/resource-quota.mjs';
import { resourceRows, resourceUnitFactor, resourceUnitLabel, mergedValue, mergeRow } from '@/utils/workload-resources.mjs';

const props = defineProps({ form: { type: Object, required: true }, limitsOnly: Boolean, sliderMax: Object });
const rows = computed(() => resourceRows(props.form).map(row => ({
    ...row,
    options: row.units.map(value => ({ value, label: resourceUnitLabel(value) })),
    slider: props.sliderMax && props.form.merged && !props.limitsOnly ? sliderOptions(row) : null,
})));

const decimal = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 20 });
function sliderOptions({ key }) {
    const factor = resourceUnitFactor(props.form[key + 'Dw']);
    const maximum = props.sliderMax[key] / factor;
    const max = key === 'cpu' ? Number(maximum.toPrecision(12)) : maximum;
    // 小配额使用小数步长，最小粒度为 1 毫核、1 字节或 1 bit/s。
    const minimumStep = (key === 'cpu' ? 0.001 : 1) / factor;
    const scale = Number('1e' + (Math.floor(Math.log10(max)) - 2));
    const step = Math.min(max, 1, Math.max(minimumStep, scale));
    const label = value => String(Number(value.toPrecision(5)));
    const marks = { 0: '0', [max]: label(max) };
    const divisions = max >= 100000 ? 2 : 4;
    for (let i = 1; i < divisions; i++) {
        const value = Number((Math.round(max * i / divisions / step) * step).toPrecision(12));
        if (value < max) marks[value] = label(value);
    }
    return { max, step, marks };
}
function sliderValue(row) {
    // 空值和超出默认刻度的已有配置只影响滑块位置，不能在回显时改写表单。
    const value = Number(mergedValue(props.form, row)) || 0;
    return Math.min(row.slider.max, Math.max(0, value));
}
function setSliderValue(row, value) {
    const { max, step, marks } = row.slider;
    // Arco 根据点击像素计算数值，靠近刻度时吸附到标注值，末端保留准确配额。
    const mark = Object.keys(marks).map(Number).find(tick => Math.abs(tick - value) <= max / 100);
    setValue(row, decimal.format(value >= max - step / 2 ? max : mark ?? value));
    checkLimit(row);
}
function changeMode(merged) {
    props.form.merged = merged;
    if (merged) rows.value.forEach(row => mergeRow(props.form, row));
}
function setValue(row, value) {
    if (props.limitsOnly) props.form[row.key] = value;
    else mergeRow(props.form, row, value);
}
function changeUnit(row) {
    if (props.form.merged && !props.limitsOnly) mergeRow(props.form, row);
    checkLimit(row);
}
function checkLimit(row) {
    const { key } = row;
    if (!['cpu', 'memory'].includes(key)) return;
    const limit = JSON.parse(getUserInfo()?.['w7.cc/quota-limit'] || '{}')?.limit?.[key];
    if (!limit) return;
    const form = props.form;
    const unit = form[key + 'Dw'];
    const factor = resourceUnitFactor(unit);
    if (Number(form[key]) * factor > quantity(limit)) {
        form[key] = String(quantity(limit) / factor);
        if (!props.limitsOnly && form.merged) mergeRow(form, row);
    }
}
</script>

<style scoped>
.resource-editor { width:100%; min-width:0; }
.resource-box { display:grid; gap:16px; padding:20px; background:var(--color-neutral-1); }
.resource-row, :slotted(.resource-row) { display:grid; grid-template-columns:120px minmax(0,1fr) 96px; align-items:center; gap:8px; }
.resource-row.with-slider { grid-template-columns:64px minmax(0,1fr) 104px 96px; }
.with-slider .arco-slider { box-sizing:border-box; padding:6px 20px 22px; margin:0; }
.with-slider :deep(.arco-slider-mark) { font-size:12px; line-height:18px; }
@media (max-width:600px) {
    .pod-editor .resource-row { grid-template-columns:minmax(0, 1fr) 96px; }
    .pod-editor .resource-row:not(.with-slider) > span { grid-column:1 / -1; }
    .pod-editor .resource-row.with-slider { grid-template-columns:1fr minmax(72px, 112px) 96px; }
    .with-slider .arco-slider { grid-area:2 / 1 / 3 / -1; }
}
</style>
