import { quantity } from './resource-quota.mjs';

const upload = 'kubernetes.io/egress-bandwidth';
const download = 'kubernetes.io/ingress-bandwidth';
const disk = 'sysrunc.io/rootfs-disk-size';
const memoryUnits = ['Gi', 'Mi'];

const compute = [
    { key: 'cpu', label: 'CPU', placeholder: 'CPU核数', units: ['核', 'm'], pair: ['cpuRequest', 'cpu'], labels: ['预留', '上限'] },
    { key: 'memory', label: '内存', placeholder: '内存大小', units: memoryUnits, pair: ['memoryRequest', 'memory'], labels: ['预留', '上限'] },
];
const bandwidth = { key: 'up', label: '带宽', units: ['Mbps', 'Gbps', 'kbps', 'bps'], pair: ['up', 'down'], labels: ['上行', '下行'] };
const storage = { key: 'disk', label: '系统盘', placeholder: '系统盘大小', units: memoryUnits, pair: ['disk'] };

export function resourceRows(form) {
    if (!form.pod) return compute;
    const rows = form.customBandwidth ? [...compute] : [...compute, bandwidth];
    if (form.hasDisk) rows.push(storage);
    return rows;
}

export function resourceUnitLabel(unit) {
    return unit === 'm' ? '毫核' : unit;
}

function suffix(unit) {
    return unit === '核' ? '' : unit.replace(/bps$/, '');
}

export function resourceUnitFactor(unit) {
    return quantity('1' + suffix(unit));
}

// 容器明细、Pod 最小值和配额统计都计入初始化容器。
export function podContainers({ containers = [], initContainers } = {}) {
    return initContainers?.length ? containers.concat(initContainers) : containers;
}

export function containerTotal(containers, key, kind = 'limits') {
    const total = containers.reduce((sum, { resources }) => {
        const limit = resources?.limits?.[key];
        // Kubernetes 对仅设置上限的资源默认使用该上限作为预留，显式的 0 仍保留。
        return sum + quantity(kind === 'requests' ? resources?.requests?.[key] ?? limit : limit);
    }, 0);
    // 避免 100m + 200m 的浮点尾差使 0.3 核无法通过下限校验。
    return key === 'cpu' ? Number(total.toPrecision(12)) : total;
}

export function podResourceMinima(spec) {
    const containers = podContainers(spec);
    const minima = {};
    for (const { key } of compute) {
        minima[key] = containerTotal(containers, key);
        minima[key + 'Request'] = containerTotal(containers, key, 'requests');
    }
    return minima;
}

export function podMinimumError(resources, minima) {
    for (const { key, label } of compute) {
        for (const kind of ['limits', 'requests']) {
            const value = resources?.[kind]?.[key];
            const request = kind === 'requests';
            const minimum = minima[request ? key + 'Request' : key];
            if (value == null || !(quantity(value) < minimum)) continue;
            const unit = key === 'cpu' ? '核' : minimum >= 1024 ** 3 ? 'Gi' : 'Mi';
            const field = request ? '预留不能低于容器预留之和' : '上限不能低于容器限制之和';
            return `${label} ${field} ${minimum / resourceUnitFactor(unit)} ${unit}`;
        }
    }
    return '';
}

function readRow(form, row, raw) {
    const values = raw.map(value => value == null ? '' : String(value));
    const present = values.filter(Boolean);
    const rawUnit = value => value.match(/[a-zA-Z]+$/)?.[0] || '';
    // 每行共用一个单位，混合单位优先用较小的单位，避免将小数截断。
    const units = present.map(rawUnit);
    const options = row.units.filter(unit => units.includes(suffix(unit)));
    // 旧配置中的其他容量单位按实际字节数换算，非整 Gi 优先显示 Mi。
    if (row.units === memoryUnits && present.some(value => !memoryUnits.includes(rawUnit(value)) && quantity(value) % 1024 ** 3)) {
        options.push('Mi');
    }
    const unit = options.sort((a, b) => resourceUnitFactor(a) - resourceUnitFactor(b))[0] || row.units[0];
    form[row.key + 'Dw'] = unit;
    row.pair.forEach((key, i) => {
        const value = values[i];
        if (!value) form[key] = '';
        else if (rawUnit(value) === suffix(unit)) form[key] = value.replace(/[a-zA-Z]+$/, '');
        else form[key] = String(quantity(value) / resourceUnitFactor(unit));
    });
    if (present.length === 2 && quantity(present[0]) !== quantity(present[1])) form.merged = false;
}

export function resourceForm(resources, annotations, customBandwidth = false) {
    const form = { merged: true, pod: annotations !== undefined, hasDisk: !!annotations?.[disk] };
    for (const row of compute) readRow(form, row, [resources?.requests?.[row.key], resources?.limits?.[row.key]]);
    // 任务按分组配额单独编辑带宽，隐藏的方向不参与合并与回写。
    if (customBandwidth) form.customBandwidth = true;
    if (form.pod && !customBandwidth) readRow(form, bandwidth, [annotations[upload], annotations[download]]);
    if (form.hasDisk) readRow(form, storage, [annotations[disk]]);
    return form;
}

// 合并优先采用上限和上行值，单侧配置沿用有值的一侧。
export function mergedValue(form, row) {
    return form[row.key] || row.pair.map(key => form[key]).find(Boolean) || '';
}

export function mergeRow(form, row, value = mergedValue(form, row)) {
    for (const key of row.pair) form[key] = value;
}

function writeValue(target, key, value, unit) {
    if (value === '') delete target[key];
    else if (value !== undefined) target[key] = value + suffix(unit);
}

function hasGpu(resources) {
    return resources?.requests?.['nvidia.com/gpu'] != null || resources?.limits?.['nvidia.com/gpu'] != null;
}

export function gpuForm(resources, pod, pluginRuntime) {
    const gpu = key => resources?.requests?.[key] ?? resources?.limits?.[key];
    // runtimeClassName 属于 Pod。仅旧配置未声明任何 GPU 资源时才以它作为开关默认值。
    const runtimeOnly = (pod?.runtimeClassName === 'nvidia' || pluginRuntime === 'nvidia')
        && ![...(pod?.containers || []), ...(pod?.initContainers || [])].some(item => hasGpu(item.resources));
    return {
        gpuEnabled: hasGpu(resources) || runtimeOnly,
        gpuNumber: String(gpu('nvidia.com/gpu') ?? 0),
        gpuCompute: String(gpu('nvidia.com/gpucores') ?? 0),
        gpuVm: String(quantity(gpu('nvidia.com/gpumem'))),
    };
}

export function containerResources(form, limitsOnly = false) {
    const result = { limits: {}, requests: {} };
    for (const { key } of compute) {
        writeValue(result.limits, key, form[key], form[key + 'Dw']);
        if (!limitsOnly) writeValue(result.requests, key, form[key + 'Request'], form[key + 'Dw']);
    }
    if (form.gpuEnabled) {
        for (const target of [result.limits, result.requests]) {
            target['nvidia.com/gpu'] = form.gpuNumber || '0';
            target['nvidia.com/gpumem'] = form.gpuVm || '0';
            target['nvidia.com/gpucores'] = form.gpuCompute || '0';
        }
    }
    return result;
}

export function applyPodResources(template, form) {
    const resources = containerResources(form);
    for (const kind of ['requests', 'limits']) {
        if (Object.keys(resources[kind]).length) {
            template.spec.resources ??= {};
            template.spec.resources[kind] ??= {};
        }
        const target = template.spec.resources?.[kind];
        if (!target) continue;
        for (const { key } of compute) {
            // 回显混用不同单位的请求和上限时，保留未修改的原始数量字符串。
            const value = resources[kind][key];
            if (value === undefined) delete target[key];
            else if (target[key] == null || quantity(target[key]) !== quantity(value)) target[key] = value;
        }
    }
    if (form.up || form.down) {
        template.metadata ??= {};
        template.metadata.annotations ??= {};
    }
    const annotations = template.metadata?.annotations;
    if (!annotations) return;
    writeValue(annotations, upload, form.up, form.upDw);
    writeValue(annotations, download, form.down, form.upDw);
    if (form.hasDisk) writeValue(annotations, disk, form.disk, form.diskDw);
}

// 只更新 Pod 表单中变化的字段。合并补丁用 null 清除原值，保留容器和其他资源声明。
export function podTemplateChanges(original, next) {
    const changes = (before, after, keys) => {
        const result = {};
        for (const key of keys) {
            const a = before?.[key], b = after?.[key];
            if (a === b || (a != null && b != null && quantity(a) === quantity(b))) continue;
            result[key] = b ?? null;
        }
        return result;
    };
    const template = {};
    for (const kind of ['requests', 'limits']) {
        const diff = changes(original.spec.resources?.[kind], next.spec.resources?.[kind], ['cpu', 'memory']);
        if (!Object.keys(diff).length) continue;
        template.spec ??= { resources: {} };
        template.spec.resources[kind] = diff;
    }
    const annotations = changes(original.metadata?.annotations, next.metadata?.annotations, [upload, download, disk]);
    if (Object.keys(annotations).length) template.metadata = { annotations };
    return template;
}

export function resourceError(form) {
    for (const row of resourceRows(form)) {
        const values = row.pair.map(key => form[key]);
        if (values.some(value => value !== '' && (!Number.isFinite(Number(value)) || Number(value) < 0))) {
            return row.label + ' 必须是非负数';
        }
        if (compute.includes(row) && values.every(value => value !== '') && Number(values[0]) > Number(values[1])) {
            return row.label + ' 的预留不能超过上限';
        }
    }
    return '';
}

export function resourceSummary(form) {
    return resourceRows(form).map(row => {
        const unit = resourceUnitLabel(form[row.key + 'Dw']);
        const values = row.pair.map(key => form[key] === '' ? '-' : form[key] + ' ' + unit);
        const text = values[0] === values.at(-1) ? values[0]
            : values.map((value, i) => row.labels[i] + ' ' + value).join(' / ');
        return { label: row.label, text };
    });
}
