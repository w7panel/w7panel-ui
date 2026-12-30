<template>
    <div class="values">
        <div v-for="(value, i) in values" :key="i" class="resource-value">
            <span v-if="labels" class="field-label"><slot name="label" :index="i">{{ labels[i] }}</slot></span>
            <a-input :model-value="value" :disabled="disabled?.[i]" size="large" type="number" :append="append"
                :placeholder="minima?.[i] ? String(minima[i]) : labels ? splitPlaceholder : placeholder"
                :input-attrs="{ 'aria-label': labels ? label + ' ' + labels[i] : label, min: minima?.[i] || 0, step: 'any' }"
                @update:model-value="$emit('input', $event, i)" @change="$emit('change', i)" />
        </div>
    </div>
</template>

<script setup>
defineProps({
    values: Array, labels: Array, label: String, placeholder: String, splitPlaceholder: String,
    append: String, disabled: Array, minima: Array,
});
defineEmits(['input', 'change']);
</script>

<style scoped>
.values { display:flex; gap:8px; min-width:0; }
.resource-value { display:flex; flex:1; min-width:0; position:relative; }
.field-label {
    position:absolute;
    top:0;
    left:9px;
    transform:translateY(-50%);
    padding:0 4px;
    font-size:12px;
    line-height:16px;
    color:var(--color-text-2);
    z-index:2;
    background-color: var(--color-bg-2);
    border-radius:4px;
}
.resource-value:focus-within .field-label {
    color:rgb(var(--primary-6));
    background:linear-gradient(var(--color-neutral-1) 50%, var(--color-bg-2) 50%);
}
</style>
