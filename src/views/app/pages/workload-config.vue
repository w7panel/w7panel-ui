<template>
    <store-install-drawer show title="应用配置" width="min(768px, 100vw)" :params="params" :saving="saving" :disabled="stale"
        :validation="validation" @capture-change="draft = $event" @configured="save" @close="cancel">
        <template #placeholder>
            <a-spin v-if="loading" tip="读取 Install 配置中…" />
            <a-empty v-else :description="failure || '当前应用组没有对应的 Install 模块'" />
        </template>
        <template #footer="{ submit }">
            <a-alert v-if="failure && items.length" type="error" class="failure">{{ failure }}</a-alert>
            <div class="footer">
                <a-button :disabled="saving" @click="cancel">取消</a-button>
                <a-button v-if="items.length" type="primary" :loading="saving" :disabled="!validation.size || stale || hasErrors" @click="submit">保存并应用</a-button>
            </div>
        </template>
    </store-install-drawer>
</template>

<script>
import StoreInstallDrawer from '@/components/store-install-drawer.vue';
import { readInstall, matchInstallConfigs, saveInstallConfig, installChanges, bindInstalledModules, capturedConfigs } from '@/utils/app-overview.mjs';
import { k8sproxy } from '@/utils/api';

export default {
    components: { StoreInstallDrawer },
    props: ['chart', 'group', 'apps', 'checkQuotas'],
    emits: ['close', 'saved'],
    data() {
        return { items: [], params: {}, draft: { installOptions: [] }, loading: true, saving: false, stale: false, failure: '' };
    },
    computed: {
        validation() {
            const result = new Map();
            for (const { config, name, error } of installChanges(capturedConfigs(this.items, this.draft.installOptions, this.draft))) {
                if (!result.has(config.identifie)) result.set(config.identifie, new Map());
                if (error) result.get(config.identifie).set(name, error);
            }
            return result;
        },
        hasErrors() { return [...this.validation.values()].some(errors => errors.size); },
    },
    async created() {
        try {
            const snapshot = await readInstall(k8sproxy, this.group);
            if (!snapshot.repoUrl) throw new Error('缺少制品地址，无法读取安装配置');
            this.params = {
                mode: 'capture', unlockVisibleParams: true, repoUrl: snapshot.repoUrl,
                namespace: snapshot.record.namespace, releaseName: snapshot.spec.releaseName,
                bindInstall: modules => {
                    this.items = matchInstallConfigs({ ...snapshot, modules }, this.group, this.apps, this.chart);
                    if (!this.items.length) throw new Error('当前应用组没有对应的 Install 模块');
                    return bindInstalledModules(this.items);
                },
            };
        } catch (err) {
            this.failure = err.response?.status === 404 ? '找不到此应用的 Install 安装记录'
                : err.response?.status === 403 ? '没有读取 Install 的权限'
                : err.response?.data?.message || err.message || '读取 Install 失败';
        } finally {
            this.loading = false;
        }
    },
    methods: {
        cancel() {
            if (this.saving) return;
            if (!this.validation.size) return this.$emit('close');
            this.$modal.confirm({
                title: '放弃修改？', content: '关闭后将丢失本次尚未保存的配置。',
                okText: '放弃修改', cancelText: '继续编辑', onOk: () => this.$emit('close'),
            });
        },
        async save({ spec }) {
            if (this.saving || this.stale || !this.validation.size || this.hasErrors) return;
            this.saving = true;
            this.failure = '';
            try {
                const changes = installChanges(capturedConfigs(this.items, spec.installOptions, spec));
                if (!changes.length) return;
                const configs = [...new Set(changes.map(change => change.config))];
                const resources = configs.filter(config => config.resourceRow);
                if (resources.length) await this.checkQuotas(resources);
                await saveInstallConfig(k8sproxy, configs);
                this.$message.success('已提交 ' + this.validation.size + ' 个应用的配置，等待控制器更新');
                this.$emit('saved', resources.map(config => config.resourceRow));
            } catch (err) {
                const status = err.response?.status;
                this.stale = [404, 409, 422].includes(status);
                this.failure = this.stale ? 'Install 已变化或参数校验失败，请刷新后重新编辑'
                    : status === 403 ? '没有操作 Install 的权限'
                    : err.response?.data?.message || err.message || '保存失败，请刷新重试';
            } finally {
                this.saving = false;
            }
        },
    },
};
</script>
<style scoped>
.failure{margin-bottom:12px;text-align:left;overflow-wrap:anywhere}
.footer{display:flex;justify-content:flex-end;align-items:center;gap:12px}
@media (max-width:520px){.footer{gap:6px;flex-wrap:wrap}}
</style>
