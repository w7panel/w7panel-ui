<template>
    <section>
        <a-tabs v-model:active-key="activeTab" lazy-load>
            <a-tab-pane key="runtime" title="运行状态" destroy-on-hide>
                <runtime-status :data="data" embedded />
            </a-tab-pane>
            <a-tab-pane v-if="rows.length" key="install" title="安装配置" destroy-on-hide>
                <dl class="install-info" aria-label="安装配置">
                    <template v-for="(row, index) in rows" :key="index">
                        <dt>
                            <span>{{ row.title }}</span>
                            <a-popover v-if="row.description">
                                <icon-question-circle class="help-icon cursor c-66" />
                                <template #content>{{ row.description }}</template>
                            </a-popover>
                        </dt>
                        <dd>
                            <div v-for="(part, i) in row.parts || [row]" :key="i" class="install-value">
                                <template v-if="row.parts">
                                    <span class="part-label">{{ part.title }}</span>
                                    <a-popover v-if="part.description">
                                        <icon-question-circle class="help-icon cursor c-66" />
                                        <template #content>{{ part.description }}</template>
                                    </a-popover>
                                </template>
                                <config-value v-if="part.readSecret" :field="part" inline />
                                <span v-else>{{ part.value || '-' }}</span>
                            </div>
                            <span v-if="row.autoSSL != null" class="ssl-status">自动 SSL {{ row.autoSSL ? '开启' : '关闭' }}</span>
                        </dd>
                    </template>
                </dl>
            </a-tab-pane>
            <a-tab-pane key="resources" title="容器配置">
                <slot />
            </a-tab-pane>
            <a-tab-pane key="job" title="执行脚本" destroy-on-hide>
                <app-jobs :data="data" :group-identity="groupIdentity" embedded class="detail-table" />
            </a-tab-pane>
            <a-tab-pane key="version" title="历史版本" destroy-on-hide>
                <version-history :data="data" embedded class="detail-table" @refresh="$emit('refresh')" />
            </a-tab-pane>
        </a-tabs>
    </section>
</template>

<script setup>
import { defineAsyncComponent, ref, watch } from 'vue';
import { k8sproxy, panelApi } from '@/utils/api';
import { loadDetailInstallRows, loadAppInstallation } from '@/utils/app-overview.mjs';
import ConfigValue from './config-value.vue';

const RuntimeStatus = defineAsyncComponent(() => import('./moniter.vue'));
const AppJobs = defineAsyncComponent(() => import('./job.vue'));
const VersionHistory = defineAsyncComponent(() => import('./version.vue'));

const props = defineProps(['data', 'groupIdentity', 'canEdit']);
defineEmits(['refresh']);
const activeTab = ref('runtime');
const rows = ref([]);
watch([() => props.data, () => props.groupIdentity?.resource], async ([app, group], [previous], onCleanup) => {
    if (!app?.metadata) {
        activeTab.value = 'runtime';
        rows.value = [];
        return;
    }
    // Keep the selected tab and container mounted when the same workload is refreshed.
    const { uid, namespace, name } = app.metadata;
    if (uid !== previous?.metadata?.uid || namespace !== previous?.metadata?.namespace || name !== previous?.metadata?.name) {
        activeTab.value = 'runtime';
        rows.value = [];
    }
    let stale = false;
    onCleanup(() => { stale = true; });
    try {
        const installation = await loadAppInstallation(k8sproxy, group, props.canEdit);
        if (stale) return;
        const fields = await loadDetailInstallRows(app, {
            group, panel: panelApi, installOptions: installation?.installOptions, repoUrl: installation?.repoUrl,
        });
        if (!stale) rows.value = fields;
    } catch {
        if (!stale) rows.value = [];
    }
    if (!stale && !rows.value.length && activeTab.value === 'install') activeTab.value = 'runtime';
}, { immediate: true });
</script>

<style scoped>
.detail-table { overflow-x: auto; }
.detail-table :deep(.com-table) { min-width: 720px; }
.install-info {
    display: grid;
    grid-template-columns: fit-content(42%) minmax(0, 1fr);
    grid-auto-rows: minmax(32px, auto);
    align-items: center;
    gap: 12px 24px;
    margin: 0;
    font-size: 14px;
    line-height: 22px;
    overflow-wrap: anywhere;
}
.install-info dt { display: flex; align-items: center; gap: 4px; color: var(--color-text-2); }
.help-icon { flex: none; }
.install-info dd { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 24px; margin: 0; }
.install-value { display: flex; align-items: center; gap: 6px; min-width: 0; white-space: pre-wrap; }
.part-label, .ssl-status { color: var(--color-text-2); }
.ssl-status { white-space: nowrap; }
</style>
