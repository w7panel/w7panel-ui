<template>
    <label class="pod-instance-select">容器实例
        <!-- Cancel label activation after the select handles the click. -->
        <a-select :model-value="modelValue" placeholder="请选择容器实例" @update:model-value="$emit('update:modelValue', $event)" @click.prevent>
            <a-option v-for="pod in pods" :key="pod.metadata.uid || pod.metadata.name" :value="pod.metadata.name">
                {{ showPhase ? `${pod.metadata.name} · ${pod.status?.phase}` : pod.metadata.name }}
            </a-option>
        </a-select>
    </label>
</template>

<script setup>
defineProps({ modelValue: String, pods: Array, showPhase: Boolean });
defineEmits(['update:modelValue']);
</script>

<style scoped>
.pod-instance-select { display: flex; align-items: center; gap: 8px; min-width: 0; }
.pod-instance-select :deep(.arco-select) { width: 300px; min-width: 0; }
</style>
