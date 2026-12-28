<template>
    <div class="config-value" :class="{ inline }">
        <span v-if="inline" class="secret-text">{{ displayValue }}</span>
        <a-textarea v-else-if="field.multiline" :model-value="displayValue"
            :textarea-attrs="{ readonly: true, 'aria-label': field.title }" :auto-size="{ minRows: 2, maxRows: 20 }" />
        <a-input-password v-else-if="field.readSecret" v-model:visibility="masked" readonly
            :model-value="displayValue" :input-attrs="{ 'aria-label': field.title }" />
        <a-input v-else readonly :model-value="displayValue" :input-attrs="{ 'aria-label': field.title }" />
        <span v-if="field.unit">{{ field.unit }}</span>
        <a-button v-if="field.readSecret && (inline || field.multiline)" type="text" size="small" :title="toggleLabel"
            :aria-label="toggleLabel + ' ' + field.title" @click="masked = !masked">
            <template #icon>
                <icon-eye v-if="masked" />
                <icon-eye-invisible v-else />
            </template>
        </a-button>
        <a-button v-if="!inline" type="text" size="small" :disabled="!canCopy" :title="canCopy ? '点击复制' : undefined"
            :aria-label="'复制' + field.title" @click="copyConfig">
            <template #icon><icon-copy /></template>
        </a-button>
    </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { Message } from '@arco-design/web-vue';
import { useClipboard } from '@vueuse/core';

const props = defineProps({ field: { type: Object, required: true }, inline: Boolean });
const { copy } = useClipboard({ legacy: true });
// Arco's visibility=true selects the masked password input.
const masked = ref(true);
watch(() => props.field, () => { masked.value = true; });
const toggleLabel = computed(() => masked.value ? '显示密码' : '隐藏密码');
const displayValue = computed(() => !masked.value && props.field.readSecret ? props.field.readSecret() : props.field.value);
const canCopy = computed(() => !props.inline && !!(props.field.readSecret || props.field.copyValue));

async function copyConfig() {
    if (!canCopy.value) return;
    try {
        await copy(props.field.readSecret?.() ?? props.field.copyValue);
        Message.success('已复制');
    } catch {
        Message.error('复制失败，请手动复制');
    }
}
</script>

<style scoped>
.config-value { display: flex; align-items: center; gap: 8px; }
.config-value > :first-child { flex: 1; min-width: 0; }
.config-value > button { flex: none; }
.config-value.inline { gap: 4px; }
.config-value .secret-text { flex: 0 1 auto; }
</style>
