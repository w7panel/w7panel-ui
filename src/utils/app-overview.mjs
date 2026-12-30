import { quotaFields, quotaKeys, createQuotaForm, buildQuotaLimits, quantity, rootfsDisk } from './resource-quota.mjs';
import { applyPodResources, resourceError } from './workload-resources.mjs';
import { installParamDefaults } from './app-install-params.ts';
import { resourceParamError, resourceParamValue } from './app-install-resources.ts';
import { installedModule, nativeChanges, storageTemplate } from './installed-module.mjs';
import { GROUP_NAMESPACE_LABEL, appGroupRuntimeStatus, getAppGroupApi, clusterGroupName } from './appgroup.ts';

export { quantity };

export const workloadKinds = {
    Deployment: '无状态应用', StatefulSet: '有状态应用', DaemonSet: '守护进程应用',
};
const gpu = 'nvidia.com/gpu';
const ingress = 'ingress-bandwidth';
const egress = 'egress-bandwidth';
const diskVolume = app => app.spec.template.metadata?.annotations?.['sysrunc.io/rootfs-disk-volume'];
const names = { cpu: 'CPU', memory: '内存', [gpu]: 'GPU', [ingress]: '带宽',
    [egress]: '带宽', pods: '副本', [rootfsDisk]: '系统盘' };
const desiredKey = 'w7panel.com/desired-replicas';
const pausedKey = 'w7panel.com/replicas-before-stop';
const MB = 1024 ** 2;
const isBandwidth = key => key === ingress || key === egress;

export function displayUnit(key, value) {
    if (key === 'memory' || key === rootfsDisk) {
        return value >= 1024 * MB ? ['GB', 1024 * MB] : ['MB', MB];
    }
    if (isBandwidth(key)) return ['Mbps', 1e6];
    return [key === 'cpu' ? '核' : '个', 1];
}

export function formatResource(key, value) {
    if (!Number.isFinite(value)) return '-';
    const [unit, factor] = displayUnit(key, value);
    const number = value / factor;
    const text = number > 0 && number < 0.001 ? '<0.001' : Number(number.toFixed(3));
    return text + ' ' + unit;
}

export function formatQuotaValue(key, value) {
    return formatResource(key, value).replace(/([GM])B$/, '$1i');
}

export function collectResources(manifest, group, services, namespace, microApps = []) {
    const rows = new Map();
    const runtime = group?.status?.runtime?.items || [];
    function add({ apiVersion, kind, metadata }, member) {
        const name = metadata?.name;
        if (!name || !kind || !apiVersion) return;
        const isApp = apiVersion === 'apps/v1' && Object.hasOwn(workloadKinds, kind);
        // An unqualified Helm entry must not create a second, local target for a remote workload.
        if (isApp && !metadata.namespace && runtime.some(item =>
            item.name === name && item.kind?.toLowerCase() === kind.toLowerCase())) return;
        const ns = metadata.namespace || namespace;
        const id = [apiVersion, kind, ns, name].join('/');
        const path = isApp ? '/apis/apps/v1/namespaces/' + encodeURIComponent(ns) + '/'
            + kind.toLowerCase() + 's/' + encodeURIComponent(name) : '';
        rows.set(id, { id, name, namespace: ns, api: apiVersion, kind, isApp, path, uid: metadata.uid, member });
    }
    // Helm keeps a snapshot. Services and MicroApps must still belong to this group.
    function addManifest(resource) {
        if (!resource || resource.kind === 'Service' || resource.kind === 'MicroApp') return;
        if (resource.kind === 'List') resource.items?.forEach(addManifest);
        else add(resource);
    }
    manifest.forEach(addManifest);
    for (const item of runtime) {
        const kind = Object.keys(workloadKinds).find(k => k.toLowerCase() === item.kind?.toLowerCase());
        if (kind) add({ kind, apiVersion: 'apps/v1', metadata: { name: item.name, namespace: item.namespace || namespace } }, item);
    }
    services.forEach(service => add({ metadata: service.metadata, kind: 'Service', apiVersion: 'v1' }));
    microApps.forEach(item => add({ metadata: item.metadata, kind: 'MicroApp', apiVersion: 'w7panel.com/v1alpha1' }));
    return [...rows.values()].sort((a, b) => Number(b.isApp) - Number(a.isApp));
}

function containerTotal(containers, key) {
    return containers.reduce((sum, c) => sum + quantity(c.resources?.limits?.[key]), 0);
}

export function perPod(app, key) {
    const template = app.spec.template;
    if (isBandwidth(key)) return quantity(template.metadata?.annotations?.['kubernetes.io/' + key]);
    if (key === 'pods') return 1;
    if (key === rootfsDisk) return quantity(template.metadata?.annotations?.['sysrunc.io/rootfs-disk-size']);
    // A pod-level CPU or memory limit already covers all of its containers.
    const shared = template.spec.resources?.limits?.[key];
    if ((key === 'cpu' || key === 'memory') && shared != null) return quantity(shared);
    return containerTotal(template.spec.containers, key) + containerTotal(template.spec.initContainers || [], key);
}

export function workloadStatus(row, group, namespace = group?.metadata?.labels?.[GROUP_NAMESPACE_LABEL] || 'default') {
    const item = group?.status?.runtime?.items?.find(item => item.name === row.name
        && item.kind?.toLowerCase() === row.kind.toLowerCase()
        && (item.namespace || namespace) === row.namespace);
    return item ? ['已停用', '运行中', '未就绪'][appGroupRuntimeStatus(item)] : '未知';
}

export function workloadRow(row, app, group, namespace) {
    const daemon = row.kind === 'DaemonSet';
    const admission = group?.status?.scheduling?.items?.find(item => item.uid && item.uid === app.metadata.uid && item.name === row.name);
    const desired = app.metadata.annotations?.[desiredKey] ?? admission?.desiredReplicas;
    const suspended = admission?.phase === 'Suspended' || !!app.metadata.annotations?.['addon.w7panel.com/resume'];
    const target = Number(desired ?? (daemon ? app.status?.desiredNumberScheduled ?? 0 : app.spec.replicas ?? 1));
    const replicas = suspended ? 0 : target;
    const ready = (daemon ? app.status?.numberReady : app.status?.readyReplicas) || 0;
    const stopped = suspended || (!daemon && replicas === 0);
    // 用户也可以自行配置空 term，只有面板保存了原始条件时才属于准入等待。
    const terms = app.spec.template?.spec?.affinity?.nodeAffinity?.requiredDuringSchedulingIgnoredDuringExecution?.nodeSelectorTerms;
    const waiting = daemon && !suspended && app.metadata.annotations?.['w7panel.com/daemon-admission']
        && terms?.length === 1 && !terms[0].matchFields?.length && !terms[0].matchExpressions?.length;
    const status = waiting ? '等待准入' : workloadStatus(row, group, namespace);
    const saved = Number(app.metadata.annotations?.[pausedKey]);
    const targetReplicas = stopped && !suspended ? (Number.isInteger(saved) && saved > 0 ? saved : 1) : target;
    return { ...row, app, replicas, targetReplicas, ready, stopped, status, daemon, admission, suspended };
}

// AppGroup is authoritative for effective quotas, including while Install changes are pending.
function configuredLimits(group) {
    const limits = group?.spec?.scheduling?.resourceLimits;
    const active = new Map();
    for (const key of limits?.coveredResources || []) {
        const total = quantity(limits.resources?.[key]);
        // Missing and zero quotas both mean unlimited. Keep invalid quantities detectable.
        active.set(key, total === 0 ? null : total);
    }
    const keys = new Set(['cpu', 'memory', gpu, egress, ingress, ...active.keys()]);
    return Array.from(keys, key => {
        return { key, name: names[key] || key, total: active.get(key) ?? null };
    });
}

// Keep the five visible quota fields separate from scheduling and per-pod limits.
export function quotaSummary(group) {
    const totals = new Map(configuredLimits(group).map(row => [row.key, row.total]));
    const down = totals.get(ingress);
    return quotaFields.flatMap(({ key, label }) => {
        const total = totals.get(key) ?? null;
        if (key === egress && total !== down) {
            return [{ key, name: '上行带宽', total }, { key: ingress, name: '下行带宽', total: down }];
        }
        return [{ key, name: label, total }];
    });
}

// 用量只保存在当前视图，不能混入 YAML 编辑或 AppGroup 提交对象。
export function observeGroupUsage(panel, namespace, name, update, repeat = false) {
    const path = '/namespaces/' + encodeURIComponent(namespace) + '/appgroups/' + encodeURIComponent(name) + '/usage';
    let timer, request;
    function pause() {
        clearTimeout(timer);
        request?.abort();
    }
    async function refresh() {
        pause();
        if (document.hidden) return;
        request = new AbortController();
        const { signal } = request;
        try {
            const { data } = await panel.get(path, { signal, noAlert: true });
            if (!signal.aborted) update(data || {});
        } catch {
            if (!signal.aborted) update({});
        } finally {
            if (repeat && !signal.aborted) timer = setTimeout(refresh, 10000);
        }
    }
    document.addEventListener('visibilitychange', refresh);
    refresh();
    return () => {
        document.removeEventListener('visibilitychange', refresh);
        pause();
    };
}

// 实际用量与准入校验使用的分配量分开，未上报时不将分配量当作实测值。
export function quotaUsage(group, summary = quotaSummary(group), measured = {}) {
    const resources = group?.status?.scheduling?.resources;
    const used = key => measured[key] ?? (key === 'pods' ? resources?.allocated?.pods : undefined);
    const split = !summary.some(row => row.key === ingress) && (quantity(used(egress)) !== quantity(used(ingress))
        || (used(egress) == null) !== (used(ingress) == null));
    const rows = summary.flatMap(row => split && row.key === egress
        ? [{ ...row, name: '上行带宽' }, { ...row, key: ingress, name: '下行带宽' }] : [row]);
    return rows.map(row => {
        const value = used(row.key);
        const amount = value == null ? NaN : quantity(value);
        const ratio = row.total > 0 && Number.isFinite(amount) ? amount / row.total : null;
        return { ...row, used: amount, ratio };
    });
}

export function workloadLimitsText({ app, targetReplicas }) {
    if (!app) return '-';
    const cpu = perPod(app, 'cpu');
    const memory = perPod(app, 'memory');
    if (!Number.isFinite(cpu) || !Number.isFinite(memory)) return '-';
    if (!cpu && !memory) return '不限制';
    const compact = (value, unit) => Number(value.toPrecision(8)) + unit;
    const pair = count => {
        const bytes = memory * count;
        const size = bytes >= 1024 * MB ? compact(bytes / (1024 * MB), 'Gi') : compact(bytes / MB, 'Mi');
        return [cpu ? compact(cpu * count, 'C') : '不限制', memory ? size : '不限制'].join('/');
    };
    const count = targetReplicas ?? app.spec.replicas ?? 1;
    return pair(1) + ' * ' + count + ' = ' + pair(count);
}

// 只更新 Pod 表单中变化的字段。合并补丁用 null 清除原值，保留容器和其他资源声明。
export function podResourcePatch(row, form, quotas) {
    const error = resourceError(form);
    if (error) throw new Error(error);
    const original = row.app.spec.template;
    const next = JSON.parse(JSON.stringify(original));
    applyPodResources(next, form);
    const changes = (before, after) => {
        const result = {};
        for (const key of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
            const a = before?.[key], b = after?.[key];
            if (a === b || (a != null && b != null && quantity(a) === quantity(b))) continue;
            result[key] = b ?? null;
        }
        return result;
    };
    const template = {};
    for (const kind of ['requests', 'limits']) {
        const diff = changes(original.spec.resources?.[kind], next.spec.resources?.[kind]);
        if (!Object.keys(diff).length) continue;
        template.spec ??= { resources: {} };
        template.spec.resources[kind] = diff;
    }
    const annotations = changes(original.metadata?.annotations, next.metadata?.annotations);
    if (Object.keys(annotations).length) template.metadata = { annotations };
    if (!Object.keys(template).length) return null;
    for (const quota of quotas) {
        if (quota.total == null) continue;
        const current = perPod(row.app, quota.key);
        const value = perPod({ spec: { template: next } }, quota.key);
        if (value === current) continue;
        if (!(value > 0)) throw new Error('请设置大于 0 的' + quota.name + '限制');
        const shared = quota.key === rootfsDisk && diskVolume(row.app);
        if (shared && value < current) continue;
        const after = shared
            ? quotaAfterStart(quota, [{ ...row, app: { spec: { template: next } } }])
            : Math.max(0, quota.computed - current * row.replicas,
                quota.allocated - current * admittedReplicas(row)) + value * row.targetReplicas;
        if (!Number.isFinite(after)) throw new Error('无法确认资源用量，请刷新后重试');
        if (after > quota.total + 1e-9) throw new Error(quota.name + '将超出配额');
    }
    return { spec: { template } };
}

export function groupQuotaForm(group, kind) {
    const limits = group.spec?.scheduling?.resourceLimits || {};
    const resources = { ...limits.resources };
    const coveredResources = (limits.coveredResources || []).filter(key =>
        !quotaKeys.includes(key) || quantity(resources[key]) !== 0);
    // Install has no independent enable flags. Zero clears the value on reconciliation.
    for (const key of quotaKeys) {
        if (quantity(resources[key]) === 0 || (kind !== 'AppGroup' && !coveredResources.includes(key))) {
            delete resources[key];
        }
    }
    const initial = { coveredResources, resources };
    return { initial, ...createQuotaForm(initial) };
}

export function groupQuotaChanges(form, kind) {
    const { initial } = form;
    const next = buildQuotaLimits(form, initial);
    if (next.error) return next;
    const resources = {};
    const direct = kind === 'AppGroup';
    for (const key of quotaKeys) {
        const enabled = next.coveredResources.includes(key);
        const previouslyEnabled = initial.coveredResources.includes(key);
        if (!direct && !enabled) {
            if (previouslyEnabled) resources[key] = '0';
        } else if (next.resources[key] !== initial.resources[key]) {
            resources[key] = next.resources[key] ?? null;
        }
    }
    const changes = {};
    if (Object.keys(resources).length) changes.resources = resources;
    if (direct && quotaKeys.some(key => initial.coveredResources.includes(key) !== next.coveredResources.includes(key))) {
        changes.coveredResources = next.coveredResources;
    }
    return changes;
}

export async function saveGroupQuotas(client, record, form) {
    if (!['Install', 'BootstrapInstall', 'AppGroup'].includes(record?.kind) ||
        !record.path || !record.uid || !record.resourceVersion) throw new Error('请刷新后确认配额来源');
    const resourceLimits = groupQuotaChanges(form, record.kind);
    if (resourceLimits.error) throw new Error(resourceLimits.error);
    if (!Object.keys(resourceLimits).length) return;
    const scheduling = { resourceLimits };
    if (record.kind === 'AppGroup' && !record.scheduling) {
        scheduling.placementStrategy = record.defaultPlacement || 'spread';
        scheduling.queueingStrategy = 'BestEffortFIFO';
    }
    const response = await client.patch(record.path, {
        metadata: { uid: record.uid, resourceVersion: record.resourceVersion },
        spec: { scheduling },
    }, { headers: { 'Content-Type': 'application/merge-patch+json' }, params: { fieldValidation: 'Strict' }, noAlert: true });
    if (!response?.data) throw new Error('未收到配额保存结果，请刷新后核对');
    if (record.kind !== 'AppGroup') {
        const { resources } = resourceLimits;
        const saved = response.data.spec?.scheduling?.resourceLimits?.resources;
        if (Object.keys(resources).some(key => saved?.[key] == null || quantity(saved[key]) !== quantity(resources[key]))) {
            throw new Error('配额未保存，请检查 ' + record.kind + ' CRD 是否已更新');
        }
    }
    return response;
}

// 共享盘按卷名只计最大声明。扩容和批量启动只增加超出已有声明的部分。
function diskDemand(rows, replicas, baseline) {
    const volumes = new Map(baseline);
    let amount = 0;
    for (const row of rows) {
        if (!row.app) return { amount: NaN };
        const count = replicas(row);
        if (count === 0) continue;
        const size = perPod(row.app, rootfsDisk);
        const name = diskVolume(row.app);
        if (!name) {
            amount += size * count;
            continue;
        }
        const previous = volumes.get(name) ?? 0;
        amount += Math.max(0, size - previous);
        volumes.set(name, Math.max(previous, size));
    }
    return { amount, volumes: [...volumes].sort(([a], [b]) => a.localeCompare(b)) };
}

export function quotaAfterStart(quota, targets) {
    const count = row => row.targetReplicas;
    if (quota.key === rootfsDisk) {
        return Math.max(quota.computed + diskDemand(targets, count, quota.volumes).amount,
            quota.allocated + diskDemand(targets, count, quota.admittedVolumes).amount);
    }
    const increase = targets.reduce((sum, row) => sum + perPod(row.app, quota.key) * count(row), 0);
    return Math.max(quota.computed, quota.allocated) + increase;
}

// Keep workload and scheduling calculations separate for validation on edit and start.
export function quotaRows(group, apps) {
    const declared = group?.status?.scheduling?.resources?.allocated;
    // 界面合并显示，准入仍要分别核对两个方向的分配量和配额。
    return configuredLimits(group).map(limit => {
        const { key } = limit;
        if (key === rootfsDisk) {
            const desired = diskDemand(apps, row => row.replicas);
            const admitted = diskDemand(apps, admittedReplicas);
            return { ...limit, computed: desired.amount, volumes: desired.volumes, admittedVolumes: admitted.volumes,
                allocated: declared?.[key] != null ? quantity(declared[key]) : admitted.amount };
        }
        const sum = replicas => apps.reduce((n, row) => n + (row.app ? perPod(row.app, key) * replicas(row) : NaN), 0);
        const computed = sum(row => row.replicas);
        const allocated = declared?.[key] != null ? quantity(declared[key]) : sum(admittedReplicas);
        return { ...limit, allocated, computed };
    });
}

// ZPK divides the module's CPU, memory and bandwidth by the installation replica
// count, independently of subsequent scaling. GPU and DaemonSet limits are per pod.
const resourceKinds = { cpu: 'cpu', memory: 'memory', [gpu]: 'gpu', [egress]: 'bandwidth' };

function resourceFields(row, quotas, option, entries, indices, storeParams) {
    const replicas = row.daemon ? 1 : Math.max(1, option.replicas ?? 1);
    const overrides = option.helmValues || {};
    const fields = [];
    for (const quota of quotas) {
        const { key } = quota;
        if (!Object.hasOwn(resourceKinds, key)) continue;
        const kind = resourceKinds[key];
        const standard = 'W7_RESOURCE_' + kind.toUpperCase();
        const standardExists = indices.has(standard) || Object.hasOwn(overrides, standard);
        const definitions = storeParams.filter(p => p.type === 'resource-' + kind);
        if (standardExists && !definitions.some(p => p.name === standard)) {
            const legacy = storeParams.find(p => p.name === standard);
            if (!legacy?.type?.startsWith('resource-')) definitions.unshift(legacy || { name: standard });
        }
        for (const definition of definitions) {
            if (definition.hidden || definition.name.endsWith('_RELEASE_NAME')) continue;
            const param = definition.name;
            const index = indices.get(param);
            // Explicit helmValues take precedence over startup parameters in the installer.
            const override = Object.hasOwn(overrides, param);
            const raw = override ? overrides[param] : entries[index]?.value;
            const divisor = key === gpu ? 1 : replicas;
            const scale = key === 'cpu' ? 1000 : 1;
            const base = key === 'memory' ? MB : isBandwidth(key) ? 1e6 : 1;
            const total = Number(raw || 0) * base * scale;
            if (!Number.isSafeInteger(Math.round(total)) || total < 0 || Math.abs(total - Math.round(total)) > 1e-6) {
                throw new Error(quota.name + ' 安装参数格式错误');
            }
            const original = Math.floor(Math.round(total) / divisor) / scale;
            const [unit, factor] = displayUnit(key, original);
            const value = original ? String(original / factor) : '';
            const down = key === egress && quotas.find(q => q.key === ingress);
            fields.push({ definition, ...quota, down, type: 'resource-' + kind, title: definition?.title || quota.name,
                param, index, override, base, divisor, replicas, unit, factor, value, initial: value });
        }
    }
    return fields;
}

function admittedReplicas(row) {
    // The scheduler omits admittedReplicas when no replicas have been admitted.
    return row.admission ? (row.admission.admittedReplicas ?? 0) : row.replicas;
}

function resourceAmount(field) {
    const amount = Number(field.value) * field.factor;
    return isBandwidth(field.key) ? Math.round(amount) : amount;
}

// Remove all edited workloads from both baselines before adding the new limits.
function projectedUsage(quota, edits) {
    let { computed, allocated } = quota;
    let requested = 0;
    const counted = new Set();
    for (const { field, row, config } of edits) {
        if (counted.has(row)) continue;
        counted.add(row);
        const limits = config ? config.fields.filter(other => other.key === field.key) : [field];
        const current = perPod(row.app, quota.key);
        computed -= current * row.replicas;
        allocated -= current * admittedReplicas(row);
        // Pod-level CPU and memory replace container limits. GPU keeps init reservations.
        const fixed = quota.key === gpu ? containerTotal(row.app.spec.template.spec.initContainers || [], gpu) : 0;
        requested += limits.reduce((sum, limit) => sum + resourceAmount(limit), fixed) * Math.max(field.replicas, row.targetReplicas);
    }
    return Math.max(0, computed, allocated) + requested;
}

function resourceProjection(edits) {
    const { field } = edits[0];
    return {
        after: projectedUsage(field, edits),
        down: field.down && projectedUsage(field.down, edits),
    };
}

export function previewResource(field, row, projection = resourceProjection([{ field, row }])) {
    const { key, factor, divisor, base } = field;
    const { after, down } = projection;
    // The installer serializes both unlimited resources and empty inputs as ''.
    const value = resourceParamValue(field, false);
    if (!value) return { number: 0, after, error: '', installValue: '' };
    const amount = Number(value) * factor;
    const number = resourceAmount(field);
    let error = resourceParamError(field, false);
    if (!error && key === 'memory' && !Number.isSafeInteger(number)) error = '内存必须能换算成整数字节';
    if (!error && isBandwidth(key) && (!Number.isSafeInteger(number) || !number || Math.abs(number - amount) > 1e-6)) error = '带宽最多保留六位小数';
    const total = key === 'cpu' ? Math.round(number * 1000) * divisor / 1000 : number * divisor / base;
    if (!error && total > 1e9) error = '资源参数超出范围';
    for (const quota of [field, field.down]) {
        if (error || quota?.total == null) continue;
        const usage = quota === field ? after : down;
        if (!Number.isFinite(usage) || !(quota.total > 0)) error = '配额或应用数据不完整，请刷新';
        else if (usage > quota.total + 1e-9) error = '超额';
    }
    return { number, after, error, installValue: String(total) };
}

export function supportsBatch(row, action) {
    // Install owns suspension and restoration of these workloads.
    if (!row.app || row.suspended) return false;
    if (action === 'restart') return !row.stopped;
    return !row.daemon && (row.stopped ? action === 'start' : action === 'stop');
}

export function batchPatch(row, action) {
    if (!supportsBatch(row, action)) return null;
    if (action === 'restart') return {
        spec: { template: { metadata: { annotations: { 'kubectl.kubernetes.io/restartedAt': new Date().toISOString() } } } },
    };
    const replicas = action === 'stop' ? 0 : row.targetReplicas;
    const annotations = { [pausedKey]: action === 'stop' ? String(row.replicas) : null };
    if (row.admission || row.app.metadata.annotations?.[desiredKey] != null) annotations[desiredKey] = String(replicas);
    return { metadata: { annotations }, spec: { replicas } };
}

export function copyWorkload(client, row, groupName, parentName) {
    if (row.suspended || row.app.metadata.annotations?.['addon.w7panel.com/resume']) throw new Error('应用处于安装声明停用状态，无法复制');
    const { labels, annotations } = row.app.metadata;
    const base = normalizeIdentifie(labels?.['w7panel.com/identifie'] || annotations?.['w7panel.com/identifie']) || row.name;
    const suffix = Array.from({ length: 4 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');
    const name = base.slice(0, 58).replace(/[-.]+$/, '') + '-' + suffix;
    const metadata = {
        name, namespace: row.namespace, annotations,
        labels: { ...labels, 'w7panel.com/group-name': groupName, parent: parentName, app: name },
    };
    const spec = JSON.parse(JSON.stringify(row.app.spec));
    spec.selector ||= {};
    spec.selector.matchLabels = { ...spec.selector.matchLabels, app: name };
    spec.template.metadata ||= {};
    spec.template.metadata.labels = { ...spec.template.metadata.labels, app: name };
    return client.post(row.path.slice(0, row.path.lastIndexOf('/')), { apiVersion: row.api, kind: row.kind, metadata, spec });
}

const normalizeIdentifie = name => String(name || '').trim().toLowerCase().replaceAll('_', '-');

function groupNamespace(group) {
    return group.metadata.labels?.[GROUP_NAMESPACE_LABEL] || 'default';
}

function installReference(group) {
    const { name, annotations } = group.metadata;
    const namespace = groupNamespace(group);
    const raw = annotations?.['w7panel.com/addon-record'];
    if (!name || !namespace) throw new Error('应用组信息不完整，请刷新后重试');
    // Legacy default-space installations used the AppGroup name for the Install.
    if (raw == null) return { resource: 'installs', name, namespace };
    let ref;
    try { ref = JSON.parse(raw); } catch { throw new Error('应用组的安装记录引用无效'); }
    if (ref?.resource === 'bootstrapinstalls' && !ref.namespace && ref.name && ref.uid) return ref;
    if (ref?.resource !== 'installs' || ref.namespace !== namespace || !ref.name || !ref.uid) {
        throw new Error('此应用不由当前命名空间的 Install 管理，请通过原安装声明修改');
    }
    return ref;
}

// Only disambiguate workloads already loaded for this AppGroup.
function isPrimaryWorkload(row, group) {
    const root = group.spec?.identifie || group.spec?.addon?.name;
    return (root && normalizeIdentifie(row.name) === normalizeIdentifie(root))
        || clusterGroupName(row.namespace, row.name) === group.metadata.name;
}

function installOptionIndex(options, row, group) {
    const { metadata, spec } = row.app;
    const label = 'w7panel.com/identifie';
    const podLabels = spec?.template?.metadata?.labels;
    const root = group.spec?.identifie || group.spec?.addon?.name;
    const isMain = isPrimaryWorkload(row, group);
    const panelId = metadata.labels?.[label] || metadata.annotations?.[label] || podLabels?.[label]
        || group.status?.install?.items?.find(item => item.resources?.some(resource =>
            resource.kind === row.kind && resource.name === row.name &&
            (resource.namespace || groupNamespace(group)) === row.namespace))?.identifie
        || (isMain && root);
    // Custom Helm charts may only label the subchart with its Kubernetes app name.
    const helmChild = !panelId && !isMain && (metadata.labels?.['app.kubernetes.io/name'] || podLabels?.['app.kubernetes.io/name']);
    const identifie = normalizeIdentifie(panelId || helmChild);
    if (!options?.length) return -1;
    if (!helmChild && options.length === 1 && (!identifie || !options[0].identifie)) return 0;
    const matches = options.map((option, index) => ({ option, index })).filter(({ option }) =>
        identifie && normalizeIdentifie(option.identifie) === identifie);
    if (!matches.length || (helmChild && identifie === normalizeIdentifie(root))) return -1;
    if (matches.length > 1) throw new Error('无法唯一匹配该应用的 Install 模块，请检查制品标识');
    return matches[0].index;
}

function workloadOption(app, group, options) {
    if (!app?.metadata || !group?.metadata || !Array.isArray(options) || !options.length) return;
    const { name, namespace = groupNamespace(group) } = app.metadata;
    try {
        const index = installOptionIndex(options, { app, kind: app.kind, name, namespace }, group);
        return options[index];
    } catch { return; } // Ambiguous modules must never borrow another workload's values.
}

function installedParams(option, params) {
    if (!option) return [];
    const entries = option.envkv ?? option.envKv ?? [];
    if (!Array.isArray(entries)) return [];
    const definitions = new Map(params.map(p => [p.name, p]));
    const values = new Map();
    for (const entry of entries) {
        if (typeof entry?.name !== 'string' || !entry.name.trim()) continue;
        if (values.has(entry.name)) return [];
        values.set(entry.name, entry.value ?? '');
    }
    // Use the same precedence as the configuration drawer. Only read startup
    // parameters, never arbitrary Helm chart settings or registry credentials.
    for (const [key, value] of Object.entries(option.helmValues || {})) {
        if (values.has(key) || definitions.has(key)) values.set(key, value);
    }
    const fields = [];
    const domains = Array.isArray(option.domainGroups) ? option.domainGroups.filter(binding => binding?.host && binding.param) : [];
    if (domains.length) {
        // The installer can also save both URL variants for the same domain.
        values.delete('DOMAIN_URL');
        values.delete('DOMAIN_SSL_URL');
    }
    for (const binding of domains) {
        const key = binding.param === 'default' ? 'DOMAIN_URL' : binding.param;
        const definition = definitions.get(key);
        const title = definition?.title || (binding.param === 'default' ? '域名' : key);
        values.delete(key);
        fields.push({ ...definition, name: key, title, value: binding.host,
            domainSSL: binding.autoSSL, multipleDomains: domains.length > 1 });
    }
    if (option.ingressHost && !domains.length && !values.has('DOMAIN_URL')) {
        values.set('DOMAIN_URL', option.ingressHost);
    }
    if (option.pvcname) values.set('PVC_NAME', option.pvcname);
    for (const [key, value] of values) {
        const title = key === 'PVC_NAME' ? '存储' : key === 'DOMAIN_URL' ? '域名' : key;
        fields.push({ title, ...definitions.get(key), name: key, value });
    }
    return fields;
}

// Consecutive URL escapes (e.g. %E6%95%B0) aren't installation parameters.
const parameterToken = /%(?![A-Fa-f\d]{2}%[A-Fa-f\d]{2})([a-zA-Z_][\w.-]*)%/;
const parameterTokens = new RegExp(parameterToken, 'g');
const secretName = /password|passwd|secret|token|private[_-]?key|api[_-]?key/i;

function hasTemplate(value, moduleName) {
    return moduleName ? parameterToken.test(value) : /%(HOST|PORT)%/.test(value);
}

function installFields(app, option, params = []) {
    const installed = installedParams(option, params);
    const env = app.spec?.template?.spec?.containers?.[0]?.env || [];
    const fields = installed.length ? installed : params;
    return fields.filter(param => !param.hidden).map(param => {
        const { name } = param;
        const source = env.find(item => item.name === name);
        const sensitive = param.password || param.type === 'password' || secretName.test(name);
        const entry = source?.valueFrom ? source : installed.length ? param : source;
        // Config describes the fields. Only dependency templates may supply missing input.
        const declared = param.value ?? param.values_text;
        const template = param.module_name && parameterToken.test(declared) ? declared : '';
        let raw = String(entry ? entry.value ?? '' : template);
        const containsSecret = [...raw.matchAll(parameterTokens)].some(([, key]) => secretName.test(key));
        if (!entry?.valueFrom && hasTemplate(raw, param.module_name) && source?.value && !parameterToken.test(source.value)) {
            raw = String(source.value);
        }
        return { param, raw, sensitive: sensitive || containsSecret, reference: !!entry?.valueFrom };
    });
}

function displayInstallRow({ param, raw, sensitive, reference }, separateUnit) {
    const { name, title, description, unit } = param;
    if (hasTemplate(raw, param.module_name)) raw = '';
    // Keep plaintext out of the serialized row and the masked input.
    const readSecret = sensitive && raw && !reference ? () => raw : undefined;
    const value = reference ? '引用值' : readSecret ? '••••••' : raw;
    const copyValue = !sensitive && !reference ? raw : '';
    const displayUnit = copyValue && unit ? String(unit) : '';
    return {
        title: title || name, description, copyValue, readSecret,
        value: displayUnit && !separateUnit ? value + ' ' + displayUnit : value,
        unit: separateUnit ? displayUnit : '',
        multiline: param.type === 'textarea' || /[\r\n]/.test(raw),
    };
}

function displayInstallRows(fields, separateUnit) {
    return fields.flatMap(field => {
        const row = displayInstallRow(field, separateUnit);
        const { domainSSL, multipleDomains } = field.param;
        if (domainSSL == null) return [row];
        const title = multipleDomains ? row.title + ' 自动 SSL' : '自动 SSL';
        return [row, displayInstallRow({ param: { title }, raw: domainSSL ? '开启' : '关闭' }, separateUnit)];
    });
}

// Share lookups within this page load only. A different release can bind the same module elsewhere.
async function dependencyValues(app, {param, raw}, { group, installOptions, panel, cache }) {
    const moduleName = param.module_name;
    const id = normalizeIdentifie(moduleName);
    if (!id) return;
    const matches = item => normalizeIdentifie(item?.identifie) === id;
    const modules = Array.isArray(installOptions) ? installOptions.filter(matches) : [];
    const namespace = app.metadata.namespace || (group?.metadata && groupNamespace(group));
    if (modules.length) {
        // Never look up an internal module as an unrelated external installation.
        if (modules.length !== 1) return;
        const [option] = modules;
        const entries = option.envkv ?? option.envKv;
        const values = new Map();
        if (Array.isArray(entries)) {
            for (const entry of entries) {
                if (!entry?.name || entry.valueFrom) continue;
                values.set(entry.name, option.helmValues?.[entry.name] ?? entry.value);
            }
        }
        if (option.pvcname && !values.has('PVC_NAME')) values.set('PVC_NAME', option.pvcname);
        for (const key of ['HOST', 'PORT']) {
            if (option.helmValues?.[key] != null) values.set(key, option.helmValues[key]);
        }
        const missing = ['HOST', 'PORT'].filter(key => raw.includes('%' + key + '%')
            && (values.get(key) == null || values.get(key) === '' || parameterToken.test(values.get(key))));
        if (!missing.length) return values;
        const suffix = app.metadata.labels?.['w7panel.com/suffix'] || group?.spec?.suffix;
        const name = suffix && id + '-' + suffix;
        const workloads = name && group?.status?.runtime?.items?.filter(item => item.name === name);
        if (workloads?.length === 1 && group.metadata?.name) {
            const params = { name, namespace: workloads[0].namespace || namespace, groupName: group.metadata.name };
            const deployed = await installedEnvs(panel, cache, '/zpk/last-version/env', params);
            for (const key of missing) {
                if (deployed?.has(key)) values.set(key, deployed.get(key));
            }
        }
        return values;
    }
    const dependencies = (group?.spec?.dependencies || []).filter(matches);
    if (dependencies.length > 1) return;
    const [binding] = dependencies;
    return installedEnvs(panel, cache, '/zpk/out-depends/env', {
        identifie: binding?.identifie || moduleName,
        groupName: binding?.name || '',
        namespace: binding?.namespace || namespace,
    });
}

function installedEnvs(panel, cache, path, params) {
    if (!panel || !params.namespace) return;
    const key = JSON.stringify([path, params]);
    if (!cache.has(key)) {
        cache.set(key, panel.get(path, { params, noAlert: true })
            .then(({data}) => data?.installed ? new Map(Object.entries(data.envs || {})) : null)
            .catch(() => null));
    }
    return cache.get(key);
}

async function installDefinitions(app, option, { group, installOptions, repoUrl, panel }, cache) {
    const url = group?.spec?.install?.zpkUrl || repoUrl || group?.spec?.addon?.repoUrl;
    if (!url || !panel || !group?.metadata || (installOptions?.length && !option)) return;
    try {
        const params = { repoUrl: configurationRepoUrl(url), namespace: groupNamespace(group) };
        const key = JSON.stringify(['/zpk/config', params]);
        if (!cache.has(key)) cache.set(key, panel.get('/zpk/config', { params, noAlert: true }));
        const { data } = await cache.get(key);
        const id = option?.identifie || workloadOption(app, group, data)?.identifie;
        if (!id) return;
        return storeModule(data, normalizeIdentifie(id)).startParams ?? [];
    } catch {
        return; // Keep saved Install values when the schema is unavailable or ambiguous.
    }
}

export async function loadDetailInstallRows(app, options = {}) {
    if (!app?.metadata) return [];
    const cache = options.cache || new Map();
    const option = workloadOption(app, options.group, options.installOptions);
    const params = await installDefinitions(app, option, options, cache);
    const visible = installFields(app, option, params);
    await Promise.all(visible.map(async field => {
        if (!field.reference && field.param.module_name && parameterToken.test(field.raw)) {
            const values = await dependencyValues(app, field, { ...options, cache });
            field.raw = field.raw.replace(parameterTokens, (token, key) => {
                const value = values?.get(key);
                return value == null || value === '' ? token : String(value);
            });
        }
    }));
    return displayInstallRows(visible, options.separateUnit);
}

function configurationRepoUrl(repoUrl) {
    const hash = repoUrl.indexOf('#');
    const url = hash < 0 ? repoUrl : repoUrl.slice(0, hash);
    const query = url.indexOf('?');
    const path = query < 0 ? url : url.slice(0, query);
    const params = new URLSearchParams(query < 0 ? '' : url.slice(query + 1));
    params.set('configuration_only', 'true');
    return path + '?' + params + (hash < 0 ? '' : repoUrl.slice(hash));
}

function storeModule(modules, module) {
    if (!Array.isArray(modules)) throw new Error('未获取到制品配置，无法编辑');
    const matches = module ? modules.filter(item => normalizeIdentifie(item?.identifie) === module) : modules;
    if (matches.length !== 1) throw new Error('无法唯一匹配该应用的制品模块，请检查制品配置');
    const schema = matches[0];
    const params = schema?.startParams ?? [];
    if (!schema || !Array.isArray(params) || params.some(p => typeof p?.name !== 'string' || !p.name) || new Set(params.map(p => p.name)).size !== params.length) {
        throw new Error('制品启动参数声明无效，请检查制品配置');
    }
    return schema;
}

function startupFields(app, chart, option, entries, indices, schema, spec, isRoot) {
    const storeParams = schema.startParams ?? [];
    const definitions = new Map(storeParams.map(param => [param.name, param]));
    const capture = installedModule(schema, spec, option, isRoot, definitions, entries, indices);
    const resourceKeys = Object.values(chart?.resourceConfig?.parameters || {});
    const env = app.spec.template.spec.containers.flatMap(container => container.env || []);
    const fields = [];
    for (const param of storeParams) {
        const { name } = param;
        const storage = storageTemplate(param, name);
        if (param.hidden || param.type?.startsWith('resource-') || resourceKeys.includes(name)
            || name.startsWith('W7_RESOURCE_') || name.endsWith('_RELEASE_NAME')
            || env.some(e => e.name === name && e.valueFrom)) continue;
        // A module reference is a read-only value, not a local domain or PVC selector.
        if (!param.module_name && (capture.managed.has(name)
            || /^%(DOMAIN_HOST|DOMAIN_URL|DOMAIN_SSL_URL)%$/.test(param.values_text)
            || option.domainGroups?.some(binding => binding.param === name)
            || /^(DOMAIN_HOST|DOMAIN_URL|DOMAIN_SSL_URL)$/.test(name))) continue;
        const index = indices.get(name);
        const override = Object.hasOwn(option.helmValues || {}, name);
        const fallback = env.find(e => e.name === name);
        const { type, options, value: defaultValue } = installParamDefaults(param);
        // An existing override wins over envkv. A schema-only input is added only on change.
        const value = override ? option.helmValues[name] : index != null ? entries[index].value
            : fallback?.value ?? defaultValue;
        let initial = String(value ?? '');
        if (storage) {
            if (initial === storage || !initial) initial = ({'%STORAGE_SIZE%':'1Gi', '%STORAGE_RW_MODE%':'ReadWriteOnce'})[storage] || '';
            if (storage === '%STORAGE_SIZE%') {
                if (/^\d+(\.\d+)?$/.test(initial)) initial += 'Gi';
                const bytes = quantity(initial);
                if (Number.isFinite(bytes)) initial = String(bytes / 1024 ** 3) + 'Gi';
            }
        }
        fields.push({ definition: param, name, index, override, values_text: storage, title: param.title || name, initial, value: initial,
            type, options, unit: param.unit, description: param.description, required: !!param.required, allowClear: !param.required,
            password: param.type === 'password' || /password|secret|token|private_key/i.test(name) });
    }
    return { fields, capture };
}

const addonApi = '/apis/addon.w7panel.com/v1alpha1';
const installListPath = namespace => addonApi + '/namespaces/' + encodeURIComponent(namespace) + '/installs';
const bootstrapListPath = addonApi + '/bootstrapinstalls';
const declarationPath = ref => (ref.resource === 'bootstrapinstalls' ? bootstrapListPath : installListPath(ref.namespace))
    + '/' + encodeURIComponent(ref.name);

function matchesGroup(group, record, bootstrap, ref) {
    const { metadata, spec, status } = record;
    const namespace = groupNamespace(group);
    const target = bootstrap ? spec?.target : spec;
    if (!target || (bootstrap ? (target.namespace || 'default') : metadata?.namespace) !== namespace) return false;
    const actual = status?.appGroup;
    if (actual?.namespace && actual.namespace !== namespace) return false;
    if (actual?.name) return actual.name === group.metadata.name;
    // A same-name Install can target a different application.
    return namespace === 'default' && !!ref?.uid && ref.uid === metadata?.uid;
}

function declarationRecord(group, data, ref) {
    const bootstrap = ref.resource === 'bootstrapinstalls';
    const { metadata, spec } = data;
    if (!metadata?.name || !metadata.uid || !metadata.resourceVersion || metadata.deletionTimestamp ||
        metadata.name !== ref.name || (metadata.namespace || '') !== (ref.namespace || '') ||
        (ref.uid && metadata.uid !== ref.uid) || (!bootstrap && spec?.namespace && spec.namespace !== ref.namespace) ||
        !matchesGroup(group, data, bootstrap, ref)) {
        throw new Error('安装声明与当前应用组不匹配或已变化，请刷新后重试');
    }
    return {
        kind: bootstrap ? 'BootstrapInstall' : 'Install', path: declarationPath(ref),
        enabled: spec.enabled !== false,
        name: metadata.name, namespace: metadata.namespace, uid: metadata.uid, resourceVersion: metadata.resourceVersion,
    };
}

// Migrated declarations can lack an addon-record and have a different object name.
// A unique match can own the switch and quotas without granting module configuration.
async function unlinkedRecord(client, group) {
    const { name, uid, resourceVersion } = group.metadata;
    if (!name || !uid || !resourceVersion) throw new Error('应用组信息不完整');
    const namespace = groupNamespace(group);
    const lists = await Promise.all([installListPath(namespace), bootstrapListPath].map(async path => {
        const { data } = await client.get(path, { noAlert: true });
        if (!Array.isArray(data?.items) || data.metadata?.continue) throw new Error('安装声明列表不完整');
        const bootstrap = path === bootstrapListPath;
        return data.items.filter(item => matchesGroup(group, item, bootstrap)).map(item => ({
            lifecycle: declarationRecord(group, item, {
                resource: bootstrap ? 'bootstrapinstalls' : 'installs', namespace: bootstrap ? '' : namespace, name: item.metadata.name,
            }),
            installOptions: bootstrap ? undefined : item.spec.installOptions,
            repoUrl: bootstrap ? undefined : item.spec.repoUrl,
        }));
    }));
    const records = lists.flat();
    if (records.length > 1) throw new Error('多个安装声明关联此应用组，无法确认来源');
    return records[0] || { lifecycle: {
        kind: 'AppGroup', path: getAppGroupApi() + '/' + encodeURIComponent(name),
        uid, resourceVersion, scheduling: group.spec?.scheduling,
    } };
}

export async function loadAppInstallation(client, group, discoverUnlinked = false) {
    if (!group?.metadata || group.metadata.deletionTimestamp) return null;
    try {
        const ref = installReference(group);
        const unlinked = !ref.uid && discoverUnlinked;
        const response = await client.get(declarationPath(ref), { noAlert: true }).catch(err => {
            if (unlinked && err.response?.status === 404) return null;
            throw err;
        });
        if (unlinked && response && !response.data?.status?.appGroup?.name) return null;
        if (unlinked && (response === null || !matchesGroup(group, response.data, false))) {
            return await unlinkedRecord(client, group);
        }
        const { data } = response;
        const record = declarationRecord(group, data, ref);
        record.configurable = record.kind === 'Install';
        const spec = record.kind === 'Install' ? data.spec : undefined;
        return { lifecycle: record, installOptions: spec?.installOptions, repoUrl: spec?.repoUrl };
    } catch {
        // A failed lookup cannot establish that the group is unmanaged.
        return null;
    }
}

export async function loadLifecycle(client, group, discoverUnlinked = false) {
    return (await loadAppInstallation(client, group, discoverUnlinked))?.lifecycle ?? null;
}

export async function readInstall(client, group) {
    const ref = installReference(group);
    if (ref.resource !== 'installs') throw new Error('此应用不由 Install 管理，请通过原安装声明修改');
    const { data } = await client.get(declarationPath(ref), { noAlert: true });
    const { spec } = data;
    const record = declarationRecord(group, data, ref);
    const repoUrl = group.spec?.install?.zpkUrl || spec.repoUrl || group.spec?.addon?.repoUrl;
    return { spec, record, repoUrl: repoUrl && configurationRepoUrl(repoUrl) };
}

function moduleConfig({ spec, record, modules }, group, row, chart, quotas, index) {
    const { path, name, namespace, uid, resourceVersion } = record;
    const option = spec.installOptions[index];
    const key = option.envkv == null && option.envKv != null ? 'envKv' : 'envkv';
    const entries = option[key] ?? [];
    if (!Array.isArray(entries)) throw new Error('Install 启动参数格式错误');
    const indices = new Map();
    entries.forEach((entry, i) => {
        if (!entry.name) return;
        if (indices.has(entry.name)) throw new Error('Install 中存在重名启动参数：' + entry.name);
        indices.set(entry.name, i);
    });
    const module = normalizeIdentifie(option.identifie);
    const optionPath = '/spec/installOptions/' + index;
    const groupId = group.spec?.identifie || group.spec?.addon?.name;
    const root = normalizeIdentifie(chart?.app?.identify || groupId);
    const schema = storeModule(modules, module || root);
    let fields, capture;
    if (quotas) {
        // Resource inputs come only from the Install option and its ZPK schema.
        const storeParams = schema.startParams;
        fields = resourceFields(row, quotas, option, entries, indices, Array.isArray(storeParams) ? storeParams : []);
    } else {
        const isRoot = !module || module === root || (!root && spec.installOptions.length === 1);
        const values = isRoot ? chart : chart?.[module];
        ({ fields, capture } = startupFields(row.app, values || chart, option, entries, indices,
            schema, spec, isRoot));
    }
    return {
        path, name, namespace, uid, resourceVersion,
        module: option.identifie, replicas: option.replicas, optionPath, envPath: optionPath + '/' + key,
        hasEntries: option[key] != null, resourceRow: quotas ? row : null, quotas,
        fields, capture, schema,
    };
}

export function matchInstallConfigs(snapshot, group, apps, chart) {
    // Non-Install workloads still consume group quota even though the drawer omits them.
    const quotas = quotaRows(group, apps);
    const owners = new Map();
    const items = [];
    for (const row of apps) {
        if (!row.app) {
            items.push({ row, error: '应用状态不可用，请检查权限或刷新' });
            continue;
        }
        let index;
        try {
            index = installOptionIndex(snapshot.spec.installOptions, row, group);
        } catch (err) {
            items.push({ row, error: err.message });
            continue;
        }
        if (index < 0) continue;
        const item = { row, index };
        for (const tab of ['startup', 'resources']) {
            try {
                item[tab] = moduleConfig(snapshot, group, row, chart, tab === 'resources' ? quotas : null, index);
            } catch (err) {
                item[tab] = { error: err.message, fields: [] };
            }
        }
        if (item.startup.error && item.resources.error) item.error = item.startup.error;
        // Several workload rows can point to the same Install option. Keep one draft.
        if (!item.error && (!owners.has(index) || isPrimaryWorkload(row, group))) owners.set(index, row);
        items.push(item);
    }
    for (const item of items) {
        const owner = owners.get(item.index);
        if (!item.error && owner && owner !== item.row) {
            item.error = '与「' + owner.name + '」共用 Install 模块，请在该应用中配置';
        }
    }
    return items;
}

function captureId(item) {
    return item.error ? item.row.id : item.startup.module || item.resources.module || item.row.id;
}

// Capture works in form units. Keep the Install paths, original values and replica
// multipliers in the snapshot, outside the editable installation options.
export function bindInstalledModules(items) {
    const modules = [], installOptions = [];
    for (const item of items) {
        const identifie = captureId(item);
        const base = { identifie, name: item.row.name, requireInstall: true };
        if (item.error) {
            modules.push({ ...base, error: item.error });
            continue;
        }
        const { capture } = item.startup;
        const schema = item.startup.schema || item.resources.schema;
        const fields = [...item.startup.fields, ...item.resources.fields];
        const byName = new Map(fields.map(f => [f.param || f.name, f]));
        // Keep the installer schema and its ordering. Only adapt values that use
        // different units on the Install, and legacy fields without a declaration.
        const names = new Set([...(schema?.startParams || []).map(p => p.name), ...byName.keys()]);
        const startParams = [];
        for (const name of names) {
            const field = byName.get(name);
            if (!field) continue;
            const param = { ...field.definition, name, title: field.title };
            if (field.param) Object.assign(param, { type: field.type, unit: field.unit });
            if (field.values_text) param.values_text = field.values_text;
            if (field.password) param.password = true;
            if (field.allowClear && param.allowClear == null) param.allowClear = true;
            startParams.push(param);
        }
        modules.push({
            ...schema, ...(capture?.module || { requireDomain: false, requirePvc: false, ingress: [] }),
            ...base, startParams,
            warning: item.resources.error || item.startup.error,
        });
        installOptions.push({
            ...capture?.input, identifie, replicas: item.startup.replicas ?? item.resources.replicas,
            envKv: fields.map(field => ({ name: field.param || field.name, value: field.value })),
        });
    }
    return {
        modules, installOptions,
        ingressSeletorName: items.find(i => !i.error && i.startup.capture?.module.isRoot)?.startup.capture.selector,
    };
}

// Only accept known parameters. Capture also returns installation defaults (including
// 0/1 replicas) that must never replace the current Install spec.
export function capturedConfigs(items, options, spec = {}) {
    const modules = new Map(options.map(option => [option.identifie, option]));
    return items.filter(item => !item.error).flatMap(item => {
        const identifie = captureId(item);
        const option = modules.get(identifie);
        if (!option) return [];
        const values = new Map((option.envKv || option.envkv || []).map(entry => [entry.name, entry.value]));
        return [item.startup, item.resources].map(config => ({
            ...config, identifie,
            fields: config.fields.map(field => ({
                ...field, value: field.definition?.module_name ? field.initial : String(values.get(field.param || field.name) ?? field.initial),
            })).concat(nativeChanges(config, option, spec)),
        }));
    });
}

function patchInstall(client, record, changes) {
    return client.patch(record.path, [
        { op: 'test', path: '/metadata/uid', value: record.uid },
        { op: 'test', path: '/metadata/resourceVersion', value: record.resourceVersion },
        ...changes,
    ], { headers: { 'Content-Type': 'application/json-patch+json' }, noAlert: true });
}

export async function setInstallEnabled(client, record, enabled) {
    if (!['Install', 'BootstrapInstall'].includes(record?.kind) || !record.uid || !record.resourceVersion ||
        !record.path || typeof enabled !== 'boolean') throw new Error('安装声明启停参数无效');
    const response = await patchInstall(client, record, [{ op: 'add', path: '/spec/enabled', value: enabled }]);
    if (response?.data?.spec?.enabled !== enabled) throw new Error('未确认 ' + record.kind + ' 启停结果，请刷新后核对');
    return response;
}

// The drawer and the final patch use the same validation, including inactive tabs.
export function installChanges(configs) {
    const changes = [];
    const resources = new Map();
    for (const config of configs) {
        for (const field of config.fields) {
            if (field.definition?.module_name || field.value === field.initial) continue;
            const row = config.resourceRow;
            const change = { config, field, row, name: field.param || field.name, value: field.value, error: '' };
            if (row) {
                if (!resources.has(field.key)) resources.set(field.key, []);
                resources.get(field.key).push(change);
            } else if (field.values_text === '%STORAGE_SIZE%' && (!/^\d+(\.\d+)?Gi$/.test(field.value) || !(parseFloat(field.value) > 0))) {
                change.error = '请输入有效的存储大小';
            } else if (field.required && !field.value.trim()) change.error = '内容不能为空';
            changes.push(change);
        }
    }
    for (const edits of resources.values()) {
        const projection = resourceProjection(edits);
        for (const change of edits) {
            const result = previewResource(change.field, change.row, projection);
            change.error = result.error;
            change.value = result.installValue;
        }
    }
    return changes;
}

export async function saveInstallConfig(client, configs) {
    const patch = [];
    const additions = new Map();
    const targets = new Set();
    const changes = installChanges(Array.isArray(configs) ? configs : [configs]);
    if (!changes.length) return;
    const record = changes[0].config;
    for (const { config, field, name, value, error } of changes) {
        if (config.path !== record.path || config.uid !== record.uid || config.resourceVersion !== record.resourceVersion) {
            throw new Error('安装记录不一致，请刷新后重试');
        }
        if (error) throw new Error(error === '内容不能为空' ? field.title + ' 为必填项' : field.name + '：' + error);
        const target = field.nativePath || config.optionPath + '/' + name;
        if (targets.has(target)) throw new Error('同一安装参数被重复修改，请检查模块配置');
        targets.add(target);
        if (field.nativePath) {
            patch.push({ op: 'add', path: field.nativePath, value });
        } else if (field.override) {
            const key = name.replaceAll('~', '~0').replaceAll('/', '~1');
            patch.push({ op: 'replace', path: config.optionPath + '/helmValues/' + key, value });
        } else if (field.index == null) {
            if (!additions.has(config.envPath)) additions.set(config.envPath, { exists: config.hasEntries, values: [] });
            additions.get(config.envPath).values.push({ name, value });
        } else {
            const path = config.envPath + '/' + field.index;
            patch.push({ op: 'test', path: path + '/name', value: name });
            // Kubernetes omits an empty value. JSON Patch add works for both missing and existing members.
            patch.push({ op: 'add', path: path + '/value', value });
        }
    }
    for (const [path, { exists, values }] of additions) {
        if (!exists) patch.push({ op: 'add', path, value: values });
        else for (const value of values) patch.push({ op: 'add', path: path + '/-', value });
    }
    return patchInstall(client, record, patch);
}

export async function patchWorkload(client, row, patch) {
    const { resourceVersion, uid } = row.app.metadata;
    if (!resourceVersion || !uid) throw new Error('工作负载版本缺失，请刷新后重试');
    return client.patch(row.path, { ...patch, metadata: { ...patch.metadata, resourceVersion, uid } }, {
        headers: { 'Content-Type': 'application/strategic-merge-patch+json' }, noAlert: true,
    });
}
