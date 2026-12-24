<template>
    <div class="overview">
        <div v-if="editable" class="batch">
            <a-button :type="groupStatus === '已停用' ? 'secondary' : 'primary'" :disabled="!canBatch('restart')" @click="confirmBatch('restart')"><template #icon><icon-refresh /></template>全部重启</a-button>
            <a-button v-if="canBatch('start')" :type="groupStatus === '已停用' ? 'primary' : 'secondary'" @click="confirmBatch('start')"><template #icon><icon-play-arrow /></template>全部启动</a-button>
            <a-button v-if="canBatch('stop')" @click="confirmBatch('stop')"><template #icon><icon-poweroff /></template>全部停用</a-button>
            <a-button v-if="canConfigure" :disabled="loading || batching || !apps.some(row => row.app)" @click="configure">
                <template #icon><icon-settings /></template>应用配置
            </a-button>
        </div>
        <div class="summary">
            <section class="quota-card">
                <header>
                    <h3>资源配额</h3>
                    <a-badge :status="statusColor(groupStatus)" :text="groupStatus" />
                    <a-button v-if="canEditQuota" class="hint" type="text" size="small" aria-label="编辑资源配额"
                        :disabled="loading || batching" @click="openQuota">
                        <template #icon><icon-edit /></template>编辑
                    </a-button>
                </header>
                <dl class="quota-grid">
                    <template v-for="item in quotaSummary" :key="item.key">
                        <dt>{{ item.name }}</dt>
                        <dd v-if="!appGroup">—</dd>
                        <dd v-else-if="item.total == null">不限制</dd>
                        <dd v-else>{{ formatResource(item.key, item.total) }}</dd>
                    </template>
                </dl>
                <div class="ready">
                    <span>应用　<b>{{ apps.filter(a => a.status === '运行中').length }} / {{ apps.length }}</b></span>
                    <span title="停用的应用按启动时将恢复的副本数统计">就绪副本　<b>{{ readyText }}</b></span>
                </div>
            </section>
            <section>
                <header>
                    <h3>基础信息</h3>
                    <a-button v-if="editable && appGroup" class="hint" type="text" size="small" aria-label="编辑应用名称" @click="openInfo">
                        <template #icon><icon-edit /></template>编辑
                    </a-button>
                </header>
                <div class="app-info">
                    <img v-if="appIcon && appIcon !== failedIcon" :key="appIcon" class="app-icon" :src="appIcon" alt="应用图标" @error="failedIcon = appIcon" />
                    <div v-else class="app-icon fallback-icon" aria-label="默认应用图标"><icon-apps /></div>
                    <dl class="info-grid">
                        <template v-for="(value, label) in info" :key="label">
                            <dt>{{ label }}</dt>
                            <dd><a-typography-text :ellipsis="{ rows: label === '应用描述' ? 2 : 1, showTooltip: true }">{{ value || '—' }}</a-typography-text></dd>
                        </template>
                    </dl>
                </div>
            </section>
        </div>
        <a-alert v-if="warning" class="mb-20" type="warning">{{ warning }}</a-alert>
        <div class="toolbar">
            <a-select v-model="filter" aria-label="资源类型">
                <a-option value="apps">应用（Apps）</a-option>
                <a-option value="all">全部资源</a-option>
                <a-option v-for="kind in kinds" :key="kind" :value="kind">{{ kind }}</a-option>
            </a-select>
            <a-input-search v-model="keyword" allow-clear placeholder="请输入资源名称" />
            <a-tooltip content="刷新资源"><a-button aria-label="刷新资源" :loading="loading" :disabled="batching" @click="load()"><template #icon><icon-sync /></template></a-button></a-tooltip>
        </div>
        <a-table :data="filtered" class="cptable" row-key="id" :loading="loading" :pagination="false" :bordered="false" :scroll="{ x: 730 }">
            <template #columns>
                <a-table-column title="资源名称">
                    <template #cell="{record}">
                        <button v-if="record.isApp" class="resource-name" @click="navigate(record,'detail')">{{ record.name }}</button>
                        <span v-else>{{ record.name }}</span>
                        <small>{{ workloadKinds[record.kind] || record.kind }}{{record.namespace !== namespace ? ' · ' + record.namespace : ''}}</small>
                    </template>
                </a-table-column>
                <a-table-column title="状态" :width="108">
                    <template #cell="{record}">
                        <a-badge v-if="record.isApp" :status="statusColor(record.status)" :text="record.status || '未知'" />
                        <span v-else>—</span>
                    </template>
                </a-table-column>
                <a-table-column title="就绪" :width="84">
                    <template #cell="{record}">
                        <span v-if="record.app" :title="record.stopped ? '启动时将恢复 ' + record.targetReplicas + ' 个副本' : undefined">{{ record.ready }} / {{ record.targetReplicas }}</span>
                        <span v-else>—</span>
                    </template>
                </a-table-column>
                <a-table-column title="单副本限制">
                    <template #cell="{record}">{{ limitsText(record) }}</template>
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
        <a-modal v-if="editQuota && canEditQuota" visible title="编辑资源配额" width="min(600px, 96vw)"
            :mask-closable="false" :closable="!editQuota.saving" :esc-to-close="!editQuota.saving"
            :cancel-button-props="{disabled: editQuota.saving}" :ok-loading="editQuota.saving"
            :ok-button-props="{disabled: !quotaChanged || editQuota.stale}" :on-before-ok="saveQuota" @cancel="editQuota=null">
            <resource-quota-form :quotas="editQuota.form.quotas" v-model:split-bandwidth="editQuota.form.splitBandwidth"
                :clear-on-disable="editQuota.record.kind !== 'AppGroup'" :disabled="editQuota.saving || editQuota.stale" />
            <a-alert v-if="editQuota.error" type="error" class="mt-10">{{ editQuota.error }}</a-alert>
        </a-modal>
        <a-modal v-if="editInfo" visible title="编辑应用名称" :on-before-ok="saveInfo" @cancel="editInfo=null"
            :ok-button-props="{disabled: !editInfo.title.trim() || editInfo.title.trim() === info.应用名称}">
            <a-form :model="editInfo" auto-label-width>
                <a-form-item label="应用名称" required><a-input v-model="editInfo.title" placeholder="请输入应用名称" /></a-form-item>
            </a-form>
        </a-modal>
        <workload-config v-if="config && canConfigure" :group="appGroup" :chart="chartValues"
            :apps="apps" :check-quotas="checkQuotas"
            @close="config=null" @saved="onConfigSaved" />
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
import ResourceQuotaForm from '@/components/resource-quota-form.vue';
import { getUserInfo, getPermission, getWebshell, getFileEditor, getK8sinfo } from '@/utils/auth';
import { RESOURCE_GROUP_LABEL } from '@/utils/w7panel-resource';
import { appGroupRuntimeStatus, getOverviewTitle, getAppGroupApi, getSchedulingGroup, logicalGroupName, helmReleaseName } from '@/utils/appgroup';
import { collectResources, workloadRow, workloadStatus, workloadKinds, quotaSummary, quotaRows, quantity, formatResource, perPod,
    groupQuotaForm, groupQuotaChanges, saveGroupQuotas,
    loadLifecycle, setInstallEnabled, supportsBatch, batchPatch, patchWorkload } from '@/utils/app-overview.mjs';

export default {
    props: {groupIdentity: {type: Object, required: true}},
    emits: ['group-info-saved'],
    components: {
        yamlDrawer, ResourceQuotaForm,
        WorkloadConfig: defineAsyncComponent(() => import('./workload-config.vue')),
        SitePanel: defineAsyncComponent(() => import('./site-panel.vue')),
    },
    data() {
        return {
            resources: [], keyword: '', filter: 'apps', workloadKinds,
            loading: false, batching: false, warning: '', request: 0, apis: {},
            chartValues: undefined, appGroup: null, lifecycle: null, editInfo: null, config: null, tool: null, yamlData: null,
            failedIcon: '', editQuota: null, isFounder: getK8sinfo()?.['w7.cc/role'] === 'founder',
            debug: getUserInfo()?.['w7.cc/debug'] === 'true',
            editable: !!getPermission()?.includes('app/apps/edit'),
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
            const { info, addon, identifie } = this.appGroup?.spec || {};
            return {
                应用名称: getOverviewTitle(this.appGroup),
                当前版本: this.appGroup?.status?.install?.version,
                应用描述: info?.description?.trim() || addon?.description?.trim(),
                应用标识: info?.name?.trim() || addon?.name?.trim() || identifie,
                命名空间: this.namespace,
            };
        },
        apps() { return this.resources.filter(r => r.isApp); },
        canConfigure() { return !!this.editable && !!this.appGroup && !!this.lifecycle?.configurable; },
        canEditQuota() { return this.isFounder && !!this.editable && !!this.appGroup && !!this.lifecycle; },
        quotaChanges() {
            return this.editQuota ? groupQuotaChanges(this.editQuota.form, this.editQuota.record.kind) : {};
        },
        quotaChanged() { return Object.keys(this.quotaChanges).length > 0; },
        quotaSummary() { return quotaSummary(this.appGroup); },
        quotas() { return quotaRows(this.appGroup, this.apps); },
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
        readyText() {
            if (!this.apps.length || this.apps.some(a => !a.app)) return '—';
            return ['ready','targetReplicas'].map(k => this.apps.reduce((sum, a) => sum + a[k], 0)).join(' / ');
        },
        kinds() { return [...new Set(this.resources.map(r => r.kind))]; },
        filtered() {
            const text = this.keyword.trim().toLowerCase();
            return this.resources.filter(r => (this.filter === 'all' || (this.filter === 'apps' ? r.isApp : this.filter === r.kind))
                && [r.name, r.kind, workloadKinds[r.kind]].some(v => v?.toLowerCase().includes(text)));
        },
    },
    watch: {
        groupPath: { immediate: true, handler() {
            this.editQuota = null;
            this.failedIcon = '';
            this.appGroup = this.lifecycle = this.editInfo = this.config = this.tool = this.yamlData = null;
            this.resources = [];
            this.chartValues = undefined;
            this.keyword = '';
            this.filter = 'apps';
            this.load();
        } },
    },
    mounted() {
        window.addEventListener('w7panel-k8sinfo-change', this.refreshQuotaRole);
    },
    beforeUnmount() {
        window.removeEventListener('w7panel-k8sinfo-change', this.refreshQuotaRole);
        this.request++;
        clearTimeout(this.lifecycleTimer);
    },
    methods: {
        formatResource,
        statusColor(status) {
            if (status === '运行中') return 'success';
            if (['未就绪','未全部就绪','启动中','停用中','等待准入'].includes(status)) return 'warning';
            return 'normal';
        },
        limitsText({ app }) {
            if (!app) return '—';
            const cpu = perPod(app, 'cpu');
            const memory = perPod(app, 'memory');
            if (!cpu && !memory) return '不限制';
            return [cpu ? formatResource('cpu', cpu) : '不限制', memory ? formatResource('memory', memory) : '不限制'].join(' · ');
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
        onConfigSaved(rows) {
            const pending = () => rows.some(row => this.resources.some(r => r.id === row.id && r.app &&
                r.app.metadata.generation === row.app.metadata.generation));
            this.config = null;
            return this.load(this.lifecycle?.enabled && rows.length ? 4 : 0, pending);
        },
        async load(rechecks = 0, pending = null) {
            clearTimeout(this.lifecycleTimer);
            const id = ++this.request;
            const {namespace, groupName} = this.groupIdentity;
            this.loading = true;
            this.warning = '';
            const warnings = [];
            const optional = (promise, message) => promise.then(r => r.data).catch(() => { warnings.push(message); return null; });
            try {
                const [appGroup, release, services, microApps] = await Promise.all([
                    id === 1 && this.groupIdentity.resource ? this.groupIdentity.resource : optional(k8sproxy.get(this.groupPath, { noAlert: true }), '应用组读取失败'),
                    optional(panelApi.get('/helm/releases/' + encodeURIComponent(this.releaseName), { params: { namespace }, noAlert: true }), 'Helm 记录读取失败'),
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
                    appGroup ? loadLifecycle(k8sproxy, appGroup, this.editable) : null,
                ]);
                if (id !== this.request) return;
                if (resources.some(r => r.isApp && !r.app)) warnings.push('部分应用状态不可用，请检查权限或刷新');
                if (appGroup && this.editable && !lifecycle) {
                    warnings.push('无法确认应用来源，请检查安装声明和读取权限');
                }
                this.chartValues = release?.chart?.values;
                this.appGroup = appGroup;
                this.lifecycle = lifecycle;
                this.resources = resources;
                this.warning = warnings.join('，');
                // The installation controller applies switches and resource changes asynchronously.
                if (rechecks > 0 && (pending ? pending() : ['启动中', '停用中'].includes(this.groupStatus))) {
                    this.lifecycleTimer = setTimeout(() => {
                        if (this.request === id && !this.batching && !this.editInfo && !this.editQuota && !this.config && !this.yamlData) {
                            this.load(rechecks - 1, pending);
                        }
                    }, 2500);
                }
            } finally {
                if (id === this.request) this.loading = false;
            }
        },
        async readWorkloads(records, appGroup) {
            const group = this.groupIdentity.groupName;
            const namespace = this.namespace;
            return Promise.all(records.map(async row => {
                if (!row.isApp) return row;
                try {
                    const { data } = await k8sproxy.get(row.path, { noAlert: true });
                    const annotations = data.metadata.annotations || {};
                    const ownerNamespace = annotations['meta.helm.sh/release-namespace'];
                    const owner = data.metadata.labels?.[RESOURCE_GROUP_LABEL]
                        || getSchedulingGroup(data, ownerNamespace || row.namespace, row.kind);
                    if ((!ownerNamespace || ownerNamespace === namespace) && (!owner || owner === group)) {
                        return workloadRow(row, data, appGroup, namespace);
                    }
                } catch { /* Keep the resource visible even if its current status is unavailable. */ }
                return { ...row, app: null, status: workloadStatus(row, appGroup, namespace) };
            }));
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
            for (const { resourceRow: record } of configs) {
                const current = latest.find(row => row.id === record.id)?.app;
                if (!current || current.metadata.uid !== record.app.metadata.uid ||
                    current.metadata.generation !== record.app.metadata.generation) throw stale;
            }
        },
        configure() {
            if (!this.canConfigure || this.loading || this.batching || !this.apps.some(row => row.app)) return;
            this.config = true;
        },
        canBatch(action) {
            if (!this.editable || this.loading || this.batching || !this.appGroup) return false;
            if (action === 'restart') return this.lifecycle?.enabled !== false && this.apps.some(row => supportsBatch(row, action));
            if (!this.lifecycle) return false;
            if (this.lifecycle.kind !== 'AppGroup') return action === (this.lifecycle.enabled ? 'stop' : 'start');
            return this.apps.some(row => supportsBatch(row, action));
        },
        confirmBatch(action) {
            if (!this.canBatch(action)) return;
            clearTimeout(this.lifecycleTimer);
            const id = this.request;
            const install = action !== 'restart' && this.lifecycle.kind !== 'AppGroup' ? this.lifecycle : null;
            const name = install?.namespace ? install.namespace + '/' + install.name : install?.name;
            const targets = install ? [] : this.apps.filter(row => supportsBatch(row, action));
            const label = { start: '启动', stop: '停用', restart: '重启' }[action];
            const skipped = this.apps.length - targets.length;
            this.$modal.confirm({
                title: '全部' + label,
                okText: '确认' + label,
                content: install ? '确定' + label + '应用组 ' + this.groupIdentity.groupName + ' 吗？将由 ' + install.kind + '「' + name + '」'
                    + (action === 'stop' ? '停用所属资源，期间服务将不可访问。' : '恢复停用前的运行配置。')
                    : '确定' + label + '应用组 ' + this.groupIdentity.groupName + ' 下的 ' + targets.length + ' 个应用吗？'
                    + (skipped ? '将跳过 ' + skipped + ' 个状态不符、不可读取或不支持此操作的应用。' : '')
                    + (action === 'stop' ? '停用后服务将不可访问，启动时恢复原副本数。'
                        : action === 'restart' ? '重启期间服务可能短暂中断。' : '将按原有副本数恢复运行。'),
                onOk: async () => {
                    if (id !== this.request || !this.canBatch(action)) return;
                    this.batching = true;
                    try {
                        if (install) {
                            await setInstallEnabled(k8sproxy, install, action === 'start');
                            if (id !== this.request) return;
                            this.$message.success('已提交' + label + '操作');
                            await this.load(4);
                            return;
                        }
                        if (action === 'start') {
                            await this.checkQuotas();
                            for (const quota of this.quotas) {
                                if (quota.total == null) continue;
                                const increase = targets.reduce((sum, row) =>
                                    sum + perPod(row.app, quota.key) * row.targetReplicas, 0);
                                const after = Math.max(quota.computed, quota.used) + increase;
                                if (!Number.isFinite(after)) throw new Error('无法确认可用配额，请刷新后再试');
                                if (after > quota.total + 1e-9) throw new Error('启动后' + quota.name + '将超出配额');
                            }
                        }
                        const results = await Promise.allSettled(targets.map(row => patchWorkload(k8sproxy, row, batchPatch(row, action))));
                        if (id !== this.request) return;
                        const failed = targets.filter((_, i) => results[i].status === 'rejected');
                        if (failed.length) this.$message.error(label + '失败：' + failed.map(row => row.name).join('、'));
                        else this.$message.success('已提交' + label + '操作');
                        await this.load();
                    } catch (error) {
                        if (id !== this.request) return;
                        if (install && [404,409,422].includes(error.response?.status)) {
                            this.$message.error(install.kind + ' 已变化，请核对刷新后的状态再操作');
                            await this.load();
                            return;
                        }
                        if (install && error.response?.status === 403) {
                            this.$message.error('没有修改 ' + install.kind + ' 的权限');
                            return;
                        }
                        this.$message.error(error.response?.data?.message || error.message || '操作失败');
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
.overview { padding: 20px; container-type: inline-size; }
.summary { display: grid; grid-template-columns: 1fr 1px 1fr; gap: 40px; margin-bottom: 24px; color: var(--color-text-1); }
.summary::before { content: ''; grid-column: 2; grid-row: 1; background: var(--color-border-2); }
section { min-width: 0; }
header,.batch,.toolbar,.ready,.actions { display: flex; align-items: center; gap: 12px; }
header { min-height: 28px; }
h3 { margin: 0; font-size: 18px; font-weight: 500; }
.hint { margin-left: auto; }
.quota-card { display: flex; flex-direction: column; }
.ready { margin-top: auto; flex: 0 0 48px; box-sizing: border-box; border-top: 1px solid var(--color-border-2); font-size: 14px; gap: 20px; }
dt, .ready { color: var(--color-text-2); }
.ready b { white-space: nowrap; color: var(--color-text-1); }
.app-info { display: flex; align-items: flex-start; gap: 24px; margin-top: 20px; }
.app-icon { width: 64px; height: 64px; flex: none; object-fit: contain; border-radius: 10%; }
.fallback-icon { display: grid; place-items: center; background: var(--color-fill-2); color: var(--color-text-3); font-size: 32px; }
dl { display: grid; grid-template-columns: 6em minmax(0,1fr); grid-auto-rows: minmax(32px,auto); align-items: center; gap: 20px 16px; margin: 0; font-size: 14px; line-height: 22px; }
.quota-grid { margin: 20px 0; }
.info-grid { flex: 1; min-width: 0; }
dd { min-width: 0; margin: 0; overflow-wrap: anywhere; }
dd :deep(.arco-typography) { margin: 0; color: inherit; font: inherit; }
.batch { flex-wrap: wrap; gap: 20px; margin: 10px 0 40px; }
.toolbar { margin-bottom: 16px; gap: 8px; }
.toolbar :deep(.arco-select) { width: 160px; max-width: 40%; }
.toolbar :deep(.arco-input-wrapper) { max-width: 240px; min-width: 0; margin-left: auto; }
.resource-name,.actions button { background: transparent; border: 0; font: inherit; padding: 0; color: rgb(var(--primary-6)); cursor: pointer; }
.resource-name { overflow-wrap: anywhere; text-align: left; }
.actions { gap: 4px; }
.actions .opt-icon + .opt-icon { margin-left: 0; }
.actions button:disabled { cursor: not-allowed; opacity: .45; }
small { display: block; margin-top: 4px; font-size: 12px; color: var(--color-text-3); }
@container (max-width: 700px) {
    .batch { gap: 12px; margin-bottom: 24px; }
    .summary { grid-template-columns: minmax(0,1fr); gap: 20px; }
    dl { grid-template-columns: 4em minmax(0,1fr); }
    .summary::before { grid-column: 1; grid-row: 2; height: 1px; }
    .app-info { gap: 12px; }
    .app-icon { width: 44px; height: 44px; }
    header { flex-wrap: wrap; }
}
</style>
