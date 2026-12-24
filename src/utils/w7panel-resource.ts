export const W7PANEL_RESOURCE_NAMESPACE = 'default';

export const MICROAPP_API = `/apis/w7panel.com/v1alpha1/namespaces/${W7PANEL_RESOURCE_NAMESPACE}/microapps`;
export const APPGROUP_API = `/apis/w7panel.com/v1alpha1/appgroups`;

export const RESOURCE_GROUP_LABEL = 'w7panel.com/group-name';
export const RESOURCE_IDENTIFIE_LABEL = 'w7panel.com/identifie';
export const MICROAPP_PRESENTATION_KEY_LABEL = 'addon.w7panel.com/presentation-key';
export const MICROAPP_PRESENTATION_MODE_ANNOTATION = 'addon.w7panel.com/presentation-mode';
export const DENY_DELETE_ANNOTATION = 'addon.w7panel.com/deny-delete';
export const REQUIRE_HTTPS_ANNOTATION = 'addon.w7panel.com/require-https';

export const MICROAPP_MANIFEST_TYPE_ANNOTATION = 'addon.w7panel.com/manifest-type';
export const SSL_REDIRECT_ANNOTATION = 'addon.w7panel.com/ssl-redirect';

export const getTopAppGroupName = getResourceGroupName;

export interface TopAppRouteIdentity {
  name?: string;
  appGroupName?: string;
  namespace?: string;
}

export function mapTopAppResourceToMenuItem(resource: any) {
  const bindings = Array.isArray(resource?.spec?.bindings)
    ? resource.spec.bindings
    : [];

  return {
    title: resource?.metadata?.annotations?.title || resource?.spec?.title,
    name: String(resource?.metadata?.name || ''),
    appGroupName: getTopAppGroupName(resource),
    namespace: resource?.metadata?.namespace || W7PANEL_RESOURCE_NAMESPACE,
    roles: bindings
      .filter((binding: any) => binding?.support === 'thirdparty_cd')
      .map((binding: any) => binding?.name),
  };
}

export function findTopAppByRouteGroup<T extends TopAppRouteIdentity>(
  items: T[] = [],
  routeGroup: unknown,
) {
  const value = String(routeGroup || '');
  if(!value) return undefined;
  return items.find(item => String(item?.appGroupName || '') === value)
    || items.find(item => (item.namespace || W7PANEL_RESOURCE_NAMESPACE) === W7PANEL_RESOURCE_NAMESPACE
      && item.appGroupName && item.name === value && value === `${item.appGroupName}-root`);
}

export function resolveWujieFileAppGroup(
  hostAppGroup: unknown,
  payloadAppGroup: unknown,
  routeGroup: unknown,
  isTopAppRoute = false,
) {
  const resolved = String(hostAppGroup || payloadAppGroup || '');
  if(resolved || isTopAppRoute) return resolved;
  return String(routeGroup || '');
}

export function isCurrentAppGroupRequest(
  requestId: number,
  currentRequestId: number,
  requestedAppGroup: unknown,
  currentAppGroup: unknown,
) {
  return requestId === currentRequestId
    && String(requestedAppGroup || '') === String(currentAppGroup || '');
}

export function resourceListWithLabelSelector(api: string, selector: string) {
  return `${api}?labelSelector=${encodeURIComponent(selector)}`;
}

export function getResourceGroupName(resource: any) {
  return resource?.metadata?.labels?.[RESOURCE_GROUP_LABEL] || '';
}

async function loadNamedResources(k8sClient: any, api: string, names: string[]) {
  const uniqueNames = [...new Set(names.map(name => String(name || '').trim()).filter(Boolean))];
  const responses = await Promise.all(uniqueNames.map(name => k8sClient.get(
    `${api}/${encodeURIComponent(name)}`,
    { noAlert: true },
  ).catch(()=>null)));
  return responses.map(response => response?.data).filter(Boolean);
}

export async function loadResourcesByGroupNames(
  k8sClient: any,
  api: string,
  groupNames: string[],
) {
  const uniqueNames = [...new Set(groupNames.map(name => String(name || '').trim()).filter(Boolean))];
  if(!uniqueNames.length) return [];
  if (api === APPGROUP_API) return loadNamedResources(k8sClient, api, uniqueNames);
  if (uniqueNames.some(name => !/^[a-z0-9][a-z0-9.-]{0,62}$/.test(name))) return [];
  const selector = `${RESOURCE_GROUP_LABEL} in (${uniqueNames.join(',')})`;
  const response = await k8sClient.get(resourceListWithLabelSelector(api, selector), { noAlert: true }).catch((error: any)=>{
    if (api === '/apis/w7panel.com/v1alpha1/microapps' && error?.response?.status === 403) throw error;
    return null;
  });
  return (response?.data?.items || []).filter((item: any) => uniqueNames.includes(getResourceGroupName(item)));
}
