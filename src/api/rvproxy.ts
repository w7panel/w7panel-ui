import { k8sproxy } from '@/utils/api';

export function rvProxyPath(namespace: string, name?: string) {
    const collection = `/apis/w7panel.com/v1alpha1/namespaces/${encodeURIComponent(namespace)}/rvproxies`;
    return name ? `${collection}/${encodeURIComponent(name)}` : collection;
}

export function matchesRvProxyRegistry(ingress: any, registry: {name: string; type: string}) {
    if (!registry.name) return false;
    const { annotations = {}, labels = {} } = ingress.metadata || {};
    const destination = annotations.destination || labels.destination;
    const qualified = annotations['higress.io/destination'] || labels['higress.io/destination'];
    return qualified ? qualified === `${registry.name}.${registry.type}` : destination === registry.name;
}

export function listRvProxyIngresses(namespace: string) {
    return k8sproxy.get(`/apis/networking.k8s.io/v1/namespaces/${encodeURIComponent(namespace)}/ingresses`, {
        params: { labelSelector: 'higress.io/resource-definer=higress' },
    }).then(res => res?.data?.items || []);
}
