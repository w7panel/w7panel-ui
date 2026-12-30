<template>
  <div class="field-list">
    <div v-for="field in quotaFields" :key="field.key" class="quota-row">
      <template v-if="field.key === 'egress-bandwidth'">
        <a-checkbox :disabled="disabled" :model-value="up.checked && (!splitBandwidth || down.checked)"
          :indeterminate="splitBandwidth && up.checked !== down.checked" @change="toggleBandwidth">带宽</a-checkbox>
        <resource-values v-if="splitBandwidth" label="带宽" :labels="['上行','下行']"
          :values="[up.value, down.value]" :disabled="[disabled || !up.checked, disabled || !down.checked]"
          @input="(value, i) => directions[i].value = value">
          <template #label="{ index }">
            <a-checkbox v-model="directions[index].checked" :disabled="disabled">
              {{ index ? '下行' : '上行' }}{{ up.unit === down.unit ? '' : ' ' + directions[index].unit + 'bps' }}
            </a-checkbox>
          </template>
        </resource-values>
        <resource-values v-else label="带宽" placeholder="数量" :values="[up.value]" :disabled="[disabled || !up.checked]"
          @input="up.value = $event" />
        <a-input size="large" readonly :disabled="disabled || !(up.checked || (splitBandwidth && down.checked))"
          :model-value="splitBandwidth && up.unit !== down.unit ? '见输入框' : up.unit + 'bps'" />
        <a-checkbox :disabled="disabled" :model-value="splitBandwidth" @change="toggleSplit">上下行</a-checkbox>
      </template>
      <template v-else>
        <a-checkbox :disabled="disabled" v-model="quotas[field.key].checked">{{ field.label }}</a-checkbox>
        <a-input v-model="quotas[field.key].value" size="large" :input-attrs="{'aria-label': field.label}"
          :disabled="disabled || !quotas[field.key].checked" :placeholder="field.key === 'pods' ? '正整数' : '数量'" />
        <a-select v-if="field.units" size="large" v-model="quotas[field.key].unit" :disabled="disabled || !quotas[field.key].checked">
          <a-option v-for="unit in quotas[field.key].units" :key="unit" :value="unit">{{ unit }}</a-option>
        </a-select>
        <a-input v-else size="large" readonly :disabled="disabled || !quotas[field.key].checked" :model-value="field.unit" />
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
const directions = computed(() => [up.value, down.value]);

function toggleBandwidth(checked) {
  up.value.checked = checked;
  down.value.checked = checked;
}
function toggleSplit(split) {
  if (split && !down.value.value) Object.assign(down.value, up.value);
  emit('update:splitBandwidth', split);
}
</script>

<style scoped>
.hint { font-size: 12px; color: var(--color-text-3); }
.field-list { width: 100%; display: grid; gap: 16px; }
.quota-row {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr) 96px 88px;
  align-items: center;
  gap: 8px;
}
.quota-row :deep(.field-label .arco-checkbox) { font-size: 12px; padding: 0; line-height: 16px; }
@media (max-width: 600px) {
  .quota-row { grid-template-columns: minmax(0, 1fr) 84px; }
  .quota-row > :first-child { grid-column: 1; }
  .quota-row > :nth-child(2) { grid-column: 1; }
  .quota-row > :nth-child(4) { grid-area: 1 / 2; }
}
</style>
