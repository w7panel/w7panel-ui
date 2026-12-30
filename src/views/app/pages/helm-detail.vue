<template>
    <div class="overview">
        <div class="summary">
            <section class="app-info">
                <img v-if="appIcon && appIcon !== failedIcon" :key="appIcon" class="app-icon" :src="appIcon" alt="应用图标" @error="failedIcon = appIcon" />
                <icon-common v-else class="app-icon" role="img" aria-label="默认应用图标" />
                <div class="info-body">
                    <header>
                        <h3>{{ info.应用名称 || '-' }}</h3>
                        <span v-if="info.当前版本" class="muted">{{ info.当前版本 }}</span>
                        <a-button v-if="editable && appGroup" type="text" size="small" aria-label="编辑应用名称" @click="openInfo">
                            <template #icon><icon-edit /></template>编辑
                        </a-button>
                        <a-tag :color="groupTagColor">
                            <a-badge :status="statusColor(groupStatus)" />{{ groupStatus }}
                        </a-tag>
                    </header>
                    <a-typography-text class="description" :ellipsis="{ rows: 2, showTooltip: true }">{{ info.应用描述 || '-' }}</a-typography-text>
                </div>
            </section>
            <section class="quota-card">
                <header>
                    <h4>资源额度</h4>
                    <a-button v-if="canEditQuota" type="text" size="small" aria-label="编辑资源额度"
                        :disabled="loading || batching" @click="openQuota">
                        <template #icon><icon-edit /></template>修改额度
                    </a-button>
                </header>
                <div class="quota-grid">
                    <div class="quota-item" v-for="item in usage" :key="item.key">
                        <div>{{ item.key === 'pods' ? '副本数' : item.name }}</div>
                        <div class="amount">
                            <template v-if="item.directions">
                                <span class="bandwidth-value">
                                    <strong>{{ item.directions[0].number }}</strong>
                                    <icon-arrow-up class="egress-bandwidth" role="img" aria-label="上行" />
                                </span>
                                <span>/</span>
                                <span class="bandwidth-value">
                                    <strong>{{ item.directions[1].number }}</strong>
                                    <icon-arrow-down class="ingress-bandwidth" role="img" aria-label="下行" />
                                </span>
                            </template>
                            <span v-else class="used"><strong>{{ item.number }}</strong> {{ item.key === 'egress-bandwidth' ? '' : item.unit }}</span>
                            <span class="total">/ {{ displayQuota(item.key, item.total) }}</span>
                        </div>
                        <div v-if="item.directions" class="bandwidth-meter" role="progressbar" :aria-label="item.name"
                            :aria-valuenow="Math.min(100, item.ratio * 100)"
                            :aria-valuetext="`上行 ${item.directions[0].number} Mbps，下行 ${item.directions[1].number} Mbps，满刻度 ${displayQuota(item.key, item.total)}`">
                            <span v-for="line in item.directions" :key="line.key" :class="line.key"
                                :style="{ width: Math.max(0, line.ratio || 0) * 100 + '%' }"></span>
                        </div>
                        <a-progress v-else :aria-label="item.name" :show-text="false"
                            :percent="Math.min(1, Math.max(0, item.ratio || 0))"
                            :status="item.ratio >= 1 ? 'danger' : item.ratio >= 0.8 ? 'warning' : 'normal'" />
                    </div>
                </div>
            </section>
        </div>
        <section class="resource-list">
            <a-alert v-if="warning" class="mb-20" type="warning">{{ warning }}</a-alert>
            <div class="toolbar">
                <a-select v-model="filter" aria-label="资源类型">
                    <a-option value="apps">应用（Apps）</a-option>
                    <a-option value="all">全部资源</a-option>
                    <a-option v-for="kind in kinds" :key="kind" :value="kind">{{ kind }}</a-option>
                </a-select>
                <a-input-search v-model="keyword" allow-clear placeholder="请输入资源名称" />
                <a-tooltip content="刷新资源"><a-button aria-label="刷新资源" :loading="loading" :disabled="batching" @click="startUsage(); load()"><template #icon><icon-sync /></template></a-button></a-tooltip>
                <div v-if="rowSelection" class="batch">
                    <span v-if="editable && lifecycle?.enabled === false && selectedApps.length < apps.length" class="muted">需勾选组内全部应用才能启动</span>
                    <span v-else-if="selectedKeys.length" class="muted">已选 {{ selectedKeys.length }} 项</span>
                    <a-button v-if="canCopy" :disabled="!canBatch('copy')" @click="confirmBatch('copy')"><template #icon><icon-copy /></template>复制</a-button>
                    <a-button v-if="canDelete" :status="deleteEnabled ? 'danger' : 'normal'" :disabled="!deleteEnabled" @click="confirmBatch('delete')"><template #icon><icon-delete /></template>删除</a-button>
                    <template v-if="editable">
                        <a-button :type="canBatch('restart') ? 'primary' : 'secondary'" :disabled="!canBatch('restart')"
                            title="重启所选应用" @click="confirmBatch('restart')">
                            <template #icon><icon-refresh /></template>重启
                        </a-button>
                        <a-button v-if="showStart" :disabled="!canBatch('start')" :type="canBatch('start') && !canBatch('restart') ? 'primary' : 'secondary'"
                            title="启动所选应用" @click="confirmBatch('start')">
                            <template #icon><icon-play-arrow /></template>启动
                        </a-button>
                        <a-button v-if="!showStart || canBatch('stop')" :disabled="!canBatch('stop')"
                            title="停用所选应用" @click="confirmBatch('stop')">
                            <template #icon><icon-poweroff /></template>停用
                        </a-button>
                    </template>
                </div>
            </div>
            <a-table :data="filtered" class="cptable" row-key="id" :loading="loading || batching" :pagination="false"
                :row-selection="rowSelection" v-model:selected-keys="selectedKeys" :bordered="false" :scroll="{ x: 990 }">
                <template #columns>
                    <a-table-column title="资源名称">
                        <template #cell="{record}">
                            <div v-if="record.isApp" class="resource-title">
                                <button class="resource-name" @click="navigate(record,'detail')">{{ record.name }}</button>
                                <a-badge v-if="record.status" :status="statusColor(record.status)" :text="record.status" />
                                <span v-else>-</span>
                            </div>
                            <span v-else>{{ record.name }}</span>
                            <small>{{ workloadKinds[record.kind] || record.kind }}{{record.namespace !== namespace ? ' · ' + record.namespace : ''}}</small>
                        </template>
                    </a-table-column>
                    <a-table-column title="副本状态" :width="144">
                        <template #cell="{record}">
                            <template v-if="record.app">
                                <span :title="record.stopped ? '启动时将恢复 ' + record.targetReplicas + ' 个副本' : undefined">{{ record.ready }} / {{ record.targetReplicas }}</span>
                                <a-link v-if="canEditReplicas(record)" class="ml-10" aria-label="修改副本数量"
                                    :disabled="loading || batching" @click="editReplicas=record.app">修改</a-link>
                            </template>
                            <span v-else>-</span>
                        </template>
                    </a-table-column>
                    <a-table-column title="资源限制" :width="320">
                        <template #cell="{record}">
                            {{ record.limits.total }}
                            <a-link v-if="editable && appGroup && record.app" class="ml-10" aria-label="修改资源限制"
                                :disabled="loading || batching" @click="openPod(record)">修改</a-link>
                            <small v-if="record.limits.formula || record.containerLimits?.length > 1" class="limit-formula">
                                {{ record.limits.formula }}
                                <a-popover v-if="record.containerLimits?.length > 1" position="bottom" :trigger="['hover', 'focus']">
                                    <span class="container-count" tabindex="0">等{{ record.containerLimits.length }}个容器</span>
                                    <template #content>
                                        <div class="container-limits">
                                            <div v-for="item in record.containerLimits" :key="item.name">
                                                <span>{{ item.name }}</span>
                                                <span>{{ item.text }}</span>
                                            </div>
                                        </div>
                                    </template>
                                </a-popover>
                            </small>
                        </template>
                    </a-table-column>
                    <a-table-column title="操作" :width="176" fixed="right">
                        <template #cell="{record}">
                            <div class="actions">
                                <template v-if="record.app">
                                    <a-tooltip v-if="webshell" content="命令行"><button class="opt-icon" aria-label="命令行" :disabled="record.stopped" @click="tool={record,view:'terminal'}"><icon-code-square /></button></a-tooltip>
                                    <a-tooltip v-if="fileEditor" content="文件管理"><button class="opt-icon" aria-label="文件管理" :disabled="record.stopped" @click="navigate(record,'files')"><icon-folder /></button></a-tooltip>
                                    <a-tooltip content="查看日志"><button class="opt-icon" aria-label="查看日志" @click="tool={record,view:'logs'}"><icon-file /></button></a-tooltip>
                                    <a-tooltip content="域名管理"><button class="opt-icon" aria-label="域名管理" @click="navigate(record,'domain')"><icon-link /></button></a-tooltip>
                                </template>
                                <a-tooltip v-if="debug" content="YAML"><button class="opt-icon" aria-label="YAML" @click="openYaml(record)"><icon-code /></button></a-tooltip>
                            </div>
                        </template>
                    </a-table-column>
                </template>
            </a-table>
        </section>
        <resource-quota-modal v-if="editQuota && canEditQuota" :edit="editQuota" :save="saveQuota" @cancel="editQuota=null"
            warning="启用相关配额后，请及时修改应用资源限制，未限制的会在下次启动时被拒绝准入。" />
        <replica-drawer v-if="editReplicas && editable" :app="editReplicas" @close="editReplicas=null" @saved="load()" />
        <pod-resource-modal v-if="editPod && editable && appGroup" :app="editPod" :group="appGroup" :apps="apps" :cluster-pods="clusterTotals.pods"
            @close="editPod=null" @saved="load()" />
        <a-modal v-if="editInfo" visible title="编辑应用名称" :on-before-ok="saveInfo" @cancel="editInfo=null"
            :ok-button-props="{disabled: !editInfo.title.trim() || editInfo.title.trim() === info.应用名称}">
            <a-form :model="editInfo" auto-label-width>
                <a-form-item label="应用名称" required><a-input v-model="editInfo.title" placeholder="请输入应用名称" /></a-form-item>
            </a-form>
        </a-modal>
        <a-modal v-if="tool" visible :title="tool.record.name + (tool.view==='terminal' ? ' · 命令行' : ' · 日志')"
            :footer="false" width="min(1080px,96vw)" :mask-closable="false" @cancel="tool=null">
            <site-panel style="height:65vh" :workload="tool.record.app" :tool="tool.view" />
        </a-modal>
        <yaml-drawer v-if="debug && yamlData" :show="true" :title="yamlData.title" :data="yamlData.data" @submit="yamlData.submit" @cancel="yamlData=null" />
    </div>
</template>

<script>
import { defineAsyncComponent } from 'vue';
import { panelApi, k8sproxy } from '@/utils/api';
import jsyaml from 'js-yaml';
import yamlDrawer from '@/components/yaml-drawer.vue';
import ResourceQuotaModal from '@/components/resource-quota-modal.vue';
import PodResourceModal from './pod-resource-modal.vue';
import ReplicaDrawer from './replica-drawer.vue';
import { getUserInfo, getPermission, getWebshell, getFileEditor, getK8sinfo } from '@/utils/auth';
import { RESOURCE_GROUP_LABEL } from '@/utils/w7panel-resource';
import { hasAppGroupAttribute, filterAppGroupWorkloadItems, appGroupRuntimeStatus, getOverviewTitle, getAppGroupApi, logicalGroupName, helmReleaseName } from '@/utils/appgroup';
import { collectResources, readGroupWorkloads, workloadKinds, quotaSummary, quotaRows, quantity, formatOverviewQuota, quotaAfterStart,
    groupQuotaForm, groupQuotaChanges, saveGroupQuotas, observeGroupUsage, loadClusterTotals, quotaUsage, workloadLimitsText, copyWorkload,
    loadLifecycle, setInstallEnabled, supportsBatch, batchPatch, patchWorkload } from '@/utils/app-overview.mjs';

export default {
    props: {groupIdentity: {type: Object, required: true}},
    emits: ['group-info-saved'],
    components: {
        yamlDrawer, ResourceQuotaModal, PodResourceModal, ReplicaDrawer,
        SitePanel: defineAsyncComponent(() => import('./site-panel.vue')),
    },
    data() {
        const permissions = getPermission() || [];
        return {
            liveUsage: {}, clusterTotals: {}, stopUsage: null, resources: [], keyword: '', filter: 'apps', workloadKinds,
            loading: false, batching: false, warning: '', request: 0, apis: {},
            selectedKeys: [], appGroup: null, lifecycle: null, editInfo: null, editPod: null, editReplicas: null, tool: null, yamlData: null,
            failedIcon: '', editQuota: null, isFounder: getK8sinfo()?.['w7.cc/role'] === 'founder',
            debug: getUserInfo()?.['w7.cc/debug'] === 'true',
            permissions, editable: permissions.includes('app/apps/edit'),
            fileEditor: getFileEditor() === 'true', webshell: getWebshell() === 'true',
        };
    },
    computed: {
        namespace() { return this.groupIdentity.namespace; },
        releaseName() {
            const { resource, namespace, groupName } = this.groupIdentity;
            return resource ? logicalGroupName(resource) : helmReleaseName(namespace, groupName);
        },
        groupPath() { return getAppGroupApi(this.groupIdentity.groupName); },
        appIcon() {
            const { info, addon } = this.appGroup?.spec || {};
            return info?.icon?.trim() || addon?.iconUrl?.trim();
        },
        info() {
            const { info, addon } = this.appGroup?.spec || {};
            return {
                应用名称: getOverviewTitle(this.appGroup),
                当前版本: this.appGroup?.status?.install?.version,
                应用描述: info?.description?.trim() || addon?.description?.trim(),
            };
        },
        apps() { return this.resources.filter(r => r.isApp); },
        canCopy() { return this.groupIdentity.groupName !== 'w7panel' && this.permissions.includes('app/apps/add'); },
        canDelete() {
            return this.groupIdentity.groupName !== 'w7panel' && !hasAppGroupAttribute(this.appGroup, 'deny-delete')
                && this.permissions.includes('app/apps/delete');
        },
        rowSelection() {
            return this.editable || this.canCopy || this.canDelete ? { type: 'checkbox', showCheckedAll: true, width: 48 } : undefined;
        },
        mainWorkload() { return filterAppGroupWorkloadItems(this.appGroup?.status?.runtime?.items || [])[0]; },
        deleteEnabled() { return this.canBatch('delete'); },
        showStart() { return this.lifecycle?.enabled === false || this.canBatch('start'); },
        selectedApps() {
            const keys = new Set(this.selectedKeys);
            return this.filtered.filter(row => !row.disabled && keys.has(row.id));
        },
        usage() { return quotaUsage(this.appGroup, this.quotaSummary, this.liveUsage, this.clusterTotals); },
        canEditQuota() { return this.isFounder && !!this.editable && !!this.appGroup && !!this.lifecycle; },
        quotaChanges() {
            return this.editQuota ? groupQuotaChanges(this.editQuota.form, this.editQuota.record.kind) : {};
        },
        quotaChanged() { return Object.keys(this.quotaChanges).length > 0; },
        quotaSummary() { return quotaSummary(this.appGroup); },
        quotas() { return quotaRows(this.appGroup, this.apps); },
        groupTagColor() {
            return { success: 'green', warning: 'orange', normal: 'gray' }[this.statusColor(this.groupStatus)];
        },
        groupStatus() {
            if (this.lifecycle?.enabled === false) return this.apps.some(a => a.app && !a.stopped) ? '停用中' : '已停用';
            if (this.lifecycle?.enabled && this.apps.some(a => a.suspended)) return '启动中';
            if (!this.apps.length) return this.loading ? '加载中' : '暂无应用';
            const runtime = this.appGroup?.status?.runtime;
            if (runtime?.isZeroReplicas || runtime?.ready != null) {
                return ['已停用', '运行中', '未全部就绪'][appGroupRuntimeStatus(runtime)];
            }
            if (this.apps.some(a => a.status === '未知')) return '未知';
            if (this.apps.every(a => a.status === '已停用')) return '已停用';
            if (this.apps.every(a => a.status === '运行中')) return '运行中';
            return '未全部就绪';
        },
        kinds() { return [...new Set(this.resources.map(r => r.kind))]; },
        filtered() {
            const text = this.keyword.trim().toLowerCase();
            return this.resources.filter(r => (this.filter === 'all' || (this.filter === 'apps' ? r.isApp : this.filter === r.kind))
                && [r.name, r.kind, workloadKinds[r.kind]].some(v => v?.toLowerCase().includes(text)))
                .map(row => ({ ...row, limits: workloadLimitsText(row), disabled: !row.app || !!row.app.metadata.deletionTimestamp }));
        },
    },
    watch: {
        async appGroup(group, previous, onCleanup) {
            if (!group || group.metadata.uid !== previous?.metadata.uid) this.clusterTotals = {};
            if (!group) return;
            const controller = new AbortController();
            onCleanup(() => controller.abort());
            const totals = await loadClusterTotals(panelApi, k8sproxy, this.quotaSummary, controller.signal, this.resources);
            if (!controller.signal.aborted) this.clusterTotals = totals;
        },
        keyword() { this.selectedKeys = []; },
        filter() { this.selectedKeys = []; },
        groupPath: { immediate: true, handler() {
            this.liveUsage = {};
            if (this.stopUsage) this.startUsage();
            this.editQuota = null;
            this.editReplicas = null;
            this.failedIcon = '';
            this.appGroup = this.lifecycle = this.editInfo = this.editPod = this.tool = this.yamlData = null;
            this.resources = [];
            this.keyword = '';
            this.filter = 'apps';
            this.load();
        } },
    },
    mounted() {
        this.startUsage();
        window.addEventListener('w7panel-k8sinfo-change', this.refreshQuotaRole);
    },
    activated() {
        if (!this.stopUsage) this.startUsage();
    },
    deactivated() {
        this.stopUsage?.();
        this.stopUsage = null;
    },
    beforeUnmount() {
        this.stopUsage?.();
        window.removeEventListener('w7panel-k8sinfo-change', this.refreshQuotaRole);
        this.request++;
        clearTimeout(this.lifecycleTimer);
    },
    methods: {
        startUsage() {
            this.stopUsage?.();
            const { namespace, groupName } = this.groupIdentity;
            this.stopUsage = observeGroupUsage(panelApi, namespace, groupName, data => { this.liveUsage = data; }, true);
        },
        displayQuota: formatOverviewQuota,
        statusColor(status) {
            if (status === '运行中') return 'success';
            if (['未就绪','未全部就绪','启动中','停用中','等待准入'].includes(status)) return 'warning';
            return 'normal';
        },
        canEditReplicas(row) {
            return this.editable && !!this.appGroup && !this.appGroup.metadata.deletionTimestamp
                && this.lifecycle?.enabled !== false && !row.suspended && !row.disabled
                && ['Deployment', 'StatefulSet'].includes(row.kind);
        },
        openPod(row) {
            if (!this.editable || !this.appGroup || !row.app || this.loading || this.batching) return;
            this.editPod = row.app;
        },
        navigate(row, target) {
            this.$router.push({ name: 'app-detail-' + target, query: { resourceNamespace: row.namespace },
                params: { group: this.groupIdentity.groupName, id: row.name, kind: row.kind.toLowerCase() + 's' } });
        },
        refreshQuotaRole() {
            this.isFounder = getK8sinfo()?.['w7.cc/role'] === 'founder';
            if (!this.isFounder) this.editQuota = null;
        },
        openQuota() {
            this.refreshQuotaRole();
            if (!this.canEditQuota || this.loading || this.batching) return;
            this.editQuota = {
                record: this.lifecycle, form: groupQuotaForm(this.appGroup, this.lifecycle.kind),
                saving: false, stale: false, error: '',
            };
        },
        async saveQuota() {
            this.refreshQuotaRole();
            const edit = this.editQuota;
            if (!this.canEditQuota || !edit || edit.saving || edit.stale || !this.quotaChanged) return false;
            if (this.quotaChanges.error) {
                this.$message.error(this.quotaChanges.error);
                return false;
            }
            const expected = Object.entries(this.quotaChanges.resources || {});
            edit.saving = true;
            edit.error = '';
            try {
                await saveGroupQuotas(k8sproxy, edit.record, edit.form);
                if (this.editQuota === edit) {
                    this.editQuota = null;
                    this.$message.success('资源配额已保存到 ' + edit.record.kind);
                    // The controller may not have applied the new declaration to AppGroup yet.
                    const pending = () => expected.some(([key, value]) =>
                        (this.quotas.find(q => q.key === key)?.total ?? 0) !== quantity(value));
                    this.load(edit.record.kind === 'AppGroup' ? 0 : 4, pending);
                }
                return true;
            } catch (err) {
                edit.stale = [404, 409, 422].includes(err.response?.status);
                const target = edit.record.kind;
                edit.error = edit.stale ? target + ' 已变化，请刷新后重试'
                    : err.response?.status === 403 ? '没有修改 ' + target + ' 的权限' : err.response?.data?.message || err.message || '配额保存失败';
                return false;
            } finally {
                edit.saving = false;
            }
        },
        openInfo() {
            this.editInfo = { title: this.info.应用名称 };
        },
        async saveInfo() {
            const title = this.editInfo.title.trim();
            if (!this.editable || !title || title === this.info.应用名称) return false;
            const group = this.appGroup;
            const id = this.request;
            const res = await k8sproxy.patch(this.groupPath, {
                metadata: { resourceVersion: group.metadata.resourceVersion, uid: group.metadata.uid },
                spec: { info: { title } },
            }, { headers: { 'Content-Type': 'application/merge-patch+json' } });
            if (id === this.request && this.appGroup === group) {
                this.appGroup = res.data;
                this.editInfo = null;
                this.$emit('group-info-saved', res.data);
                this.$message.success('应用信息已更新');
            }
            return true;
        },
        async load(rechecks = 0, pending = null) {
            clearTimeout(this.lifecycleTimer);
            const id = ++this.request;
            const {namespace, groupName} = this.groupIdentity;
            this.loading = true;
            this.selectedKeys = [];
            this.warning = '';
            const warnings = [];
            const optional = (promise, message) => promise.then(r => r.data).catch(() => { warnings.push(message); return null; });
            try {
                const appGroup = id === 1 && this.groupIdentity.resource
                    ? this.groupIdentity.resource
                    : await optional(k8sproxy.get(this.groupPath, { noAlert: true }), '应用组读取失败');
                if (id !== this.request) return;
                const [release, services, microApps] = await Promise.all([
                    appGroup?.spec?.install?.isHelm
                        ? optional(panelApi.get('/helm/releases/' + encodeURIComponent(this.releaseName), { params: { namespace }, noAlert: true }), 'Helm 记录读取失败')
                        : null,
                    optional(panelApi.get(`/namespaces/${encodeURIComponent(namespace)}/appgroups/${encodeURIComponent(groupName)}/services`, { noAlert: true }), '关联 Service 查询失败'),
                    optional(k8sproxy.get(`/apis/w7panel.com/v1alpha1/namespaces/${encodeURIComponent(namespace)}/microapps`, {
                        params: { labelSelector: RESOURCE_GROUP_LABEL + '=' + groupName }, noAlert: true,
                    }), '关联 MicroApp 查询失败'),
                ]);
                if (id !== this.request) return;
                let manifest = [];
                try { manifest = jsyaml.loadAll(release?.manifest || ''); }
                catch { warnings.push('Helm 资源清单解析失败'); }
                const menus = (microApps?.items || []).filter(item => !item.metadata?.deletionTimestamp
                    && item.metadata?.labels?.[RESOURCE_GROUP_LABEL] === groupName);
                const records = collectResources(manifest, appGroup, Array.isArray(services) ? services : services?.data || [], namespace, menus);
                const [resources, lifecycle] = await Promise.all([
                    this.readWorkloads(records, appGroup),
                    loadLifecycle(k8sproxy, appGroup, this.editable),
                ]);
                if (id !== this.request) return;
                if (resources.some(r => r.isApp && !r.app)) warnings.push('部分应用状态不可用，请检查权限或刷新');
                if (appGroup && this.editable && !lifecycle) {
                    warnings.push('无法确认应用来源，请检查安装声明和读取权限');
                }
                this.resources = resources;
                this.appGroup = appGroup;
                this.lifecycle = lifecycle;
                if (id > 1 && appGroup) this.$emit('group-info-saved', appGroup);
                this.warning = warnings.join('，');
                // The installation controller applies switches and resource changes asynchronously.
                if (rechecks > 0 && (pending ? pending() : ['启动中', '停用中'].includes(this.groupStatus))) {
                    this.lifecycleTimer = setTimeout(() => {
                        if (this.request === id && !this.selectedKeys.length && !this.batching && !this.editInfo && !this.editQuota && !this.editPod && !this.editReplicas && !this.yamlData) {
                            this.load(rechecks - 1, pending);
                        }
                    }, 2500);
                }
            } finally {
                if (id === this.request) this.loading = false;
            }
        },
        readWorkloads(records, appGroup) {
            return readGroupWorkloads(k8sproxy, records, appGroup, this.namespace, this.groupIdentity.groupName);
        },
        async checkQuotas(configs = []) {
            const [config] = configs;
            // Other workloads may have consumed quota while the dialog was open.
            const id = this.request;
            const { data } = await k8sproxy.get(this.groupPath, { noAlert: true });
            const stale = new Error('应用组配额或工作负载已变化，请刷新后重试');
            if (id !== this.request || data.metadata.uid !== this.appGroup.metadata.uid) throw stale;
            const fresh = collectResources([], data, [], this.namespace);
            if (fresh.some(r => !this.apps.some(app => app.id === r.id))) throw stale;
            const [latest, install] = await Promise.all([
                this.readWorkloads(this.apps, data),
                config ? loadLifecycle(k8sproxy, data, this.editable) : null,
            ]);
            if (id !== this.request || (config && (!install?.configurable || install.uid !== config.uid))) throw stale;
            const quotas = quotaRows(data, latest);
            // Usage changes only affect validation for resources with a group limit.
            const limited = rows => JSON.stringify(rows.filter(row => row.total != null));
            if (limited(quotas) !== limited(config?.quotas ?? this.quotas)) throw stale;
            const binding = 'w7panel.com/addon-record';
            if (config && data.metadata.annotations?.[binding] !== this.appGroup.metadata.annotations?.[binding]) throw stale;
            const targets = configs.map(item => item.resourceRow);
            for (const record of targets) {
                const current = latest.find(row => row.id === record.id)?.app;
                if (!current || current.metadata.uid !== record.app.metadata.uid ||
                    current.metadata.generation !== record.app.metadata.generation) throw stale;
            }
        },
        batchPlan(action) {
            if (this.loading || this.batching || !this.appGroup || this.appGroup.metadata.deletionTimestamp) return;
            const rows = this.selectedApps;
            if (!rows.length) return;
            let targets;
            if (action === 'copy' || action === 'delete') {
                if (action === 'copy' ? !this.canCopy : !this.canDelete) return;
                targets = rows.filter(row => {
                    if (!row.member || !row.app.metadata.uid) return false;
                    if (action === 'copy') return !row.suspended && this.lifecycle?.enabled !== false;
                    if (row.member.denyDelete || row.app.metadata.annotations?.['w7.cc/deny-delete'] === 'true') return false;
                    // The first manual workload was protected before all groups acquired an overview tab.
                    return this.appGroup.spec?.install?.isHelm || row.member !== this.mainWorkload;
                });
            } else {
                if (!this.editable) return;
                if (this.lifecycle?.enabled === false) {
                    // The installation controller can only resume the whole group, even when the list is filtered.
                    if (action !== 'start' || rows.length !== this.apps.length) return;
                    return { install: this.lifecycle, targets: rows, skipped: 0 };
                }
                if (action !== 'restart' && !this.lifecycle) return;
                targets = rows.filter(row => supportsBatch(row, action));
            }
            if (targets.length) return { targets, skipped: rows.length - targets.length };
        },
        canBatch(action) { return !!this.batchPlan(action); },
        async applyAction(row, action) {
            if (action === 'copy') return copyWorkload(k8sproxy, row, this.groupIdentity.groupName, this.mainWorkload?.name);
            if (action === 'delete') return k8sproxy.delete(row.path, {
                data: { apiVersion: 'v1', kind: 'DeleteOptions', preconditions: { uid: row.app.metadata.uid } },
            });
            return patchWorkload(k8sproxy, row, batchPatch(row, action));
        },
        // Runtime membership and status are updated asynchronously by the AppGroup controller.
        actionPending(action, row, response) {
            if (!response?.data) return false;
            if (action === 'copy') {
                const name = response.data.metadata?.name;
                return name && !this.apps.some(item => item.namespace === row.namespace && item.kind === row.kind && item.name === name);
            }
            const member = this.apps.find(item => item.id === row.id)?.member;
            if (action === 'delete') return !!member;
            return member && !!member.isZeroReplicas !== (action === 'stop');
        },
        confirmBatch(action) {
            const plan = this.batchPlan(action);
            if (!plan) return;
            clearTimeout(this.lifecycleTimer);
            const id = this.request;
            const { targets, skipped, install } = plan;
            const label = { start: '启动', stop: '停用', restart: '重启', copy: '复制', delete: '删除' }[action];
            const scope = '选中的 ' + targets.length + ' 个应用（' + targets.map(row => row.namespace + '/' + row.name).join('、') + '）';
            const note = { stop: '停用后服务将不可访问，启动时恢复原副本数。', restart: '重启期间服务可能短暂中断。',
                start: '将按原有副本数恢复运行。', delete: '删除后无法恢复。', copy: '将在各自所在空间创建副本。' };
            if (install) {
                const name = install.namespace ? install.namespace + '/' + install.name : install.name;
                note.start = install.kind + '「' + name + '」将启动整个应用组，包括列表中未显示的资源。';
            }
            this.$modal.confirm({
                title: '批量' + label,
                okText: '确认' + label,
                okButtonProps: action === 'delete' ? { status: 'danger' } : {},
                content: '确定' + label + scope + '吗？' + (skipped ? '将跳过 ' + skipped + ' 个不支持此操作的应用。' : '') + note[action],
                onOk: async () => {
                    if (id !== this.request) return;
                    const current = this.batchPlan(action);
                    if (!current || current.install !== install || current.targets.length !== targets.length
                        || targets.some((row, i) => row.id !== current.targets[i].id)) return;
                    this.batching = true;
                    try {
                        if (install) {
                            await setInstallEnabled(k8sproxy, install, true);
                            if (id !== this.request) return;
                            this.$message.success('已提交启动操作');
                            await this.load(4);
                            return;
                        }
                        if (action === 'start') {
                            await this.checkQuotas();
                            for (const quota of this.quotas) {
                                if (quota.total == null) continue;
                                const after = quotaAfterStart(quota, targets);
                                if (!Number.isFinite(after)) throw new Error('无法确认可用配额，请刷新后再试');
                                if (after > quota.total + 1e-9) throw new Error('启动后' + quota.name + '将超出配额');
                            }
                        }
                        if (id !== this.request) return;
                        const results = await Promise.allSettled(targets.map(row => this.applyAction(row, action)));
                        if (id !== this.request) return;
                        const failed = targets.filter((_, i) => !results[i].value?.data);
                        if (failed.length) this.$message.error(label + '失败：' + failed.map(row => row.namespace + '/' + row.name).join('、'));
                        else this.$message.success('已提交' + label + '操作');
                        const pending = () => targets.some((row, i) => this.actionPending(action, row, results[i].value));
                        await this.load(action === 'restart' ? 0 : 4, pending);
                    } catch (error) {
                        if (id !== this.request) return;
                        if (install && [404,409,422].includes(error.response?.status)) {
                            this.$message.error(install.kind + ' 已变化，请核对刷新后的状态再操作');
                            await this.load();
                        } else if (install && error.response?.status === 403) {
                            this.$message.error('没有修改 ' + install.kind + ' 的权限');
                        } else {
                            this.$message.error(error.response?.data?.message || error.message || '操作失败');
                        }
                    } finally { this.batching = false; }
                },
            });
        },
        async getSearchData(){
            const normalizeApiResources = (items = [], defaultGroupName = '') => {
                let o = {};
                items.forEach(i => {
                    const groupName = i?.metadata?.name || defaultGroupName;
                    const versionList = Array.isArray(i?.versions) ? i.versions : [];
                    if(!groupName || !versionList.length){return}

                    let versions = {};
                    versionList.forEach(v => {
                        const resourceList = Array.isArray(v?.resources) ? v.resources : [];
                        let kinds = {};
                        resourceList.forEach(k => {
                            const kind = k?.responseKind?.kind;
                            if(!kind || !k?.resource){return}
                            kinds[kind] = {
                                resource: k.resource,
                                scope: k.scope,
                            }
                        })
                        versions[v.version] = kinds;
                    })
                    o[groupName] = versions;
                })
                return o;
            };
            const normalizeApiResourceList = (data, groupName, version) => {
                let kinds = {};
                const resourceList = Array.isArray(data?.resources) ? data.resources : [];
                resourceList.forEach(resource => {
                    if(!resource?.kind || !resource?.name){return}
                    kinds[resource.kind] = {
                        resource: resource.name,
                        scope: resource.namespaced ? 'Namespaced' : 'Cluster',
                    }
                })
                return {
                    [groupName]: {
                        [version]: kinds,
                    }
                };
            };
            const mergeApiResources = (target = {}, source = {}) => {
                Object.keys(source).forEach(group => {
                    target[group] = target[group] || {};
                    Object.keys(source[group]).forEach(version => {
                        target[group][version] = Object.assign(target[group][version] || {}, source[group][version]);
                    })
                })
                return target;
            };

            await k8sproxy.get('/apis',{
                headers:{"Accept": "application/json;g=apidiscovery.k8s.io;v=v2;as=APIGroupDiscoveryList,application/json;g=apidiscovery.k8s.io;v=v2beta1;as=APIGroupDiscoveryList,application/json"},
                loading: true,
            }).then(res=>{
                this.apis = normalizeApiResources(res?.data?.items);
            })
            await k8sproxy.get('/api',{
                headers:{"Accept": "application/json;g=apidiscovery.k8s.io;v=v2;as=APIGroupDiscoveryList,application/json;g=apidiscovery.k8s.io;v=v2beta1;as=APIGroupDiscoveryList,application/json"},
            }).then(res=>{
                let items = res?.data?.items || [];
                let o = normalizeApiResources(items, 'core');
                this.apis = mergeApiResources(this.apis, o);
                if(!o.core && Array.isArray(res?.data?.versions)){
                    o.core = {};
                    return Promise.all(res.data.versions.map(version => {
                        return k8sproxy.get(`/api/${version}`).then(resourceRes => {
                            mergeApiResources(o, normalizeApiResourceList(resourceRes?.data, 'core', version));
                        })
                    })).then(()=>{
                        this.apis = mergeApiResources(this.apis, o);
                    })
                }
            })
        },
        async openYaml(row) {
            const id = this.request;
            if (!Object.keys(this.apis).length) await this.getSearchData();
            const [group, version] = row.api.includes('/') ? row.api.split('/') : ['core', row.api];
            const info = this.apis[group]?.[version]?.[row.kind];
            if (!info?.resource) {
                this.$message.warning('未找到资源 API 信息');
                return;
            }
            const namespace = info.scope === 'Namespaced' ? 'namespaces/' + row.namespace + '/' : '';
            const path = (group === 'core' ? '/api/' : '/apis/') + row.api + '/' + namespace + info.resource + '/' + encodeURIComponent(row.name);
            const { data } = await k8sproxy.get(path, { loading: true });
            if (id !== this.request) return;
            if (['Service', 'MicroApp'].includes(row.kind) && (data.metadata.uid !== row.uid
                || data.metadata.labels?.[RESOURCE_GROUP_LABEL] !== this.groupIdentity.groupName)) {
                this.$message.warning('无法确认资源归属，请刷新后核对应用分组');
                return;
            }
            this.yamlData = {
                data, title: row.name,
                submit: async value => {
                    await k8sproxy.put(path, { ...value, metadata: { ...value.metadata, resourceVersion: data.metadata.resourceVersion } });
                    if (id !== this.request) return;
                    this.$message.success('修改成功');
                    this.yamlData = null;
                    this.load();
                },
            };
        },
    },
};
</script>

<style scoped>
.overview { container-type: inline-size; color: var(--color-text-1); }
.summary,.resource-list { padding: 20px; background: var(--color-bg-2); }
.resource-list { margin-top: 16px; }
section,.info-body { min-width: 0; }
header,.batch,.toolbar,.actions { display: flex; align-items: center; gap: 12px; }
header,.batch,.toolbar { flex-wrap: wrap; }
header { min-height: 28px; }
h3,h4 { margin: 0; font-size: 18px; font-weight: 500; overflow-wrap: anywhere; }
h4 { font-size: 16px; font-weight: 400; }
.muted,.description { color: var(--color-text-3); }
.description { margin: 8px 0 0; overflow-wrap: anywhere; }
.app-info { display: grid; grid-template-columns: 60px minmax(0,1fr); gap: 20px; align-content: start; }
.app-icon { width: 60px; height: 60px; object-fit: contain; border-radius: 10%; }
.app-info :deep(.arco-badge) { display: inline-flex; align-items: center; margin-right: 6px; }
.quota-card { margin-top: 24px; padding-top: 20px; border-top: 1px solid var(--color-border-2); }
.quota-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 166px), 1fr)); gap: 16px; margin-top: 12px; }
.quota-item { display: grid; grid-template-rows: auto 1fr auto; gap: 10px; min-width: 0; padding: 10px; border: 1px solid var(--color-border-2); border-radius: 4px; color: var(--color-text-2); font-size: 12px; }
.bandwidth-value { display: inline-flex; align-items: center; gap: 2px; }
.bandwidth-value .arco-icon { color: var(--direction-color); }
.bandwidth-meter { display: flex; height: 4px; overflow: hidden; border-radius: 100px; background: var(--color-fill-3); }
.bandwidth-meter span { background: var(--direction-color); }
.egress-bandwidth { --direction-color: rgb(var(--primary-6)); }
.ingress-bandwidth { --direction-color: rgb(var(--green-6)); }
.amount { display: flex; flex-wrap: wrap; align-items: baseline; align-content: center; gap: 0 4px; font-size: 12px; font-weight: 400; }
.used,.total { white-space: nowrap; }
.amount strong { font-size: 16px; color: var(--color-text-1); font-weight: 600; }
.resource-title { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 12px; }
.resource-title :deep(.arco-badge) { white-space: nowrap; }
.limit-formula { display: flex; flex-direction: column; align-items: flex-start; row-gap: 4px; }
.container-count { color: rgb(var(--primary-6)); cursor: help; }
.container-limits { max-width: 80vw; max-height: 50vh; overflow: auto; }
.container-limits > div { display: flex; justify-content: space-between; gap: 20px; white-space: nowrap; line-height: 24px; }
.batch { margin-left: auto; }
.batch .arco-btn-status-danger { color: rgb(var(--danger-6)); background-color: var(--color-danger-light-1); }
.batch .arco-btn-status-danger:hover { background-color: var(--color-danger-light-2); }
.toolbar { margin-bottom: 16px; gap: 8px; }
.toolbar :deep(.arco-select) { width: 160px; max-width: 40%; }
.toolbar :deep(.arco-input-wrapper) { width: 240px; max-width: 42%; }
.resource-name,.actions button { background: transparent; border: 0; font: inherit; padding: 0; color: rgb(var(--primary-6)); cursor: pointer; }
.resource-name { overflow-wrap: anywhere; text-align: left; }
.actions { gap: 4px; }
.actions .opt-icon + .opt-icon { margin-left: 0; }
.actions button:disabled { cursor: not-allowed; opacity: .45; }
small { display: block; margin-top: 4px; font-size: 12px; color: var(--color-text-3); }
@container (max-width: 760px) {
    .summary,.resource-list { padding: 16px; }
    .app-info { gap: 12px; grid-template-columns: 44px minmax(0,1fr); }
    .app-icon { width: 44px; height: 44px; }
    .quota-grid,.batch { gap: 8px; }
    .batch { width: 100%; }
    .toolbar :deep(.arco-input-wrapper) { flex: 1; max-width: none; min-width: 110px; }
}
</style>
