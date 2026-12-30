<template>
    <div class="resource-editor" :class="{ 'pod-editor': sliderMax }">
        <a-checkbox v-if="!limitsOnly" :model-value="form.merged" @change="changeMode">合并配置</a-checkbox>
        <slot name="options" />
        <div class="resource-box" :class="{ 'with-summary': $slots.summary }">
            <slot name="before" />
            <div v-for="row in rows" :key="row.key" class="resource-row" :class="{ 'with-slider': row.slider || row.track }">
                <span>{{ row.label }}</span>
                <div v-if="row.slider || row.track" class="slider-rail" :class="{ 'quota-rail': row.track }">
                    <a-slider v-if="row.slider" v-bind="row.slider" :style="row.track"
                        :model-value="sliderValue(row)" :aria-label="row.label"
                        @update:model-value="setSliderValue(row, $event)" />
                </div>
                <resource-values v-if="row.split"
                    :label="row.label" :labels="row.labels" :values="row.pair.map(key => form[key])" :minima="row.minima"
                    @input="(value, i) => form[row.pair[i]] = value" @change="checkLimit(row, $event)" />
                <resource-values v-else :label="row.label" :placeholder="row.placeholder || row.label"
                    :values="[limitsOnly ? form[row.key] : mergedValue(form, row)]" :minima="[row.min]"
                    @input="setValue(row, $event)" @change="checkLimit(row)" />
                <a-select v-model="form[row.key + 'Dw']" :options="row.options" size="large" @change="changeUnit(row)" />
                <slot name="summary" :row="row" />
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

const props = defineProps({
    form: { type: Object, required: true }, limitsOnly: Boolean, sliderMax: Object, limitMin: Object, remaining: Object,
});
const rows = computed(() => resourceRows(props.form).map(row => {
    const split = !props.limitsOnly && !props.form.merged && row.pair.length === 2;
    const minima = row.pair.map(field => minimum(row.key, field));
    const min = Math.max(...minima);
    const showSlider = props.sliderMax && props.form.merged && !props.limitsOnly;
    return {
        ...row, split, min, minima,
        options: row.units.map(value => ({ value, label: resourceUnitLabel(value) })),
        ...(showSlider ? sliderOptions(row.key, min) : {}),
    };
}));

const decimal = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 20 });
function inCurrentUnit(key, amount) {
    const value = amount / resourceUnitFactor(props.form[key + 'Dw']);
    return key === 'cpu' ? Number(value.toPrecision(12)) : value;
}
function minimum(key, field) {
    const amount = props.limitMin?.[field];
    return Number.isFinite(amount) && amount > 0 ? inCurrentUnit(key, amount) : 0;
}
function sliderOptions(key, min) {
    const factor = resourceUnitFactor(props.form[key + 'Dw']);
    const total = inCurrentUnit(key, props.sliderMax[key]);
    const remaining = key === 'up'
        ? Math.min(props.remaining?.up ?? Infinity, props.remaining?.down ?? Infinity)
        : props.remaining?.[key] ?? Infinity;
    const max = Math.min(total, inCurrentUnit(key, remaining));
    const span = max - min;
    const label = value => String(Number(value.toPrecision(5)));
    // 整条轨道代表总配额。只有容器下限到剩余额度之间放置可交互的滑条。
    const track = remaining === Infinity ? null : {
        marginLeft: min / total * 100 + '%', width: span / total * 100 + '%',
    };
    if (!(span > 0)) return { track };
    // 小配额使用小数步长，最小粒度为 1 毫核、1 字节或 1 bit/s。
    const minimumStep = (key === 'cpu' ? 0.001 : 1) / factor;
    const scale = Number('1e' + (Math.floor(Math.log10(span)) - 2));
    const step = Math.min(span, 1, Math.max(minimumStep, scale));
    const marks = { [min]: label(min), [max]: label(max) };
    const divisions = max >= 100000 ? 2 : 4;
    for (let i = 1; i < divisions; i++) {
        const value = Number((min + Math.round(span * i / divisions / step) * step).toPrecision(12));
        if (value > min && value < max) marks[value] = label(value);
    }
    return { track, slider: { min, max, step, marks } };
}
function sliderValue(row) {
    // 空值和超出默认刻度的已有配置只影响滑块位置，不能在回显时改写表单。
    const value = Number(mergedValue(props.form, row)) || 0;
    return Math.min(row.slider.max, Math.max(row.min, value));
}
function setSliderValue(row, value) {
    const { min, max, step, marks } = row.slider;
    // Arco 根据点击像素计算数值，靠近刻度时吸附到标注值，末端保留准确配额。
    const mark = Object.keys(marks).map(Number).find(tick => Math.abs(tick - value) <= (max - min) / 100);
    setValue(row, decimal.format(value >= max - step / 2 ? max : Math.max(min, mark ?? value)));
    checkLimit(row);
}
function changeMode(merged) {
    props.form.merged = merged;
    if (merged) rows.value.forEach(row => {
        mergeRow(props.form, row);
        if (row.min) checkLimit(row);
    });
}
function setValue(row, value) {
    if (props.limitsOnly) props.form[row.key] = value;
    else mergeRow(props.form, row, value);
}
function changeUnit(row) {
    if (props.form.merged && !props.limitsOnly) mergeRow(props.form, row);
    if (row.split) row.pair.forEach((_, i) => checkLimit(row, i));
    else checkLimit(row);
}
function checkLimit(row, index) {
    const { key } = row;
    const form = props.form;
    const field = row.split ? row.pair[index] : key;
    if (!['cpu', 'memory'].includes(key) || form[field] === '') return;
    const limit = JSON.parse(getUserInfo()?.['w7.cc/quota-limit'] || '{}')?.limit?.[key];
    // 单位选择事件可能先于下一次渲染，用表单当前单位重新换算。
    const min = row.split ? minimum(key, field) : Math.max(...row.pair.map(item => minimum(key, item)));
    const max = limit ? inCurrentUnit(key, quantity(limit)) : Infinity;
    // 容器合计超过用户配额时不能自动突破配额，保存时会提示上限不足。
    let value = Number(form[field]);
    if (min && value < min) value = min;
    if (value > max) value = max;
    if (!Number.isFinite(value) || value === Number(form[field])) return;
    form[field] = decimal.format(value);
    if (!props.limitsOnly && form.merged) mergeRow(form, row);
}
</script>

<style scoped>
.resource-editor { width:100%; min-width:0; }
.resource-box { display:grid; gap:16px; padding:20px; background:var(--color-neutral-1); }
.resource-row, :slotted(.resource-row) { display:grid; grid-template-columns:120px minmax(0,1fr) 96px; align-items:center; gap:8px; }
.resource-row.with-slider { grid-template-columns:64px minmax(0,1fr) 104px 96px; }
.slider-rail { position:relative; display:flex; align-items:center; height:16px; margin:0 10px; min-width:0; }
.slider-rail .arco-slider { padding:0; margin:0; }
.slider-rail :deep(.arco-slider-marks) { display:none; }
.with-summary { margin-top:14px; gap:20px; --resource-slider-columns:64px minmax(0,1fr) 100px 96px 204px; }
.with-summary .resource-row { grid-template-columns:64px minmax(0, 1fr) 96px 204px; }
.with-summary .resource-row.with-slider { grid-template-columns:var(--resource-slider-columns); }
.quota-rail::before { content:""; position:absolute; inset:6px 0; background:var(--color-neutral-4); border-radius:2px; }
.quota-rail :deep(.arco-slider-track::before) { height:4px; background:rgb(var(--primary-2)); }
.quota-rail :deep(.arco-slider-bar) { height:4px; }
@media (max-width:820px) {
    .with-summary .resource-row { grid-template-columns:60px minmax(0,1fr) 96px; }
    .with-summary { --resource-slider-columns:60px minmax(0,1fr) 96px 96px; }
}
@media (max-width:640px) {
    .pod-editor .resource-box { padding:14px; --resource-slider-columns:1fr minmax(72px, 112px) 96px; }
    .pod-editor .resource-row { grid-template-columns:minmax(0, 1fr) 96px; }
    .pod-editor .resource-row:not(.with-slider) > span { grid-column:1 / -1; }
    .pod-editor .resource-row.with-slider { grid-template-columns:var(--resource-slider-columns); }
    .slider-rail { grid-area:2 / 1 / 3 / -1; }
}
</style>
