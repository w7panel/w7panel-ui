<template>
  <a-modal visible :title="title" width="min(720px, 96vw)"
    :mask-closable="false" :closable="!edit.saving" :esc-to-close="!edit.saving"
    :cancel-button-props="{disabled: edit.saving}" :ok-loading="edit.saving"
    :ok-button-props="{disabled: !changed || edit.stale}" :on-before-ok="save" @cancel="$emit('cancel')">
    <a-alert v-if="warning" type="warning" class="mb-20">{{ warning }}</a-alert>
    <resource-quota-form :quotas="edit.form.quotas" v-model:split-bandwidth="edit.form.splitBandwidth"
      :clear-on-disable="edit.record.kind !== 'AppGroup'" :disabled="edit.saving || edit.stale" />
    <a-alert v-if="edit.error" type="error" class="mt-10">{{ edit.error }}</a-alert>
  </a-modal>
</template>

<script setup>
import { computed } from 'vue';
import ResourceQuotaForm from './resource-quota-form.vue';
import { groupQuotaChanges } from '@/utils/app-overview.mjs';

const props = defineProps({
  edit: { type: Object, required: true },
  save: { type: Function, required: true },
  title: { type: String, default: '编辑资源配额' },
  warning: String,
});
defineEmits(['cancel']);
const changed = computed(() => Object.keys(groupQuotaChanges(props.edit.form, props.edit.record.kind)).length > 0);
</script>
