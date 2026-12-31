import { quantity } from './resource-quota.mjs';

function rootfsVolumeNames(template) {
    const raw = template.metadata?.annotations?.['sysbox/rootfs-rw-layer'];
    if (!raw) return;
    let layers;
    try { layers = JSON.parse(raw); } catch { return; }
    if (Array.isArray(layers)) return new Set(layers.map(layer => layer?.volumeName).filter(Boolean));
}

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
        const app = row.app;
        if (!app?.spec?.template) continue;
        const rootfs = rootfsVolumeNames(app.spec.template);
        if (!rootfs?.size) continue;
        const namespace = app.metadata?.namespace || row.namespace;
        for (const volume of app.spec.template.spec?.volumes || []) {
            if (rootfs.has(volume.name)) add(namespace, volume.persistentVolumeClaim?.claimName);
        }
        if (row.kind === 'StatefulSet') {
            for (const claim of app.spec.volumeClaimTemplates || []) {
                if (rootfs.has(claim.metadata?.name)) add(namespace, claim.metadata.name + '-' + row.name, true);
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

export async function associatedDiskCapacity(resources, get) {
    const claims = await associatedClaims(resources, get);
    if (!claims.length) return null;
    let total = 0;
    for (const pvc of claims) {
        // 所有存储类均使用 PVC 绑定容量。任一卷数据不完整时不展示部分总量。
        if (!pvc || pvc.metadata?.deletionTimestamp || (pvc.status?.phase && pvc.status.phase !== 'Bound')) return null;
        const bytes = quantity(pvc.status?.capacity?.storage);
        if (!Number.isFinite(bytes) || bytes <= 0) return null;
        total += bytes;
    }
    return total;
}
