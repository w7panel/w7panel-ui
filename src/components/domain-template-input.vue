<template>
    <div class="domain-template">
        <a-input
            v-model="fragment" :disabled="random" :error="!!error"
            :size="size" :spellcheck="false" placeholder="请输入域名片段"
            :max-length="limit" aria-label="域名片段"
        >
            <template #prepend>{{ https ? 'https://' : 'http://' }}{{ prefix }}</template>
            <template v-if="suffix" #append>{{ suffix }}</template>
        </a-input>
        <div v-if="error" class="c-red fs-12 mt-4" role="alert">
            {{ error }}
            <a-link v-if="random" @click="generate">重新生成</a-link>
        </div>
        <div v-else-if="random" class="c-99 fs-12 mt-4">管理员要求随机生成域名片段</div>
    </div>
</template>

<script setup>
import { computed, watch } from 'vue';
import shortuuid from 'short-uuid';
import { domainFragment, domainTemplateError, domainWhiteRule } from '@/utils/domain-template';

const props = defineProps({
    modelValue: { type: String, default: '' },
    pattern: { type: String, required: true },
    whiteList: { type: Array, default: () => [] },
    https: Boolean,
    size: { type: String, default: 'medium' },
});
const emit = defineEmits(['update:modelValue']);
const prefix = computed(() => props.pattern.split('*')[0]);
const suffix = computed(() => props.pattern.split('*')[1] || '');
const limit = computed(() => Math.min(254 - props.pattern.length,
    63 - prefix.value.split('.').pop().length - suffix.value.split('.')[0].length));
const fragment = computed({
    get: () => domainFragment(props.pattern, props.modelValue),
    set: value => emit('update:modelValue', value ? prefix.value + value + suffix.value : ''),
});
const random = computed(() => !!domainWhiteRule(props.pattern, props.whiteList)?.prefixRandom);
const error = computed(() => props.modelValue ? domainTemplateError(props.pattern, props.modelValue, props.whiteList) : '');

function generate() {
    fragment.value = shortuuid.generate().toLowerCase().slice(0, limit.value);
}
watch([random, () => props.pattern, () => props.modelValue], () => {
    if (random.value && !props.modelValue) generate();
}, { immediate: true });
</script>

<style scoped>
.domain-template { min-width: 0; flex: 1; }
.domain-template :deep(.arco-input-prepend),
.domain-template :deep(.arco-input-append) {
    max-width: 40%;
    white-space: normal;
    overflow-wrap: anywhere;
}
</style>
