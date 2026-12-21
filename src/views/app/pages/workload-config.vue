<template>
    <a-modal visible :title="resources ? '资源配置' : '应用配置'" width="min(620px, 96vw)" :mask-closable="false"
        :closable="!saving" :esc-to-close="!saving" :cancel-button-props="{disabled: saving}"
        :ok-loading="saving" :ok-button-props="{disabled: !changed || stale || invalid}"
        :on-before-ok="save" @cancel="$emit('close')">
        <a-spin v-if="loading" tip="读取 Install 配置中…" />
        <a-empty v-else-if="config && !config.fields.length" :description="resources ? '此模块没有可编辑的资源参数' : '此模块没有可编辑的启动参数'" />
        <template v-else-if="config && resources">
            <a-alert>单副本限制将保存到 Install「{{ config.namespace }}/{{ config.name }}」{{ config.module ? ' 的 ' + config.module + ' 模块' : '' }}，由控制器更新工作负载。</a-alert>
            <div class="limits heading"><span>资源</span><span>单副本限制</span><span>应用组配额</span></div>
            <div v-for="field in config.fields" :key="field.key" class="limits limit-row">
                <span>{{ field.name }}</span>
                <div>
                    <a-input v-model="field.value" :aria-label="field.name" :disabled="saving || stale"
                        :error="!!errors[field.key]" :placeholder="field.key === 'nvidia.com/gpu' ? '未申请' : '不限制'">
                        <template #append>
                            <a-select v-if="field.key === 'memory'" aria-label="内存单位" class="unit" :bordered="false"
                                :model-value="field.unit" :disabled="saving || stale" @change="changeUnit(field, $event)">
                                <a-option value="MB">MB</a-option>
                                <a-option value="GB">GB</a-option>
                            </a-select>
                            <template v-else>{{ field.unit }}</template>
                        </template>
                    </a-input>
                </div>
                <span v-if="field.down && field.down.total !== field.total">
                    上行 {{ quotaText(field) }}<br />下行 {{ quotaText(field.down) }}
                </span>
                <span v-else>{{ quotaText(field) }}</span>
                <small class="error" aria-live="polite">{{ errors[field.key] }}</small>
            </div>
        </template>
        <a-form v-else-if="config" :model="config" class="startup-form" label-align="left"
            :label-col-props="{span: 8}" :wrapper-col-props="{span: 16}" :disabled="saving || stale">
            <a-form-item v-for="(field,index) in config.fields" :key="field.name" :field="'fields[' + index + '].value'"
                :required="field.required" :validate-trigger="[]" :extra="field.description"
                :validate-status="errors[field.name] ? 'error' : undefined" :help="errors[field.name]">
                <template #label>
                    <span class="param-label">{{ field.label }}<small v-if="field.label !== field.name">{{ field.name }}</small></span>
                </template>
                <div class="param-control">
                    <a-input-password v-if="field.password" v-model="field.value" :aria-label="field.label"
                        placeholder="请输入" autocomplete="new-password" />
                    <a-textarea v-else-if="field.type === 'textarea'" v-model="field.value" :aria-label="field.label"
                        placeholder="请输入" :spellcheck="false" :auto-size="{minRows:2, maxRows:20}" />
                    <a-select v-else-if="field.type === 'multiselect'" multiple :aria-label="field.label"
                        :model-value="field.value ? field.value.split(',') : []" :allow-clear="!field.required"
                        :options="field.options" placeholder="请选择" @update:model-value="values => field.value = values.join(',')" />
                    <a-select v-else-if="field.type === 'select'" :aria-label="field.label" :model-value="field.value"
                        :options="field.options" :allow-clear="!field.required" placeholder="请选择"
                        @update:model-value="value => field.value = value ?? ''" />
                    <a-input v-else v-model="field.value" :aria-label="field.label" :spellcheck="false" placeholder="请输入" />
                    <span v-if="field.unit" class="param-unit">{{ field.unit }}</span>
                </div>
            </a-form-item>
        </a-form>
        <a-alert v-if="failure" type="error" class="mt-10">{{ failure }}</a-alert>
    </a-modal>
</template>

<script>
import { formatResource, loadInstallConfig, saveInstallConfig, previewResource } from '@/utils/app-overview.mjs';
import { k8sproxy, panelApi } from '@/utils/api';

export default {
    props: ['row', 'chart', 'group', 'resources', 'apps', 'checkQuotas'],
    emits: ['close', 'saved'],
    data() {
        return { config: null, loading: true, saving: false, stale: false, failure: '' };
    },
    computed: {
        changed() {
            return this.config?.fields.some(f => f.initial !== f.value);
        },
        errors() {
            if (!this.config) return {};
            if (!this.resources) {
                return Object.fromEntries(this.config.fields
                    .filter(field => field.required && field.value !== field.initial && !field.value.trim())
                    .map(field => [field.name, '内容不能为空']));
            }
            return Object.fromEntries(this.config.fields.map(field => [field.key, previewResource(field, this.row).error]));
        },
        invalid() { return Object.values(this.errors).some(Boolean); },
    },
    async created() {
        try {
            this.config = await loadInstallConfig(k8sproxy, this.group, this.row, this.chart, this.resources ? this.apps : null, panelApi);
        } catch (err) {
            this.failure = err.response?.status === 404 ? '找不到此应用的 Install 安装记录'
                : err.response?.status === 403 ? '没有读取 Install 的权限'
                : err.response?.data?.message || err.message || '读取 Install 失败';
        } finally {
            this.loading = false;
        }
    },
    methods: {
        quotaText(field) { return field.total == null ? '未配置' : formatResource(field.key, field.total); },
        changeUnit(field, unit) {
            const factor = unit === 'GB' ? 1024 ** 3 : 1024 ** 2;
            if (field.value && Number.isFinite(Number(field.value))) {
                field.value = String(Number(field.value) * field.factor / factor);
            }
            field.factor = factor;
            field.unit = unit;
            field.initial = field.original ? String(field.original / factor) : '';
        },
        async save() {
            if (this.saving || this.stale || !this.changed || this.invalid) return false;
            this.saving = true;
            this.failure = '';
            try {
                if (this.resources) await this.checkQuotas(this.config);
                await saveInstallConfig(k8sproxy, this.config);
                this.$message.success(this.resources ? '资源配置已保存到 Install，等待控制器更新' : '启动参数已保存到 Install');
                this.$emit('saved');
                return true;
            } catch (err) {
                const status = err.response?.status;
                this.stale = [404, 409, 422].includes(status);
                this.failure = this.stale ? 'Install 已变化或参数校验失败，请刷新后重新编辑'
                    : status === 403 ? '没有操作 Install 的权限'
                    : err.response?.data?.message || err.message || '保存失败，请刷新重试';
                return false;
            } finally {
                this.saving = false;
            }
        },
    },
};
</script>
<style scoped>
.startup-form{overflow-wrap:anywhere}
.startup-form :deep(.arco-form-item:last-child){margin-bottom:0}
.param-label{display:inline-block;max-width:100%;vertical-align:top;line-height:1.5;white-space:normal}
.param-label small{display:block;font-size:12px;color:var(--color-text-3)}
.param-control{display:flex;align-items:center;gap:8px;width:100%;min-width:0}
.param-control > :first-child{flex:1;min-width:0}
.param-unit{flex-shrink:0;color:var(--color-text-2)}
@media (max-width:520px){
    .startup-form :deep(.arco-form-item-label-col),.startup-form :deep(.arco-form-item-wrapper-col){flex:0 0 100%;max-width:100%}
    .startup-form :deep(.arco-form-item-label-col){margin-bottom:6px}
}
.limits{display:grid;grid-template-columns:1fr minmax(144px,2.4fr) 1.3fr;align-items:center;gap:10px;padding:9px 8px;font-size:13px;overflow-wrap:anywhere}
.limits .unit{width:70px;margin:0 -10px}
.limit-row{row-gap:2px;padding-block:6px 0}
.limit-row .error{grid-column:2 / -1;min-height:16px;font-size:12px;line-height:16px;color:rgb(var(--danger-6))}
.heading{margin-top:16px;background:var(--color-fill-2);font-weight:500}
</style>
