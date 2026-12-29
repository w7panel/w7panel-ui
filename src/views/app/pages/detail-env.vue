<template>
    <section>
        <a-spin v-if="!rows" tip="正在读取安装配置" />
        <a-tabs v-else-if="rows.length" default-active-key="install" lazy-load>
            <a-tab-pane key="install" title="安装配置" destroy-on-hide>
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
                            <config-value v-if="row.readSecret" :field="row" inline />
                            <template v-else>{{ row.value || '-' }}</template>
                        </dd>
                    </template>
                </dl>
            </a-tab-pane>
            <a-tab-pane key="resources" title="数据卷与容器">
                <slot />
            </a-tab-pane>
        </a-tabs>
        <slot v-else />
    </section>
</template>

<script setup>
import { ref, watch } from 'vue';
import { k8sproxy, panelApi } from '@/utils/api';
import { loadDetailInstallRows, loadAppInstallation } from '@/utils/app-overview.mjs';
import ConfigValue from './config-value.vue';

const props = defineProps(['data', 'group', 'canEdit']);
const rows = ref(null);
watch([() => props.data, () => props.group], async ([app, group], [previous], onCleanup) => {
    if (!app?.metadata) {
        rows.value = [];
        return;
    }
    // Keep the selected tab and container mounted when the same workload is refreshed.
    const { uid, namespace, name } = app.metadata;
    if (uid !== previous?.metadata?.uid || namespace !== previous?.metadata?.namespace || name !== previous?.metadata?.name) {
        rows.value = null;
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
}, { immediate: true });
</script>

<style scoped>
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
.install-info dd { margin: 0; white-space: pre-wrap; }
</style>
