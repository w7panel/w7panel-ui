import { k8sproxy } from '@/utils/api';

export const TLS_ROUTE = 'w7panel.com/tls-route';
export const TLS_SERVICE = 'w7panel.com/tls-service';
export const TLS_PORT = 'w7panel.com/tls-port';
export const TLS_RESTORE = 'w7panel.com/tls-restore';
const managedLabel = 'w7panel.com/managed-tls-route';
const certificateAnnotations = ['cert-manager.io/cluster-issuer', 'cert-manager.io/issuer', 'cert-manager.io/renew-before', 'w7.cc/dns-profile', 'w7.cc/dns-grant'];

const ingressUrl = (namespace, name) => `/apis/networking.k8s.io/v1/namespaces/${namespace}/ingresses/${name}`;
const routeUrl = (namespace, name = '') => `/apis/gateway.networking.k8s.io/v1/namespaces/${namespace}/tlsroutes${name ? '/' + name : ''}`;

export const tlsRouteName = ingress => `w7-tls-${ingress.metadata.uid}`;

export function saveTLSCertificate(ingress) {
    const annotations = ingress.metadata.annotations || {};
    return JSON.stringify({
        tls: ingress.spec.tls || [],
        annotations: Object.fromEntries(certificateAnnotations.filter(key => annotations[key] !== undefined).map(key => [key, annotations[key]])),
    });
}

export function clearIngressCertificate(ingress) {
    delete ingress.spec.tls;
    for (const key of certificateAnnotations) delete ingress.metadata.annotations[key];
}

export function restoreIngressCertificate(ingress, saved) {
    if (!saved) return;
    const restored = JSON.parse(saved);
    if (restored.tls?.length) ingress.spec.tls = restored.tls;
    for (const key of certificateAnnotations) delete ingress.metadata.annotations[key];
    Object.assign(ingress.metadata.annotations, restored.annotations || {});
}

export function updateSavedTLSHost(ingress, host) {
    const saved = ingress.metadata.annotations?.[TLS_RESTORE];
    if (!saved) return;
    const restored = JSON.parse(saved);
    for (const entry of restored.tls || []) entry.hosts = [host];
    ingress.metadata.annotations[TLS_RESTORE] = JSON.stringify(restored);
}

export async function ingressTLSBackend(ingress) {
    const paths = ingress.spec.rules?.[0]?.http?.paths || [];
    if (!paths.length) throw new Error('SSL 透传域名没有后端路径');
    let selected;
    for (const path of paths) {
        const backend = path.backend?.service;
        if (!backend?.name) throw new Error('SSL 透传路径没有 Service 后端');
        const { data: service } = await k8sproxy.get(`/api/v1/namespaces/${ingress.metadata.namespace}/services/${backend.name}`);
        const port = service.spec?.ports?.find(item =>
            (!item.protocol || item.protocol === 'TCP') &&
            (backend.port?.name ? item.name === backend.port.name : item.port === backend.port?.number)
        )?.port;
        if (!port) throw new Error(`Service ${backend.name} 没有对应的 TCP 端口`);
        if (selected && (selected.name !== backend.name || selected.port !== port)) {
            throw new Error('SSL 透传要求该域名所有路径使用同一个后端');
        }
        selected = { name: backend.name, port };
    }
    return selected;
}

async function replaceManagedRoute(route) {
    const owner = route.metadata.ownerReferences?.find(item => item.kind === 'Ingress');
    if (!owner) throw new Error(`TLSRoute ${route.metadata.namespace}/${route.metadata.name} 缺少 Ingress 归属`);
    const namespace = route.metadata.namespace;
    const { data: ingress } = await k8sproxy.get(ingressUrl(namespace, owner.name));
    const originalIngress = JSON.parse(JSON.stringify(ingress));
    let rootName = '';
    let originalChildren = '';
    try {
    if (ingress.metadata.labels?.['w7.cc/ingress-rootname']) {
        rootName = ingress.metadata.labels['w7.cc/ingress-rootname'];
        const { data: root } = await k8sproxy.get(ingressUrl(namespace, rootName));
        originalChildren = root.metadata.annotations?.['w7.cc/child-hosts'] || '[]';
        const children = JSON.parse(root.metadata.annotations?.['w7.cc/child-hosts'] || '[]');
        const child = children.find(item => `${rootName}-${item.name}` === ingress.metadata.name);
        if (!child) throw new Error(`未找到 TLSRoute ${route.metadata.name} 的子域名配置`);
        const restored = child.tlsRestore ? JSON.parse(child.tlsRestore) : {};
        restoreIngressCertificate(ingress, child.tlsRestore);
        ingress.metadata.annotations[TLS_ROUTE] = 'termination';
        delete ingress.metadata.annotations[TLS_SERVICE];
        delete ingress.metadata.annotations[TLS_PORT];
        delete ingress.metadata.annotations[TLS_RESTORE];
        await k8sproxy.put(ingressUrl(namespace, ingress.metadata.name), ingress);
        child.tlsRoute = 'termination';
        child.autoSsl = restored.autoSsl || false;
        child.dnsProfileId = restored.dnsProfileId || '';
        child.dnsGrant = restored.dnsGrant || '';
        delete child.tlsService;
        delete child.tlsPort;
        await k8sproxy.patch(ingressUrl(namespace, rootName), { metadata: { annotations: { 'w7.cc/child-hosts': JSON.stringify(children) } } }, { headers: { 'Content-Type': 'application/merge-patch+json' } });
    } else {
        restoreIngressCertificate(ingress, ingress.metadata.annotations?.[TLS_RESTORE]);
        ingress.metadata.annotations[TLS_ROUTE] = 'termination';
        delete ingress.metadata.annotations[TLS_SERVICE];
        delete ingress.metadata.annotations[TLS_PORT];
        delete ingress.metadata.annotations[TLS_RESTORE];
        await k8sproxy.put(ingressUrl(namespace, ingress.metadata.name), ingress);
    }
    await k8sproxy.delete(routeUrl(namespace, route.metadata.name));
    return { route, originalIngress, rootName, originalChildren };
    } catch (error) {
        if (rootName && originalChildren) await k8sproxy.patch(ingressUrl(namespace, rootName), { metadata: { annotations: { 'w7.cc/child-hosts': originalChildren } } }, { headers: { 'Content-Type': 'application/merge-patch+json' } }).catch(() => {});
        const { data: latest } = await k8sproxy.get(ingressUrl(namespace, owner.name)).catch(() => ({ data: null }));
        if (latest) {
            latest.spec = originalIngress.spec;
            latest.metadata.annotations = originalIngress.metadata.annotations;
            await k8sproxy.put(ingressUrl(namespace, owner.name), latest).catch(() => {});
        }
        throw error;
    }
}

export async function createTLSRoute(ingress) {
    const namespace = ingress.metadata.namespace;
    const host = ingress.spec.rules?.[0]?.host;
    const name = tlsRouteName(ingress);
    const backend = await ingressTLSBackend(ingress);
    const { data } = await k8sproxy.get('/apis/gateway.networking.k8s.io/v1/tlsroutes');
    const managedConflicts = [];
    for (const route of data?.items || []) {
        if (!route.spec?.parentRefs?.some(ref => ref.name === 'gateway' && (ref.namespace === 'higress-system' || (!ref.namespace && route.metadata.namespace === 'higress-system')) && (!ref.sectionName || ref.sectionName === 'tls'))) continue;
        if (!route.spec?.hostnames?.includes(host) || (route.metadata.namespace === namespace && route.metadata.name === name)) continue;
        if (route.metadata.namespace !== namespace || route.metadata.labels?.[managedLabel] !== 'true') {
            throw new Error(`host ${host} 已被 TLSRoute ${route.metadata.namespace}/${route.metadata.name} 使用`);
        }
        managedConflicts.push(route);
    }
    if (managedConflicts.length > 1) throw new Error(`host ${host} 存在多个面板托管 TLSRoute，请先清理冲突`);
    const manifest = {
        apiVersion: 'gateway.networking.k8s.io/v1', kind: 'TLSRoute',
        metadata: {
            name, namespace,
            labels: { [managedLabel]: 'true' },
            ownerReferences: [{ apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', name: ingress.metadata.name, uid: ingress.metadata.uid, controller: true }],
        },
        spec: {
            hostnames: [host],
            parentRefs: [{ name: 'gateway', namespace: 'higress-system', sectionName: 'tls' }],
            rules: [{ backendRefs: [backend] }],
        },
    };
    let change;
    try {
        const { data: existing } = await k8sproxy.get(routeUrl(namespace, name), { noAlert: true });
        manifest.metadata.resourceVersion = existing.metadata.resourceVersion;
        const { data: updated } = await k8sproxy.put(routeUrl(namespace, name), manifest);
        change = { previous: existing, name, generation: updated?.metadata?.generation || 0 };
    } catch (error) {
        if (error?.response?.status !== 404) throw error;
        const { data: created } = await k8sproxy.post(routeUrl(namespace), manifest);
        change = { previous: null, name, generation: created?.metadata?.generation || 0 };
    }
    try {
        if (managedConflicts.length) change.replaced = await replaceManagedRoute(managedConflicts[0]);
    } catch (error) {
        await rollbackTLSRoute(ingress, change).catch(() => {});
        throw error;
    }
    return change;
}

export async function waitForTLSRoute(ingress, change) {
    for (let attempt = 0; attempt < 20; attempt++) {
        const { data: route } = await k8sproxy.get(routeUrl(ingress.metadata.namespace, change.name), { noAlert: true });
        const parent = route.status?.parents?.find(item => item.parentRef?.name === 'gateway' && item.parentRef?.namespace === 'higress-system' && item.parentRef?.sectionName === 'tls');
        const conditions = parent?.conditions || [];
        const current = conditions.filter(item => !item.observedGeneration || Number(item.observedGeneration) >= change.generation);
        const failed = current.find(item => (item.type === 'Accepted' || item.type === 'ResolvedRefs') && item.status === 'False');
        if (failed) throw new Error(`TLSRoute 未就绪：${failed.message || failed.reason}`);
        if (current.some(item => item.type === 'Accepted' && item.status === 'True') && !current.some(item => item.type === 'ResolvedRefs' && item.status !== 'True')) return;
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error('TLSRoute 等待 Gateway 接受超时');
}

export async function rollbackTLSRoute(ingress, change) {
    if (!change) return;
    if (change.previous) {
        const { data: latest } = await k8sproxy.get(routeUrl(ingress.metadata.namespace, change.name));
        latest.spec = change.previous.spec;
        latest.metadata.labels = change.previous.metadata.labels;
        latest.metadata.ownerReferences = change.previous.metadata.ownerReferences;
        await k8sproxy.put(routeUrl(ingress.metadata.namespace, change.name), latest);
    } else await k8sproxy.delete(routeUrl(ingress.metadata.namespace, change.name));
    if (!change.replaced) return;
    const { route, originalIngress, rootName, originalChildren } = change.replaced;
    const namespace = route.metadata.namespace;
    if (rootName) await k8sproxy.patch(ingressUrl(namespace, rootName), { metadata: { annotations: { 'w7.cc/child-hosts': originalChildren } } }, { headers: { 'Content-Type': 'application/merge-patch+json' } });
    const { data: latest } = await k8sproxy.get(ingressUrl(namespace, originalIngress.metadata.name));
    latest.spec = originalIngress.spec;
    latest.metadata.annotations = originalIngress.metadata.annotations;
    await k8sproxy.put(ingressUrl(namespace, originalIngress.metadata.name), latest);
    const restoredRoute = JSON.parse(JSON.stringify(route));
    for (const field of ['resourceVersion', 'uid', 'creationTimestamp', 'generation', 'managedFields']) delete restoredRoute.metadata[field];
    delete restoredRoute.status;
    await k8sproxy.post(routeUrl(namespace), restoredRoute).catch(error => { if (error?.response?.status !== 409) throw error; });
}

export async function deleteTLSRoute(ingress) {
    try { await k8sproxy.delete(routeUrl(ingress.metadata.namespace, tlsRouteName(ingress))); }
    catch (error) { if (error?.response?.status !== 404) throw error; }
}
