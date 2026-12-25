<template>
    <div class="resource-editor">
        <a-checkbox v-if="!limitsOnly" :model-value="form.merged" @change="changeMode">合并配置</a-checkbox>
        <div class="resource-box">
            <div v-for="row in rows" :key="row.key" class="resource-row">
                <span>{{ row.label }}</span>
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
import { resourceRows, resourceUnitLabel, mergedValue, mergeRow } from '@/utils/workload-resources.mjs';

const props = defineProps({ form: { type: Object, required: true }, limitsOnly: Boolean });
const rows = computed(() => resourceRows(props.form).map(row => ({
    ...row,
    options: row.units.map(value => ({ value, label: resourceUnitLabel(value) })),
})));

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
    const factor = quantity('1' + (unit === '核' || unit === 'B' ? '' : unit));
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
</style>
