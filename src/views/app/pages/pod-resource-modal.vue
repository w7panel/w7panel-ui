<template>
    <a-modal visible :title="app.metadata.name + ' · Pod 资源限制'" width="min(680px, 96vw)"
        :mask-closable="false" :closable="!saving" :esc-to-close="!saving"
        :cancel-button-props="{disabled: saving}" :ok-loading="saving"
        :on-before-ok="save" @cancel="$emit('close')">
        <a-spin :loading="saving" style="width:100%">
            <workload-resources :form="form" :slider-max="sliderMax" :limit-min="limitMin" />
        </a-spin>
        <a-alert v-if="error" type="error" class="mt-10">{{ error }}</a-alert>
    </a-modal>
</template>

<script setup>
import { computed, onBeforeUnmount, ref } from 'vue';
import { Message } from '@arco-design/web-vue';
import WorkloadResources from '@/components/workload-resources.vue';
import { k8sproxy } from '@/utils/api';
import { podResourceMinima, resourceForm } from '@/utils/workload-resources.mjs';
import { podSliderMaxima, savePodResources } from '@/utils/app-overview.mjs';

const props = defineProps({
    app: { type: Object, required: true },
    group: { type: Object, required: true },
    apps: Array,
});
const emit = defineEmits(['close', 'saved']);
const template = props.app.spec.template;
const form = ref(resourceForm(template.spec.resources, template.metadata?.annotations || {}));
const sliderMax = computed(() => podSliderMaxima(props.group));
const limitMin = computed(() => podResourceMinima(template.spec));
const saving = ref(false);
const error = ref('');
const controller = new AbortController();
onBeforeUnmount(() => controller.abort());

async function save() {
    if (saving.value) return false;
    saving.value = true;
    error.value = '';
    try {
        const changed = await savePodResources(k8sproxy, props.group, props.app, form.value, props.apps, controller.signal);
        if (controller.signal.aborted) return false;
        emit('close');
        if (changed) {
            Message.success('Pod 资源限制已更新');
            emit('saved');
        }
        return true;
    } catch (err) {
        error.value = [404,409].includes(err.response?.status) ? '工作负载已变化，请刷新后重试'
            : err.response?.data?.message || err.message || '资源限制保存失败';
        return false;
    } finally {
        saving.value = false;
    }
}
</script>
