// Keep this discovery address aligned with the internal micro-app token issuer.
export const MICROAPP_OIDC_ISSUER = 'http://w7panel-offline.default.svc.cluster.local:8000/panel-api/v1/oidc';
export const MICROAPP_OIDC_ENDPOINT = `${MICROAPP_OIDC_ISSUER}/.well-known/openid-configuration`;

export function normalizeWujieSystemProps(frontProps = {}, appgroup) {
  const props = frontProps || {};
  const cloudUserinfo = props.cloud_userinfo || {};
  const group = appgroup ?? props.appgroup ?? props.groupName ?? props.group;
  return {
    ...props,
    ...(group !== undefined ? { appgroup: group, groupName: group, group: appgroup ?? props.group ?? group } : {}),
    cloud_userinfo: {
      uid: cloudUserinfo.uid ?? props.cloud_uid ?? '',
      openid: cloudUserinfo.openid ?? props.openid ?? '',
      nickname: cloudUserinfo.nickname ?? props.nickname ?? '',
    },
    oidc_endpoint: MICROAPP_OIDC_ENDPOINT,
  };
}

// Callers keep their own lifecycle guards after awaiting this request.
export async function loadWujieSystemProps(api, { name, namespace, appgroup, ignoreError = true } = {}) {
  const path = name ? `/microapp/${encodeURIComponent(name)}/frontprops` : '/microapp/global-frontprops';
  const options = { noAlert: true, ...(namespace ? { params: { namespace } } : {}) };
  let data;
  try {
    const response = await api.get(path, options);
    data = response?.data;
  } catch (error) {
    if (!ignoreError) throw error;
  }
  return normalizeWujieSystemProps(data, appgroup);
}

function resolveFrontendPropTemplates(frontendProps, systemProps) {
  return Object.fromEntries(Object.entries(frontendProps || {}).map(([name, value]) => {
    const match = typeof value === 'string' ? value.match(/^\$\{system\.([A-Za-z0-9_]+)\}$/) : null;
    const resolved = match ? systemProps[match[1]] : undefined;
    return [name, resolved !== undefined && resolved !== null && resolved !== '' ? resolved : value];
  }));
}

// Runtime overrides retain the existing page context priority.
// Canonical system aliases and frontend_props always use normalized values.
// The market keeps its existing contract of exposing credentials only in frontend_props.
export function createWujieProps(systemProps, props = {}, { frontendOnly = false, overrides = {} } = {}) {
  const normalized = normalizeWujieSystemProps(systemProps);
  const result = {
    ...props,
    ...(!frontendOnly ? normalized : {}),
    ...overrides,
    frontend_props: {
      ...resolveFrontendPropTemplates({ ...props.frontend_props, ...overrides.frontend_props }, normalized),
      ...normalized,
    },
    ...(!frontendOnly ? {
      cloud_userinfo: normalized.cloud_userinfo,
      oidc_endpoint: normalized.oidc_endpoint,
      ...(normalized.appgroup !== undefined ? { appgroup: normalized.appgroup, groupName: normalized.appgroup, group: normalized.group } : {}),
    } : {}),
    is_sub_cluster: normalized.is_sub_cluster === true,
  };
  // Older ZPK menus included the Helm release in generated runtime props.
  if (normalized.appgroup) delete result.releaseName;
  return result;
}
