import { quantity } from './resource-quota.mjs';

// 共享 PVC 只计一次。工作负载可以跨空间，不能只按卷名去重。
async function associatedClaims(resources, get) {
    const claims = new Map();
    function add(namespace, name, template = false) {
        if (!namespace || !name) return;
        if (!claims.has(namespace)) claims.set(namespace, { names: new Set(), templates: new Set() });
        const { names, templates } = claims.get(namespace);
        if (template) templates.add(name);
        else names.add(name);
    }
    for (const row of resources) {
        if (row.api === 'v1' && row.kind === 'PersistentVolumeClaim') add(row.namespace, row.name);
        const app = row.app;
        if (!app) continue;
        const namespace = app.metadata?.namespace || row.namespace;
        for (const volume of app.spec.template.spec.volumes || []) {
            add(namespace, volume.persistentVolumeClaim?.claimName);
        }
        if (row.kind === 'StatefulSet') {
            for (const claim of app.spec.volumeClaimTemplates || []) {
                if (claim.metadata?.name) add(namespace, claim.metadata.name + '-' + row.name, true);
            }
        }
    }
    const groups = await Promise.all(Array.from(claims, async ([namespace, { names, templates }]) => {
        const path = '/api/v1/namespaces/' + encodeURIComponent(namespace) + '/persistentvolumeclaims';
        if (!templates.size) return Promise.all(Array.from(names, name => get(path + '/' + encodeURIComponent(name))));
        // StatefulSet 的卷名带副本序号。以实际存在的 PVC 为准，停用时也能统计保留的卷。
        const items = (await get(path))?.items;
        if (!Array.isArray(items)) return null;
        const byName = new Map();
        for (const pvc of items) {
            const name = pvc.metadata?.name;
            if (!name || (pvc.metadata.namespace && pvc.metadata.namespace !== namespace)) continue;
            const prefix = name.match(/^(.+)-\d+$/)?.[1];
            if (templates.has(prefix)) names.add(name);
            if (names.has(name)) byName.set(name, pvc);
        }
        return Array.from(names, name => byName.get(name));
    }));
    return groups.flat();
}

function isLocalPath(provisioner, storageClassName) {
    return provisioner ? provisioner === 'rancher.io/local-path' : storageClassName === 'local-path';
}

function localVolumeNode(pvc, pv) {
    const selected = pvc.metadata?.annotations?.['volume.kubernetes.io/selected-node'];
    if (selected) return selected;
    const terms = pv.spec.nodeAffinity?.required?.nodeSelectorTerms || [];
    const hosts = terms.flatMap(term => term.matchExpressions || [])
        .filter(expr => expr.key === 'kubernetes.io/hostname' && expr.operator === 'In')
        .flatMap(expr => expr.values || []);
    return new Set(hosts).size === 1 ? hosts[0] : null;
}

// local-path 的 PVC 容量是申请值。先核对绑定关系，再用卷的宿主机路径定位文件系统。
async function diskSource(pvc, get) {
    if (!pvc || pvc.metadata?.deletionTimestamp || (pvc.status?.phase && pvc.status.phase !== 'Bound')) return null;
    const annotations = pvc.metadata?.annotations;
    const provisioner = annotations?.['volume.kubernetes.io/storage-provisioner']
        || annotations?.['volume.beta.kubernetes.io/storage-provisioner'];
    const { storageClassName, volumeName } = pvc.spec || {};
    const local = isLocalPath(provisioner, storageClassName);
    const capacity = { bytes: quantity(pvc.status?.capacity?.storage) };
    // 面板默认的 Longhorn 存储类为 disk-default。已知独立卷无需 PV 查询权限。
    const longhornClass = storageClassName === 'longhorn' || storageClassName === 'disk-default';
    if (!local && (provisioner || longhornClass || !volumeName)) return capacity;
    if (!volumeName) return null;
    const pv = await get('/api/v1/persistentvolumes/' + encodeURIComponent(volumeName));
    if (!pv?.spec || pv.metadata?.deletionTimestamp || (pv.status?.phase && pv.status.phase !== 'Bound')) return null;
    const ref = pv.spec.claimRef;
    if (ref && ['uid', 'namespace', 'name'].some(key => ref[key] && ref[key] !== pvc.metadata?.[key])) return null;

    const driver = pv.spec.csi?.driver || pv.metadata?.annotations?.['pv.kubernetes.io/provisioned-by'];
    if (!isLocalPath(driver || provisioner, pv.spec.storageClassName || storageClassName)) return capacity;
    const node = localVolumeNode(pvc, pv);
    const path = pv.spec.local?.path || pv.spec.hostPath?.path;
    if (!node || typeof path !== 'string' || !path.startsWith('/') || path.split('/').includes('..')) return null;
    return { node, path };
}

async function nodeFilesystems(node, query) {
    const end = Math.floor(Date.now() / 1000);
    const response = await query({
        query: `node_filesystem_size_bytes{job="default/w7panel-metrics-node-exporter",instance=${JSON.stringify(node)}}`,
        start: end - 60, end, step: 60,
    });
    return Array.isArray(response?.data?.result) ? response.data.result : [];
}

// 选择完整路径前缀中最深的挂载点，/data 不能匹配 /data2。
function filesystemForPath(series, node, path) {
    let match;
    for (const sample of series) {
        const { instance, mountpoint } = sample?.metric || {};
        if (instance !== node || typeof mountpoint !== 'string' || !mountpoint.startsWith('/')) continue;
        if (mountpoint !== '/' && path !== mountpoint && !path.startsWith(mountpoint + '/')) continue;
        if (!match || mountpoint.length > match.metric.mountpoint.length) match = sample;
    }
    if (!match?.metric.device || match.metric.device_error === '1' || !Array.isArray(match.values)) return null;
    return { device: match.metric.device, bytes: Number(match.values?.at(-1)?.[1]) };
}

export async function associatedDiskCapacity(resources, get, query) {
    const claims = await associatedClaims(resources, get);
    const sources = await Promise.all(claims.map(pvc => diskSource(pvc, get)));
    if (!sources.length || sources.some(source => !source)) return null;
    const nodes = new Set(sources.map(source => source.node).filter(Boolean));
    const filesystems = new Map();
    await Promise.all(Array.from(nodes, async node => {
        filesystems.set(node, await nodeFilesystems(node, query));
    }));
    const devices = new Set();
    let total = 0;
    for (const source of sources) {
        let { bytes, node, path } = source;
        if (node) {
            const fs = filesystemForPath(filesystems.get(node), node, path);
            if (!fs) return null;
            const key = node + ':' + fs.device;
            if (devices.has(key)) continue;
            devices.add(key);
            bytes = fs.bytes;
        }
        // 任一卷缺失数据时，不把部分容量当作总量。
        if (!Number.isFinite(bytes) || bytes <= 0) return null;
        total += bytes;
    }
    return total;
}
