<template>
    <section v-if="rows.length" class="install-section">
        <slot />
        <dl class="install-info" aria-label="安装配置" tabindex="0">
            <template v-for="(row, index) in rows" :key="index">
                <dt>
                    {{ row.title }}
                    <a-popover v-if="row.description">
                        <icon-question-circle class="ml-4 cursor c-66 va-middle" />
                        <template #content>{{ row.description }}</template>
                    </a-popover>
                </dt>
                <dd>
                    <config-value v-if="row.readSecret" :field="row" inline />
                    <template v-else>{{ row.value || '-' }}</template>
                </dd>
            </template>
        </dl>
    </section>
</template>

<script setup>
import { ref, watch } from 'vue';
import { k8sproxy, panelApi } from '@/utils/api';
import { loadDetailInstallRows, loadAppInstallation } from '@/utils/app-overview.mjs';
import ConfigValue from './config-value.vue';

const props = defineProps(['data', 'group', 'canEdit']);
const rows = ref([]);
watch([() => props.data, () => props.group], async ([app, group], _, onCleanup) => {
    rows.value = [];
    if (!app?.metadata) return;
    let stale = false;
    onCleanup(() => { stale = true; });
    const installation = await loadAppInstallation(k8sproxy, group, props.canEdit);
    if (stale) return;
    const fields = await loadDetailInstallRows(app, {
        group, panel: panelApi, installOptions: installation?.installOptions, repoUrl: installation?.repoUrl,
    });
    if (!stale) rows.value = fields;
}, { immediate: true });
</script>

<style scoped>
.install-section { position: relative; }
.install-section::before { content: ''; position: absolute; inset: 20px auto 0 -40px; width: 1px; background: var(--color-border-2); }
.install-info {
    display: grid;
    grid-template-columns: fit-content(42%) minmax(0, 1fr);
    grid-auto-rows: minmax(32px, auto);
    align-content: start;
    align-items: center;
    gap: 20px 16px;
    height: 200px;
    overflow-y: auto;
    margin: 0;
    font-size: 14px;
    line-height: 22px;
    overflow-wrap: anywhere;
}
.install-info dt { color: var(--color-text-2); }
.install-info dd { margin: 0; white-space: pre-wrap; }
@container (width < 700px) {
    .install-section::before { inset: 0 0 auto; width: auto; height: 1px; }
}
</style>
