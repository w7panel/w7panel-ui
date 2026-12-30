<template>
  <div class="field-list">
    <div v-for="field in quotaFields" :key="field.key" class="quota-row">
      <template v-if="field.key === 'egress-bandwidth'">
        <a-checkbox :disabled="disabled" :model-value="bandwidthEnabled" @change="toggleBandwidth">带宽</a-checkbox>
        <resource-values label="带宽" :append="field.unit" :labels="splitBandwidth ? ['上行','下行'] : undefined"
          placeholder="数量" split-placeholder="0" :values="splitBandwidth ? [up.value, down.value] : [up.value]"
          :disabled="[disabled || !bandwidthEnabled, disabled || !bandwidthEnabled]" @input="setBandwidth" />
        <a-checkbox :disabled="disabled" :model-value="splitBandwidth" @change="toggleSplit">上下行</a-checkbox>
      </template>
      <template v-else>
        <a-checkbox :disabled="disabled" v-model="quotas[field.key].checked">{{ field.label }}</a-checkbox>
        <a-input v-model="quotas[field.key].value" size="large" :append="field.unit" :input-attrs="{'aria-label': field.label}"
          :disabled="disabled || !quotas[field.key].checked" :placeholder="field.key === 'pods' ? '正整数' : '数量'" />
      </template>
    </div>
    <span class="hint">仅勾选的资源参与配额限制，取消勾选{{ clearOnDisable ? '并保存后会清空对应数值' : '会保留数值' }}。</span>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import ResourceValues from './resource-values.vue';
import { quotaFields } from '@/utils/resource-quota.mjs';

const props = defineProps({
  quotas: { type: Object, required: true },
  splitBandwidth: Boolean,
  disabled: Boolean,
  clearOnDisable: Boolean,
});
const emit = defineEmits(['update:splitBandwidth']);
const up = computed(() => props.quotas['egress-bandwidth']);
const down = computed(() => props.quotas['ingress-bandwidth']);
const bandwidthEnabled = computed(() => up.value.checked || down.value.checked);

function toggleBandwidth(checked) {
  up.value.checked = checked;
  down.value.checked = checked;
}
function setBandwidth(value, index) {
  // 从 YAML 读到的单向配置，只有在用户编辑带宽时才改为双向。
  toggleBandwidth(true);
  const direction = index ? down.value : up.value;
  direction.value = value;
}
function toggleSplit(split) {
  toggleBandwidth(split || bandwidthEnabled.value);
  emit('update:splitBandwidth', split);
}
</script>

<style scoped>
.hint { font-size: 12px; color: var(--color-text-3); }
.field-list { width: 100%; display: grid; gap: 16px; }
.quota-row {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr) 88px;
  align-items: center;
  gap: 8px;
}
.quota-row :deep(.arco-input-wrapper) { min-width: 0; }
.quota-row :deep(.arco-input-outer-disabled .arco-input-append) { color: var(--color-text-4); }
@media (max-width: 600px) {
  .quota-row { grid-template-columns: minmax(0, 1fr) 84px; }
  .quota-row > :nth-child(2) { grid-column: 1 / -1; }
  .quota-row > :nth-child(3) { grid-area: 1 / 2; }
}
</style>
