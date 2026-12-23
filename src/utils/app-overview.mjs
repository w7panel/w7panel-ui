import { GROUP_NAMESPACE_LABEL, appGroupRuntimeStatus, getAppGroupApi } from './appgroup.ts';

export const workloadKinds = {
    Deployment: '无状态应用', StatefulSet: '有状态应用', DaemonSet: '守护进程应用',
};
const gpu = 'nvidia.com/gpu';
const ingress = 'ingress-bandwidth';
const egress = 'egress-bandwidth';
const names = { cpu: 'CPU', memory: '内存', [gpu]: 'GPU', [ingress]: '带宽',
    [egress]: '带宽', pods: '副本', 'ephemeral-storage': '系统盘' };
const desiredKey = 'w7panel.com/desired-replicas';
const pausedKey = 'w7panel.com/replicas-before-stop';
const MB = 1024 ** 2;
const isBandwidth = key => key === ingress || key === egress;

// Keep Kubernetes quantities in base units (bytes, cores, bits/s) until display.
export function quantity(raw) {
    if (raw == null || raw === '') return 0;
    const match = String(raw).trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+))([a-zA-Z]+|[eE][+-]?\d+)?$/);
    if (!match) return NaN;
    const [, number, suffix = ''] = match;
    if (/^[eE][+-]?\d+$/.test(suffix)) return Number(number + suffix);
    const factors = { '': 1, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6,
        G: 1e9, T: 1e12, P: 1e15, E: 1e18, Ki: 1024, Mi: MB, Gi: MB * 1024,
        Ti: 1024 ** 4, Pi: 1024 ** 5, Ei: 1024 ** 6 };
    return Number(number) * factors[suffix];
}

export function displayUnit(key, value) {
    if (key === 'memory' || key === 'ephemeral-storage') {
        return value >= 1024 * MB ? ['GB', 1024 * MB] : ['MB', MB];
    }
    if (isBandwidth(key)) return ['Mbps', 1e6];
    return [key === 'cpu' ? '核' : '个', 1];
}

export function formatResource(key, value) {
    if (!Number.isFinite(value)) return '—';
    const [unit, factor] = displayUnit(key, value);
    const number = value / factor;
    const text = number > 0 && number < 0.001 ? '<0.001' : Number(number.toFixed(3));
    return text + ' ' + unit;
}

export function collectResources(manifest, group, services, namespace, microApps = []) {
    const rows = new Map();
    const runtime = group?.status?.runtime?.items || [];
    function add({ apiVersion, kind, metadata }) {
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
        rows.set(id, { id, name, namespace: ns, api: apiVersion, kind, isApp, path, uid: metadata.uid });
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
        if (kind) add({ kind, apiVersion: 'apps/v1', metadata: { name: item.name, namespace: item.namespace || namespace } });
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
    if (key === 'ephemeral-storage') return quantity(template.metadata?.annotations?.['sysrunc.io/rootfs-disk-size']);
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
    // Replica targets and scheduling still govern actions, independently of the runtime badge.
    const status = workloadStatus(row, group, namespace);
    const saved = Number(app.metadata.annotations?.[pausedKey]);
    const targetReplicas = stopped && !suspended ? (Number.isInteger(saved) && saved > 0 ? saved : 1) : target;
    return { ...row, app, replicas, targetReplicas, ready, stopped, status, daemon, admission, suspended };
}

function configuredLimits(group, installResources = {}) {
    const limits = group?.spec?.scheduling?.resourceLimits;
    const active = new Map();
    for (const key of limits?.coveredResources || []) {
        const raw = limits.resources?.[key];
        active.set(key, raw == null || raw === '' ? null : quantity(raw));
    }
    // Match applyGroupResources: declarations override explicit keys, and zero removes a limit.
    for (const [key, raw] of Object.entries(installResources)) {
        const total = quantity(raw);
        if (total === 0) active.delete(key);
        else active.set(key, total);
    }
    const keys = new Set(['cpu', 'memory', gpu, egress, ingress, ...active.keys()]);
    return Array.from(keys, key => {
        return { key, name: names[key] || key, total: active.get(key) ?? null };
    });
}

// 带宽启动参数同时设置两个方向，概览和配额表单共用一项。
export function quotaSummary(group, installResources) {
    return configuredLimits(group, installResources).filter(row => row.key !== ingress);
}

export function groupQuotaFields(group, installResources) {
    return quotaSummary(group, installResources).filter(({ key }) => Object.hasOwn(names, key)).map(({ key, name, total }) => {
        const [unit, factor] = displayUnit(key, total);
        const value = total > 0 ? String(total / factor) : '';
        return { key, name, unit, factor, original: total, value, initial: value };
    });
}

export function changeMemoryUnit(field, unit) {
    const factor = unit === 'GB' ? MB * 1024 : MB;
    if (field.value && Number.isFinite(Number(field.value))) {
        field.value = String(Number(field.value) * field.factor / factor);
    }
    field.factor = factor;
    field.unit = unit;
    field.initial = field.original ? String(field.original / factor) : '';
}

export function groupQuotaChanges(fields) {
    const resources = {}, errors = {};
    for (const { key, unit, factor, value, initial } of fields) {
        const input = (value ?? '').trim();
        if (input === initial) continue;
        const amount = Number(input);
        const scaled = amount * (key === 'cpu' ? 1000 : factor);
        const integer = Math.round(scaled);
        if (input && !/^\d+(\.\d+)?$/.test(input)) errors[key] = '请输入非负数字';
        else if (!Number.isSafeInteger(integer)) errors[key] = '配额超出范围';
        else if ((amount > 0 && !integer) || Math.abs(scaled - integer) > 1e-6) {
            errors[key] = key === 'cpu' ? 'CPU 最多保留三位小数' : isBandwidth(key) ? '带宽最多保留六位小数'
                : factor === 1 ? '请输入整数' : '请填写能换算成整数字节的数值';
        } else if (!integer) {
            if (initial) resources[key] = '0';
        } else if (key === 'cpu') resources[key] = integer % 1000 ? integer + 'm' : String(amount);
        else if (isBandwidth(key)) resources[key] = integer % 1e6 ? String(integer) : amount + 'M';
        else if (factor === MB || factor === MB * 1024) {
            resources[key] = integer % factor ? String(integer) : amount + (unit === 'GB' ? 'Gi' : 'Mi');
        } else resources[key] = String(integer);
    }
    if (Object.hasOwn(resources, egress)) resources[ingress] = resources[egress];
    return { resources, errors };
}

export async function saveGroupQuotas(client, record, fields) {
    if (!['Install', 'BootstrapInstall', 'AppGroup'].includes(record?.kind) ||
        !record.path || !record.uid || !record.resourceVersion) throw new Error('请刷新后确认配额来源');
    const { resources, errors } = groupQuotaChanges(fields);
    if (Object.keys(errors).length) throw new Error('请检查配额输入');
    if (!Object.keys(resources).length) return;
    const scheduling = { resourceLimits: { resources } };
    if (record.kind === 'AppGroup') {
        // Direct edits must also activate the keys normally managed by ZPK.
        const covered = new Set(record.scheduling?.resourceLimits?.coveredResources);
        for (const [key, value] of Object.entries(resources)) {
            if (value === '0') {
                covered.delete(key);
                resources[key] = null;
            } else covered.add(key);
        }
        scheduling.resourceLimits.coveredResources = [...covered];
        if (!record.scheduling) {
            scheduling.placementStrategy = 'spread';
            scheduling.queueingStrategy = 'BestEffortFIFO';
        }
    }
    const response = await client.patch(record.path, {
        metadata: { uid: record.uid, resourceVersion: record.resourceVersion },
        spec: { scheduling },
    }, { headers: { 'Content-Type': 'application/merge-patch+json' }, params: { fieldValidation: 'Strict' }, noAlert: true });
    if (!response?.data) throw new Error('未收到配额保存结果，请刷新后核对');
    if (record.kind !== 'AppGroup') {
        const saved = response.data.spec?.scheduling?.resourceLimits?.resources;
        if (Object.keys(resources).some(key => saved?.[key] == null || quantity(saved[key]) !== quantity(resources[key]))) {
            throw new Error('配额未保存，请检查 ' + record.kind + ' CRD 是否已更新');
        }
    }
    return response;
}

// Keep workload and scheduling calculations separate for validation on edit and start.
export function quotaRows(group, apps, installResources) {
    const allocated = group?.status?.scheduling?.resources?.allocated;
    // 界面合并显示，准入仍要分别核对两个方向的实际占用和配额。
    return configuredLimits(group, installResources).map(limit => {
        const { key } = limit;
        const sum = replicas => apps.reduce((n, row) => n + (row.app ? perPod(row.app, key) * replicas(row) : NaN), 0);
        const computed = sum(row => row.replicas);
        const used = allocated?.[key] != null ? quantity(allocated[key]) : sum(admittedReplicas);
        return { ...limit, used, computed };
    });
}

// ZPK divides the module's CPU, memory and bandwidth by the installation replica
// count, independently of subsequent scaling. GPU and DaemonSet limits are per pod.
const resourceKinds = { cpu: 'cpu', memory: 'memory', [gpu]: 'gpu', [egress]: 'bandwidth' };

function resourceFields(row, quotas, option, parameters, entries, indices) {
    const replicas = row.daemon ? 1 : Math.max(1, option.replicas ?? 1);
    const overrides = option.helmValues || {};
    const spec = row.app.spec.template.spec;
    const fields = [];
    for (const quota of quotas) {
        const { key } = quota;
        if (!Object.hasOwn(resourceKinds, key)) continue;
        const kind = resourceKinds[key];
        const standard = 'W7_RESOURCE_' + kind.toUpperCase();
        const standardExists = indices.has(standard) || Object.hasOwn(overrides, standard);
        const param = parameters[kind] || (standardExists ? standard : null);
        if (!param) continue;
        if (typeof param !== 'string' || fields.some(field => field.param === param)) {
            throw new Error('制品资源参数声明无效，请检查制品配置');
        }
        const index = indices.get(param);
        // Explicit helmValues take precedence over startup parameters in the installer.
        const override = Object.hasOwn(overrides, param);
        const raw = override ? overrides[param] : entries[index]?.value;
        const divisor = key === gpu ? 1 : replicas;
        const scale = key === 'cpu' ? 1000 : 1;
        const base = key === 'memory' ? MB : isBandwidth(key) ? 1e6 : 1;
        let original = isBandwidth(key) || spec.resources?.limits?.[key] != null
            ? perPod(row.app, key) : containerTotal(spec.containers, key);
        if (override || index != null) {
            const total = Number(raw || 0) * base * scale;
            if (!Number.isSafeInteger(Math.round(total)) || total < 0 || Math.abs(total - Math.round(total)) > 1e-6) {
                throw new Error(quota.name + ' 安装参数格式错误');
            }
            original = Math.floor(Math.round(total) / divisor) / scale;
        }
        const [unit, factor] = displayUnit(key, original);
        const value = original ? String(original / factor) : '';
        const down = key === egress && quotas.find(q => q.key === ingress);
        fields.push({ ...quota, down,
            param, index, override, base, divisor, replicas, unit, factor, original, value, initial: value });
    }
    return fields;
}

function admittedReplicas(row) {
    // The scheduler omits admittedReplicas when no replicas have been admitted.
    return row.admission ? (row.admission.admittedReplicas ?? 0) : row.replicas;
}

function projectedUsage(quota, row, number, copies) {
    const current = perPod(row.app, quota.key);
    const other = Math.max(0, quota.computed - current * row.replicas, quota.used - current * admittedReplicas(row));
    // Pod-level CPU and memory replace container limits. GPU keeps init reservations.
    const fixed = quota.key === gpu ? containerTotal(row.app.spec.template.spec.initContainers || [], gpu) : 0;
    return other + (number + fixed) * copies;
}

export function previewResource(field, row) {
    const { key, original, value, factor, divisor, base } = field;
    const amount = Number(value) * factor;
    const number = isBandwidth(key) ? Math.round(amount) : amount;
    const copies = Math.max(field.replicas, row.targetReplicas);
    const after = projectedUsage(field, row, number, copies);
    let error = '';
    if (value && (!/^\d+(\.\d+)?$/.test(value) || !Number.isFinite(amount) || amount <= 0)) error = '请输入正数';
    else if (key === 'cpu' && Math.abs(number * 1000 - Math.round(number * 1000)) > 1e-6) error = 'CPU 最多保留三位小数';
    else if (key === gpu && !Number.isSafeInteger(number)) error = 'GPU 数量必须为整数';
    else if (key === 'memory' && !Number.isSafeInteger(number)) error = '内存必须能换算成整数字节';
    else if (isBandwidth(key) && (!Number.isSafeInteger(number) || (value && !number) || Math.abs(number - amount) > 1e-6)) error = '带宽最多保留六位小数';
    const total = key === 'cpu' ? Math.round(number * 1000) * divisor / 1000 : number * divisor / base;
    if (!error && total > 1e9) error = '资源参数超出范围';
    for (const quota of [field, field.down]) {
        if (error || quota?.total == null) continue;
        const usage = quota === field ? after : projectedUsage(quota, row, number, copies);
        if (!Number.isFinite(usage) || !(quota.total > 0)) error = '配额或应用数据不完整，请刷新';
        else if (!number && (key !== gpu || original)) error = '已配置配额，必须设置限制';
        else if (usage > quota.total + 1e-9) error = '超额';
    }
    return { number, after, error, installValue: value ? String(total) : '' };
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

function installOptionIndex(options, row, group) {
    const { metadata, spec } = row.app;
    const label = 'w7panel.com/identifie';
    const legacy = 'w7.cc/identifie';
    const podLabels = spec.template.metadata?.labels;
    const root = group.spec?.identifie || group.spec?.addon?.name;
    const isMain = root && normalizeIdentifie(row.name) === normalizeIdentifie(root);
    const panelId = metadata.labels?.[label] || metadata.annotations?.[label] || podLabels?.[label]
        || metadata.labels?.[legacy] || metadata.annotations?.[legacy] || podLabels?.[legacy]
        || group.status?.install?.items?.find(item => item.resources?.some(resource =>
            resource.kind === row.kind && resource.name === row.name &&
            (resource.namespace || groupNamespace(group)) === row.namespace))?.identifie
        || (isMain && root);
    // Custom Helm charts may only label the subchart with its Kubernetes app name.
    const helmChild = !panelId && !isMain && (metadata.labels?.['app.kubernetes.io/name'] || podLabels?.['app.kubernetes.io/name']);
    const identifie = normalizeIdentifie(panelId || helmChild);
    if (!options?.length) throw new Error('Install 未提供安装选项');
    if (!helmChild && options.length === 1 && (!identifie || !options[0].identifie)) return 0;
    const matches = options.map((option, index) => ({ option, index })).filter(({ option }) =>
        identifie && normalizeIdentifie(option.identifie) === identifie);
    if (helmChild && (!matches.length || identifie === normalizeIdentifie(root))) {
        throw new Error('该工作负载没有对应的 Install 模块，无法单独配置');
    }
    if (matches.length !== 1) throw new Error('无法唯一匹配该应用的 Install 模块，请检查制品标识');
    return matches[0].index;
}

function startParams(app, group) {
    const annotations = app.metadata.annotations || {};
    const source = annotations['w7.cc/start-params'] || annotations['w7panel.com/start-params']
        || group?.metadata.annotations?.['w7.cc/start-params'];
    let params = [];
    if (source) {
        try { params = JSON.parse(source); } catch { throw new Error('启动参数声明解析失败'); }
    }
    return Array.isArray(params) ? params : [];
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

async function storeStartParams(panelApi, repoUrl, namespace, module) {
    if (!panelApi || !repoUrl) return [];
    try {
        // Request the installation schema without binding it to the existing group.
        const { data } = await panelApi.get('/zpk/config', {
            params: { repoUrl: configurationRepoUrl(repoUrl), namespace }, noAlert: true, timeout: 10000,
        });
        if (!Array.isArray(data)) return [];
        const matches = module ? data.filter(item => normalizeIdentifie(item.identifie) === module) : data;
        if (matches.length === 1 && Array.isArray(matches[0].startParams)) return matches[0].startParams;
    } catch { /* Private or unavailable artifacts can still use the installed metadata. */ }
    return [];
}

function startupFields(app, chart, params, option, entries, indices, storeParams) {
    const definitions = new Map();
    for (const item of [...storeParams, ...params]) {
        if (!item?.name) continue;
        const previous = definitions.get(item.name);
        definitions.set(item.name, { ...previous, ...item,
            hidden: previous?.hidden || item.hidden, lock: previous?.lock || item.lock });
    }
    const resourceKeys = Object.values(chart?.resourceConfig?.parameters || {});
    const env = app.spec.template.spec.containers.flatMap(container => container.env || []);
    const fields = [];
    for (const name of new Set([...indices.keys(), ...definitions.keys(), ...Object.keys(chart?.startParams || {})])) {
        const param = definitions.get(name) || {};
        if (param.hidden || param.lock || param.module_name || param.type?.startsWith('resource-')
            || resourceKeys.includes(name) || name.startsWith('W7_RESOURCE_') || name.endsWith('_RELEASE_NAME')
            || option.domainGroups?.some(binding => binding.param === name)
            || /^(PVC_NAME|STORAGE_SIZE|STORAGE_CLASS_NAME|STORAGE_RW_MODE|DOMAIN_HOST|DOMAIN_URL|DOMAIN_SSL_URL)$/.test(name)
            || env.some(e => e.name === name && e.valueFrom)) continue;
        const index = indices.get(name);
        // For a declared default without an override, a change appends a new Install input.
        const fallback = env.find(e => e.name === name);
        if (index == null && !fallback) continue;
        const initial = String((index == null ? fallback.value : entries[index].value) ?? '');
        let options = Array.isArray(param.options) ? param.options.map(String) : [];
        // Older store packages encode single-choice options in values_text.
        if (!Array.isArray(param.options) && (!param.type || ['text','select'].includes(param.type))
            && /^([^|]+\|)+[^|]+$/.test(param.values_text)) {
            options = param.values_text.split('|');
        }
        const type = param.type === 'textarea' ? 'textarea' : !options.length ? 'text'
            : param.type === 'multiselect' ? 'multiselect' : 'select';
        fields.push({ name, index, label: param.title || name, initial, value: initial,
            type, options, unit: param.unit, description: param.description, required: !!param.required,
            password: param.type === 'password' || /password|secret|token|private_key/i.test(name) });
    }
    return fields;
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
        quotaResources: spec.scheduling?.resourceLimits?.resources ?? {},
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
        return data.items.filter(item => matchesGroup(group, item, bootstrap)).map(item =>
            declarationRecord(group, item, {
                resource: bootstrap ? 'bootstrapinstalls' : 'installs', namespace: bootstrap ? '' : namespace, name: item.metadata.name,
            }));
    }));
    const records = lists.flat();
    if (records.length > 1) throw new Error('多个安装声明关联此应用组，无法确认来源');
    return records[0] || {
        kind: 'AppGroup', path: getAppGroupApi() + '/' + encodeURIComponent(name),
        uid, resourceVersion, scheduling: group.spec?.scheduling,
    };
}

export async function loadLifecycle(client, group, discoverUnlinked = false) {
    if (group.metadata.deletionTimestamp) return null;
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
        return record;
    } catch {
        // A failed lookup cannot establish that the group is unmanaged.
        return null;
    }
}

export async function loadInstallConfig(client, group, row, chart, apps, panelApi) {
    const ref = installReference(group);
    if (ref.resource !== 'installs') throw new Error('此应用不由 Install 管理，请通过原安装声明修改');
    const { data } = await client.get(declarationPath(ref), { noAlert: true });
    const { spec } = data;
    const record = declarationRecord(group, data, ref);
    const { path, uid, resourceVersion, quotaResources } = record;
    const quotas = apps ? quotaRows(group, apps, quotaResources) : null;
    const index = installOptionIndex(spec.installOptions, row, group);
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
    const root = normalizeIdentifie(chart?.app?.identify || group.spec?.identifie || group.spec?.addon?.name);
    const isRoot = !module || module === root || (!root && spec.installOptions.length === 1);
    const values = isRoot ? chart : chart?.[module];
    // An AppGroup-level resource declaration describes the root, not every child chart.
    const params = startParams(row.app, quotas && !isRoot ? null : group);
    const parameters = { ...values?.resourceConfig?.parameters };
    for (const param of params) {
        if (param?.type?.startsWith('resource-') && param.name) parameters[param.type.slice('resource-'.length)] ??= param.name;
    }
    const optionPath = '/spec/installOptions/' + index;
    const repoUrl = group.spec?.install?.zpkUrl || spec.repoUrl || group.spec?.addon?.repoUrl;
    const storeParams = quotas ? [] : await storeStartParams(panelApi, repoUrl, ref.namespace, module || root);
    return {
        path, name: ref.name, namespace: ref.namespace, uid, resourceVersion,
        module: option.identifie, optionPath, envPath: optionPath + '/' + key,
        hasEntries: option[key] != null, resourceRow: quotas ? row : null, quotas,
        fields: quotas ? resourceFields(row, quotas, option, parameters, entries, indices)
            : startupFields(row.app, values || chart, params, option, entries, indices, storeParams),
    };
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

export async function saveInstallConfig(client, config) {
    const patch = [];
    const additions = [];
    for (const field of config.fields) {
        if (field.value === field.initial) continue;
        if (field.required && !field.value.trim()) throw new Error(field.label + ' 为必填项');
        let { name, value } = field;
        if (config.resourceRow) {
            const { error, installValue } = previewResource(field, config.resourceRow);
            if (error) throw new Error(name + '：' + error);
            name = field.param;
            value = installValue;
            if (field.override) {
                const key = name.replaceAll('~', '~0').replaceAll('/', '~1');
                patch.push({ op: 'replace', path: config.optionPath + '/helmValues/' + key, value });
                continue;
            }
        }
        if (field.index == null) {
            additions.push({ name, value });
        } else {
            const path = config.envPath + '/' + field.index;
            patch.push({ op: 'test', path: path + '/name', value: name });
            // Kubernetes omits an empty value. JSON Patch add works for both missing and existing members.
            patch.push({ op: 'add', path: path + '/value', value });
        }
    }
    if (additions.length && !config.hasEntries) patch.push({ op: 'add', path: config.envPath, value: additions });
    else for (const value of additions) patch.push({ op: 'add', path: config.envPath + '/-', value });
    if (patch.length) return patchInstall(client, config, patch);
}

export async function patchWorkload(client, row, patch) {
    const { resourceVersion, uid } = row.app.metadata;
    if (!resourceVersion || !uid) throw new Error('工作负载版本缺失，请刷新后重试');
    return client.patch(row.path, { ...patch, metadata: { ...patch.metadata, resourceVersion, uid } }, {
        headers: { 'Content-Type': 'application/strategic-merge-patch+json' }, noAlert: true,
    });
}
