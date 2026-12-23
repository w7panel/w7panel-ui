<template>
    <div class="overview">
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
                    <div v-for="item in quotaSummary" :key="item.key">
                        <dt>{{ item.name }}</dt>
                        <dd v-if="!appGroup" class="quota-empty">—</dd>
                        <dd v-else-if="item.total == null" class="quota-empty">未配置</dd>
                        <dd v-else>{{ formatResource(item.key, item.total) }}</dd>
                    </div>
                </dl>
                <div class="ready">
                    <span>应用　<b>{{ apps.filter(a => a.status === '运行中').length }} / {{ apps.length }}</b></span>
                    <span title="停用的应用按启动时将恢复的副本数统计">就绪副本　<b>{{ readyText }}</b></span>
                </div>
            </section>
            <section>
                <header>
                    <h3>基础信息</h3>
                    <a-button v-if="editable && appGroup" class="hint" type="text" size="small" @click="openInfo">
                        <template #icon><icon-edit /></template>编辑
                    </a-button>
                </header>
                <dl class="info-grid">
                    <template v-for="(value, label) in info" :key="label">
                        <dt>{{ label }}</dt><dd><a-typography-text :ellipsis="{ rows: 1, showTooltip: true }">{{ value || '—' }}</a-typography-text></dd>
                    </template>
                </dl>
            </section>
        </div>
        <a-alert v-if="warning" class="mt-10" type="warning">{{ warning }}</a-alert>
        <div v-if="editable" class="batch">
            <a-button :type="groupStatus === '已停用' ? 'secondary' : 'primary'" :disabled="!canBatch('restart')" @click="confirmBatch('restart')"><template #icon><icon-refresh /></template>全部重启</a-button>
            <a-button v-if="canBatch('start')" :type="groupStatus === '已停用' ? 'primary' : 'secondary'" @click="confirmBatch('start')"><template #icon><icon-play-arrow /></template>全部启动</a-button>
            <a-button v-if="canBatch('stop')" @click="confirmBatch('stop')"><template #icon><icon-poweroff /></template>全部停用</a-button>
        </div>
        <a-tabs v-model:active-key="tab" class="helm-detail-tabs">
            <a-tab-pane key="resources" title="Resources">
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
                        <a-table-column title="操作" :width="224" fixed="right">
                            <template #cell="{record}">
                                <div class="actions">
                                    <template v-if="record.app">
                                        <template v-if="canConfigure">
                                            <a-tooltip content="应用配置"><button class="opt-icon" aria-label="应用配置" @click="configure(record)"><icon-settings /></button></a-tooltip>
                                            <a-tooltip content="资源配置"><button class="opt-icon" aria-label="资源配置" @click="configure(record, true)"><icon-dashboard /></button></a-tooltip>
                                        </template>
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
            </a-tab-pane>
            <a-tab-pane key="manifests" title="Manifests">
                <div ref="manifest"></div>
            </a-tab-pane>
            <a-tab-pane key="notes" title="Notes">
                <pre class="helm-notes">{{ release.info?.notes || '暂无说明' }}</pre>
            </a-tab-pane>
        </a-tabs>
        <a-modal v-if="editQuota && canEditQuota" visible title="编辑资源配额" width="min(460px, 96vw)"
            :mask-closable="false" :closable="!editQuota.saving" :esc-to-close="!editQuota.saving"
            :cancel-button-props="{disabled: editQuota.saving}" :ok-loading="editQuota.saving"
            :ok-button-props="{disabled: !quotaChanged || editQuota.stale}" :on-before-ok="saveQuota" @cancel="editQuota=null">
            <div class="quota-form">
                <div v-for="field in editQuota.fields" :key="field.key" class="quota-field">
                    <span>{{ field.name }}</span>
                    <a-input v-model="field.value" :input-attrs="{'aria-label': field.name, inputmode: 'decimal'}" placeholder="不限制" allow-clear
                        :disabled="editQuota.saving || editQuota.stale" :error="!!quotaChanges.errors[field.key]">
                        <template #append>
                            <a-select v-if="field.unit === 'GB' || field.unit === 'MB'" :model-value="field.unit"
                                @change="changeMemoryUnit(field, $event)"
                                :aria-label="field.name + '单位'" class="quota-unit" :bordered="false"
                                :disabled="editQuota.saving || editQuota.stale" :options="['MB','GB']" />
                            <template v-else>{{ field.unit }}</template>
                        </template>
                    </a-input>
                    <small aria-live="polite">{{ quotaChanges.errors[field.key] }}</small>
                </div>
                <span class="quota-help">配额由整个应用组共享，留空或填 0 取消限制。</span>
                <a-alert v-if="editQuota.error" type="error" class="mt-10">{{ editQuota.error }}</a-alert>
            </div>
        </a-modal>
        <a-modal v-if="editInfo" visible title="编辑应用信息" :on-before-ok="saveInfo" @cancel="editInfo=null">
            <a-form :model="editInfo">
                <a-form-item label="名称"><a-input v-model="editInfo.name" /></a-form-item>
                <a-form-item label="标题"><a-input v-model="editInfo.title" /></a-form-item>
                <a-form-item label="描述"><a-input v-model="editInfo.description" /></a-form-item>
                <a-form-item label="图标"><a-input v-model="editInfo.icon" /></a-form-item>
            </a-form>
        </a-modal>
        <workload-config v-if="config" :row="config.record" :group="appGroup" :chart="release.chart?.values"
            :resources="config.resources" :apps="apps" :check-quotas="checkQuotas"
            @close="config=null" @saved="onConfigSaved" />
        <a-modal v-if="tool" visible :title="tool.record.name + (tool.view==='terminal' ? ' · 命令行' : ' · 日志')"
            :footer="false" width="min(1080px,96vw)" :mask-closable="false" @cancel="tool=null">
            <site-panel style="height:65vh" :workload="tool.record.app" :tool="tool.view" />
        </a-modal>
        <yaml-drawer v-if="debug && yamlData" :show="true" :title="yamlData.title" :data="yamlData.data" @submit="yamlData.submit" @cancel="yamlData=null" />
    </div>
</template>

<script>
import { markRaw, defineAsyncComponent } from 'vue';
import { panelApi, k8sproxy } from '@/utils/api';
import { basicSetup, EditorView } from 'codemirror';
import { yaml } from '@codemirror/lang-yaml';
import jsyaml from 'js-yaml';
import yamlDrawer from '@/components/yaml-drawer.vue';
import WorkloadConfig from './workload-config.vue';
import { getUserInfo, getPermission, getWebshell, getFileEditor, getK8sinfo } from '@/utils/auth';
import { RESOURCE_GROUP_LABEL } from '@/utils/w7panel-resource';
import { appGroupRuntimeStatus, getAppGroupTitle, getAppGroupApi, getSchedulingGroup, logicalGroupName, helmReleaseName } from '@/utils/appgroup';
import { collectResources, workloadRow, workloadStatus, workloadKinds, quotaSummary, quotaRows, formatResource, perPod,
    groupQuotaFields, groupQuotaChanges, saveGroupQuotas, changeMemoryUnit,
    loadLifecycle, setInstallEnabled, supportsBatch, batchPatch, patchWorkload } from '@/utils/app-overview.mjs';

export default {
    props: {groupIdentity: {type: Object, required: true}},
    emits: ['group-info-saved'],
    components: { yamlDrawer, WorkloadConfig, SitePanel: defineAsyncComponent(() => import('./site-panel.vue')) },
    data() {
        return {
            tab: 'resources', resources: [], keyword: '', filter: 'apps', workloadKinds,
            loading: false, batching: false, warning: '', request: 0, apis: {}, editor: null,
            release: {}, appGroup: null, lifecycle: null, editInfo: null, config: null, tool: null, yamlData: null,
            editQuota: null, isFounder: getK8sinfo()?.['w7.cc/role'] === 'founder',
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
        info() {
            const { info, addon, install, identifie } = this.appGroup?.spec || {};
            const version = this.appGroup?.status?.install?.version;
            const meta = this.release.chart?.metadata;
            return {
                应用标题: getAppGroupTitle(this.appGroup) || meta?.name || this.groupIdentity.groupName,
                当前版本: version,
                ...(install?.version && install.version !== version ? { 目标版本: install.version } : {}),
                ...(addon ? { 制品名称: addon.title } : {}),
                制品标识: addon?.name || identifie || meta?.name,
                ...(addon?.repoUrl ? { 制品库: addon.repoUrl } : {}),
                命名空间: this.namespace,
                描述: info?.description ?? addon?.description ?? meta?.description,
            };
        },
        apps() { return this.resources.filter(r => r.isApp); },
        canConfigure() { return !!this.editable && !!this.appGroup && !!this.lifecycle?.configurable; },
        canEditQuota() { return this.isFounder && !!this.editable && !!this.appGroup && !!this.lifecycle; },
        quotaChanges() { return groupQuotaChanges(this.editQuota?.fields || []); },
        quotaChanged() {
            return Object.keys(this.quotaChanges.resources).length > 0 && !Object.keys(this.quotaChanges.errors).length;
        },
        quotaSummary() { return quotaSummary(this.appGroup, this.lifecycle?.quotaResources); },
        quotas() { return quotaRows(this.appGroup, this.apps, this.lifecycle?.quotaResources); },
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
            this.appGroup = this.lifecycle = this.editInfo = this.config = this.tool = this.yamlData = null;
            this.resources = [];
            this.release = {};
            this.tab = 'resources';
            this.keyword = '';
            this.filter = 'apps';
            this.load();
        } },
        tab() { this.$nextTick(this.updateEditor); },
    },
    mounted() {
        window.addEventListener('w7panel-k8sinfo-change', this.refreshQuotaRole);
    },
    beforeUnmount() {
        window.removeEventListener('w7panel-k8sinfo-change', this.refreshQuotaRole);
        this.request++;
        clearTimeout(this.lifecycleTimer);
        this.editor?.destroy();
    },
    methods: {
        formatResource,
        changeMemoryUnit,
        statusColor(status) {
            if (status === '运行中') return 'success';
            if (['未就绪','未全部就绪','启动中','停用中'].includes(status)) return 'warning';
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
                record: this.lifecycle, fields: groupQuotaFields(this.appGroup, this.lifecycle.quotaResources),
                saving: false, stale: false, error: '',
            };
        },
        async saveQuota() {
            this.refreshQuotaRole();
            const edit = this.editQuota;
            if (!this.canEditQuota || !edit || edit.saving || edit.stale || !this.quotaChanged) return false;
            edit.saving = true;
            edit.error = '';
            try {
                await saveGroupQuotas(k8sproxy, edit.record, edit.fields);
                if (this.editQuota === edit) {
                    this.editQuota = null;
                    this.$message.success('资源配额已保存到 ' + edit.record.kind);
                    this.load();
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
            this.editInfo = { ...this.appGroup.spec.info };
        },
        async saveInfo() {
            const group = this.appGroup;
            const id = this.request;
            const res = await k8sproxy.patch(this.groupPath, {
                metadata: { resourceVersion: group.metadata.resourceVersion, uid: group.metadata.uid },
                spec: { info: this.editInfo },
            }, { headers: { 'Content-Type': 'application/merge-patch+json' } });
            if (id === this.request && this.appGroup === group) {
                this.appGroup = res.data;
                this.editInfo = null;
                this.$emit('group-info-saved', res.data);
                this.$message.success('应用信息已更新');
            }
            return true;
        },
        updateEditor() {
            if (this.tab !== 'manifests' || !this.$refs.manifest) return;
            const doc = this.release.manifest || '';
            if (!this.editor || this.editor.dom.parentNode !== this.$refs.manifest) {
                this.editor?.destroy();
                this.editor = markRaw(new EditorView({ doc, parent: this.$refs.manifest,
                    extensions: [basicSetup, yaml(), EditorView.editable.of(false)] }));
            } else {
                this.editor.dispatch({ changes: { from: 0, to: this.editor.state.doc.length, insert: doc } });
            }
        },
        onConfigSaved() {
            const pending = this.config.resources && this.lifecycle?.enabled ? this.config.record : null;
            this.config = null;
            return this.load(pending ? 4 : 0, pending);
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
                this.release = release || {};
                this.appGroup = appGroup;
                this.lifecycle = lifecycle;
                this.resources = resources;
                this.warning = warnings.join('，');
                this.updateEditor();
                // The installation controller applies switches and resource changes asynchronously.
                const waiting = pending
                    ? resources.some(r => r.id === pending.id && r.app && r.app.metadata.generation === pending.app.metadata.generation)
                    : ['启动中', '停用中'].includes(this.groupStatus);
                if (rechecks > 0 && waiting) {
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
        async checkQuotas(config) {
            // Other workloads may have consumed quota while the dialog was open.
            const id = this.request;
            const { data } = await k8sproxy.get(this.groupPath, { noAlert: true });
            const stale = new Error('应用组配额或工作负载已变化，请刷新后重试');
            if (id !== this.request || data.metadata.uid !== this.appGroup.metadata.uid) throw stale;
            const fresh = collectResources([], data, [], this.namespace);
            if (fresh.some(r => !this.apps.some(app => app.id === r.id))) throw stale;
            const [latest, install] = await Promise.all([
                this.readWorkloads(this.apps, data),
                config || this.lifecycle?.quotaResources ? loadLifecycle(k8sproxy, data, this.editable) : null,
            ]);
            if (id !== this.request || (config && (!install?.configurable || install.uid !== config.uid))) throw stale;
            if (!config && this.lifecycle?.quotaResources && install?.uid !== this.lifecycle.uid) throw stale;
            const quotas = quotaRows(data, latest, install?.quotaResources);
            if (JSON.stringify(quotas) !== JSON.stringify(config?.quotas ?? this.quotas)) throw stale;
            if (config) {
                const record = config.resourceRow;
                const current = latest.find(row => row.id === record.id)?.app;
                if (!current || current.metadata.uid !== record.app.metadata.uid ||
                    current.metadata.generation !== record.app.metadata.generation ||
                    data.metadata.annotations?.['w7panel.com/addon-record'] !== this.appGroup.metadata.annotations?.['w7panel.com/addon-record']) throw stale;
            }
        },
        configure(record, resources = false) {
            if (!this.canConfigure || !record.app) return;
            if (this.loading || this.batching) {
                this.$message.warning('请先刷新应用组数据');
                return;
            }
            this.config = { record, resources };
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
.summary { display: grid; grid-template-columns: 1.06fr 1fr; gap: 20px; margin-bottom: 18px; }
section { min-width: 0; border: 1px solid var(--color-border-2); border-radius: 8px; padding: 18px 20px; }
header,.batch,.toolbar,.ready,.actions { display: flex; align-items: center; gap: 12px; }
header { min-height: 28px; }
h3 { margin: 0; font-size: 16px; font-weight: 600; }
.hint { margin-left: auto; font-size: 13px; }
dt,small { color: var(--color-text-3); }
.quota-card { display: flex; flex-direction: column; padding-bottom: 0; }
.quota-field { display: grid; grid-template-columns: 84px minmax(0,1fr); align-items: center; }
.quota-field small { grid-column: 2; margin: 0; min-height: 20px; line-height: 20px; color: rgb(var(--danger-6)); }
.quota-unit { width: 72px; margin: 0 -12px; }
.quota-help { color: var(--color-text-3); font-size: 13px; }
.quota-grid { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 20px 24px; margin: 20px 0; overflow-wrap: anywhere; }
.quota-grid dt { font-size: 13px; }
.quota-grid dd { font-size: 18px; font-weight: 600; margin-top: 6px; line-height: 24px; }
.quota-grid .quota-empty { font-size: 14px; font-weight: 400; color: var(--color-text-3); }
.ready { margin-top: auto; flex: 0 0 48px; box-sizing: border-box; border-top: 1px solid var(--color-border-2); font-size: 13px; line-height: 18px; gap: 20px; }
.ready b { white-space: nowrap; }
dl { display: grid; grid-template-columns: 72px minmax(0,1fr); gap: 10px 12px; margin: 16px 0 0; }
.info-grid { align-items: baseline; }
dd { min-width: 0; margin: 0; }
dd :deep(.arco-typography) { margin: 0; }
.batch { flex-wrap: wrap; margin: 16px 0; }
.toolbar { margin-bottom: 16px; gap: 8px; }
.toolbar :deep(.arco-select) { width: 160px; max-width: 40%; }
.toolbar :deep(.arco-input-wrapper) { max-width: 240px; min-width: 0; margin-left: auto; }
.resource-name,.actions button { background: transparent; border: 0; font: inherit; padding: 0; color: rgb(var(--primary-6)); cursor: pointer; }
.resource-name { overflow-wrap: anywhere; text-align: left; }
.actions { gap: 4px; }
.actions .opt-icon + .opt-icon { margin-left: 0; }
.actions button:disabled { cursor: not-allowed; opacity: .45; }
small { display: block; margin-top: 4px; font-size: 12px; }
.helm-notes { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.6; }
@container (max-width: 700px) {
    .summary { grid-template-columns: minmax(0,1fr); gap: 12px; }
    section { padding: 14px; }
    header { flex-wrap: wrap; }
}
</style>
