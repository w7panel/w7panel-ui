export function applicationDialogURL(data: any, token = '') {
 const query = new URLSearchParams({do: data?.path || ''});
 if (data?.namespace) query.set('namespace', data.namespace);
 if (data?.showMenu === true) query.set('showMenu', 'true');
 if (token) query.set('paneltoken', token);
 return `/dialog/appgroup/${encodeURIComponent(data.appgroup)}/micro?${query}`;
}

// Keep the namespace when navigating between pages of the same installed application.
export function applicationRouteNamespace(to: any, from: any) {
 const group = to?.params?.group;
 if (!group) return '';
 const value = to.query?.namespace ?? (group === from?.params?.group ? from?.query?.namespace : '');
 return typeof value === 'string' && /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(value) && value.length <= 63 ? value : '';
}

export function namespaceMicroAppBackend(backend: string, namespace: string) {
 if (!namespace || namespace === 'default') return backend;
 return String(backend || '').replace(/^\/panel-api\/v1\/microapp\//, `/panel-api/v1/namespaces/${encodeURIComponent(namespace)}/microapp/`);
}
