<template>
  <div class="field-list">
    <template v-for="field in quotaFields" :key="field.key">
      <div class="quota-row">
        <a-checkbox :disabled="disabled" v-model="quotas[field.key].checked">{{
          field.key === 'egress-bandwidth' && splitBandwidth ? '上行带宽' : field.label
        }}</a-checkbox>
        <a-input
          v-model="quotas[field.key].value"
          :input-attrs="{'aria-label': field.key === 'egress-bandwidth' && splitBandwidth ? '上行带宽' : field.label}"
          :disabled="disabled || !quotas[field.key].checked"
          :placeholder="field.key === 'pods' ? '正整数' : '数量'"
        />
        <a-select
          v-if="field.units"
          v-model="quotas[field.key].unit"
          :disabled="disabled || !quotas[field.key].checked"
        >
          <a-option v-for="unit in quotas[field.key].units" :key="unit" :value="unit">{{ unit }}</a-option>
        </a-select>
        <template v-else-if="field.key === 'egress-bandwidth'">
          <span>{{ quotas[field.key].unit }}bps</span>
          <a-checkbox :disabled="disabled" :model-value="splitBandwidth" @update:model-value="$emit('update:splitBandwidth', $event)">上下行</a-checkbox>
        </template>
        <span v-else>{{ field.unit }}</span>
      </div>
      <div v-if="field.key === 'egress-bandwidth' && splitBandwidth" class="quota-row">
        <a-checkbox :disabled="disabled" v-model="quotas['ingress-bandwidth'].checked">下行带宽</a-checkbox>
        <a-input
          v-model="quotas['ingress-bandwidth'].value"
          :input-attrs="{'aria-label': '下行带宽'}"
          :disabled="disabled || !quotas['ingress-bandwidth'].checked"
          placeholder="数量"
        />
        <span>{{ quotas['ingress-bandwidth'].unit }}bps</span>
      </div>
    </template>
    <span class="hint">仅勾选的资源参与配额限制，取消勾选{{ clearOnDisable ? '并保存后会清空对应数值' : '会保留数值' }}。取消区分上下行时，两个方向均使用上行配置。</span>
  </div>
</template>

<script setup>
import { quotaFields } from '@/utils/resource-quota.mjs';

defineProps({
  quotas: { type: Object, required: true },
  splitBandwidth: Boolean,
  disabled: Boolean,
  clearOnDisable: Boolean,
});
defineEmits(['update:splitBandwidth']);
</script>

<style scoped>
.hint {
  font-size: 12px;
  color: var(--color-text-3);
}
.field-list {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.quota-row {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr) 90px 96px;
  align-items: center;
  gap: 8px;
  width: 100%;
}
@media (max-width: 600px) {
  .quota-row {
    grid-template-columns: 100px minmax(0, 1fr) 76px;
  }
  .quota-row > :nth-child(4) {
    grid-column: 2 / -1;
  }
}
</style>
