<template>
    <div class="bg-white workload-form">
        <a-form ref="form" :model="model" validate-trigger="blur" label-align="left" auto-label-width>
            <div class="title">基本信息</div>
            <a-form-item :label="subject + '名称'" field="title" :rules="[{ required: true, message: '请输入' + subject + '名称' }]">
                <a-input v-model="model.title" size="large" :spellcheck="false" class="field"
                    :disabled="isTemplate" :placeholder="model.namePlaceholder || '请输入' + subject + '名称'"
                    @input="$emit('titleInput')" />
            </a-form-item>
            <a-form-item :label="subject + '标识'" :field="nameField" :rules="nameRules">
                <div class="df df-c">
                    <a-input v-if="fixedName" :model-value="model.name" disabled size="large" class="field" />
                    <template v-else>
                        <a-input v-model="model[nameField]" :placeholder="subject + '标识'" size="large"
                            :spellcheck="false" class="field" @input="$emit('nameInput')">
                            <template v-if="model.nameAfter" #append>{{ model.nameAfter }}</template>
                        </a-input>
                        <div class="fs-12 c-99">最多 {{ identifierLimit(model.kind) }} 个字符，以小写字母开头，可包含小写字母、数字和短横线，不能以短横线结尾。</div>
                    </template>
                </div>
            </a-form-item>
            <a-form-item :label="batch ? '执行方式' : '应用类型'" field="kind" :rules="[{ required: true, message: '请选择类型' }]">
                <div class="df df-c">
                    <a-radio-group v-model="model.kind" :disabled="!!id || isTemplate" @change="form.clearValidate(nameField)">
                        <a-radio v-for="option in workloadKinds[apiGroup]" :key="option.value" :value="option.value">
                            <template #radio="{ checked, disabled }">
                                <div class="kind" :class="{ checked, disabled }">{{ option.label }}</div>
                            </template>
                        </a-radio>
                    </a-radio-group>
                    <cron-job v-if="model.kind === 'cronjobs'" class="mt-10" :value="model.schedule" @change="model.schedule = $event" />
                </div>
            </a-form-item>

            <div class="title">全局设置</div>
            <div v-for="section in sections" :key="section.key" v-show="section.common || expanded"
                :class="{ 'mt-20': !section.common }">
                <app-form-volumes v-if="section.keys.includes('volumes')" ref="volumeEditors"
                    :id="id" :data="data" :resource-namespace="namespace" :kind="model.kind" :is-template="isTemplate"
                    @rename-volume="containers.renameVolume($event)" @submit="volumes = $event" />
                <a-form-item v-if="section.keys.includes('resources')" label="资源限制">
                    <workload-resources :form="settings.resources" :limit-min="limitMin">
                        <slot name="resources" />
                    </workload-resources>
                </a-form-item>
                <a-form-item v-if="section.keys.includes('nodes')" label="调度节点">
                    <node-select v-if="section.common || expanded" :ns="settings.affinity" @select="settings.affinity = $event" />
                </a-form-item>
                <a-form-item v-if="section.keys.includes('tolerations')" label="容忍度">
                    <a-checkbox v-model="settings.tolerateCordon">容忍节点封锁</a-checkbox>
                </a-form-item>
                <div v-if="section.common && sections[1].keys.length" class="df jc-c mb-20">
                    <a-button type="text" :aria-expanded="expanded" @click="expanded = !expanded">
                        <span>高级设置</span>
                        <icon-up v-if="expanded" class="fs-16 ml-4" />
                        <icon-down v-else class="fs-16 ml-4" />
                    </a-button>
                </div>
            </div>

            <div class="title">容器设置</div>
            <app-form-container ref="containers" :layout="batch ? 'cronjob' : undefined"
                :common-settings="commonContainer" :resource-namespace="namespace" :data="data" :mirror="mirror" :is-template="isTemplate"
                :volumes="volumes.volumes" :volume-claim-templates="volumes.volumeClaimTemplates"
                @add-volumes="volumeEditors[0].addItemFromOut($event)"
                @get-mirror="$emit('refreshMirrors')" @edit-mirror="image = { show: true, name: $event }"
                @del-mirror="deleteMirror" />
        </a-form>
        <imageform-drawer :show="image.show" :id="image.name" @submit="$emit('refreshMirrors')" @close="image.show = false" />
    </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { Message } from '@arco-design/web-vue';
import { k8sproxy } from '@/utils/api';
import { containerResources, podMinimumError, podResourceMinima, resourceError } from '@/utils/workload-resources.mjs';
import { identifierLimit, validIdentifier, workloadKinds } from '@/utils/workload-form.mjs';
import AppFormContainer from './app-form-container.vue';
import AppFormVolumes from './app-form-volumes.vue';
import WorkloadResources from './workload-resources.vue';
import CronJob from './cron-job.vue';
import NodeSelect from './node/node-select.vue';
import ImageformDrawer from '@/views/config/sercet/imageform-drawer.vue';

const props = defineProps({
    apiGroup: { type: String, required: true },
    model: { type: Object, required: true },
    settings: { type: Object, required: true },
    data: Object,
    id: String,
    fixedName: Boolean,
    isTemplate: Boolean,
    mirror: Array,
    namespace: String,
    commonGlobal: { type: Array, default: () => ['volumes'] },
    commonContainer: Array,
});
const emit = defineEmits(['titleInput', 'nameInput', 'refreshMirrors']);
const form = ref();
const containers = ref();
const image = ref({ show: false, name: '' });
const volumeEditors = ref([]);
const volumes = ref({ volumes: [], volumeClaimTemplates: [] });
const batch = computed(() => props.apiGroup === 'batch');
// 容器与全局配置在同一表单编辑，最小值应随尚未提交的容器配置更新。
const limitMin = computed(() => batch.value ? undefined : podResourceMinima({
    containers: (containers.value?.fl || []).map(entry => ({ resources: containerResources(entry) })),
}));
const subject = computed(() => batch.value ? '任务' : '应用');
const nameField = computed(() => batch.value || props.fixedName ? 'name' : 'nameBefore');
const nameRules = computed(() => props.fixedName ? [] : [
    { required: true, message: '请输入' + subject.value + '标识' },
    {
        validator(value, callback) {
            const name = batch.value ? value : (value + (props.model.nameAfter || '')).toLowerCase();
            callback(validIdentifier(name, props.model.kind) ? undefined : subject.value + '标识格式或长度不正确');
        },
    },
]);

const expanded = ref(false);
const globalKeys = ['volumes', 'resources', 'nodes', 'tolerations'];
const sections = computed(() => [true, false].map(common => ({
    key: common ? 'common' : 'advanced',
    common,
    keys: globalKeys.filter(key => props.commonGlobal.includes(key) === common),
})));
watch(() => props.data, () => { expanded.value = false; });

async function deleteMirror(name) {
    const result = await k8sproxy.delete('/api/v1/namespaces/' + props.namespace + '/secrets/' + name, { loading: true });
    if (result?.data) {
        Message.success('删除成功');
        emit('refreshMirrors');
    }
}

async function validate() {
    const errors = await form.value.validate();
    if (errors) {
        form.value.scrollToField(Object.keys(errors)[0]);
        return false;
    }
    const list = containers.value.fl;
    const missing = list.find(entry => !entry.image?.trim());
    if (missing && !props.isTemplate) {
        containers.value.activeIndex = missing.keyid;
        containers.value.showExtra = true;
        Message.error('请填写容器 ' + missing.name + ' 的应用镜像');
        return false;
    }
    for (const entry of [props.settings.resources, ...list]) {
        const error = resourceError(entry);
        if (!error) continue;
        if (entry.pod) expanded.value = true;
        else {
            containers.value.activeIndex = entry.keyid;
            containers.value.showExtra = true;
        }
        Message.error((entry.pod ? '全局设置' : '容器 ' + entry.name) + '：' + error);
        return false;
    }
    if (limitMin.value) {
        const error = podMinimumError(containerResources(props.settings.resources), limitMin.value);
        if (error) {
            expanded.value = true;
            Message.error('全局设置：' + error);
            return false;
        }
    }
    return true;
}

function formToData() {
    return { ...containers.value.formToData(), ...volumes.value };
}
defineExpose({ validate, formToData });
</script>

<style scoped>
.workload-form { min-height:600px; }
.workload-form :deep(.arco-form-item-label-col.arco-form-item-label-col-flex) { min-width:100px; }
.field { width:500px; max-width:100%; }
.kind { padding:8px 20px; border:1px solid var(--color-border-2); border-radius:4px; }
.kind.checked { color:rgb(var(--primary-6)); border-color:rgb(var(--primary-6)); background:var(--color-primary-light-1); }
.kind.disabled { opacity:0.8; color:var(--color-text-3); }
.kind.checked.disabled { border-color:var(--color-primary-light-3); }
.title { font-size:16px; padding:10px; border-bottom:1px solid var(--color-neutral-3); margin-bottom:20px; }
</style>
