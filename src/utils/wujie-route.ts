export function getWujieRoutePrefix(frontendUrl: unknown) {
  const index = String(frontendUrl || '');
  const prefix: Record<string, string> = {
    // index: index + 'index.html',
    index: index,
    other: index,
  };

  try {
    if (index && typeof window !== 'undefined') {
      const absoluteIndex = new URL(index, window.location.origin).href;
      if (absoluteIndex !== index) {
        prefix.absoluteIndex = absoluteIndex;
        prefix.absoluteOther = absoluteIndex;
      }
    }
  } catch {}

  return prefix;
}

export function normalizeWujieSyncRoute(value: unknown, prefix: Record<string, string> = {}, decode = true) {
  const rawValue = Array.isArray(value) ? value[0] : value;
  if (!rawValue) {
    return '';
  }

  let route = String(rawValue);
  if (decode) {
    try {
      route = decodeURIComponent(route);
    } catch {}
  }

  Object.entries(prefix)
    .filter(([, longPath]) => longPath)
    .sort((a, b) => b[1].length - a[1].length)
    .some(([shortPath, longPath]) => {
      const token = `{${shortPath}}`;
      if (route.startsWith(token)) {
        route = route.replace(token, longPath);
        return true;
      }
      return false;
    });

  Object.values(prefix)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .some((longPath) => {
      if (route.startsWith(longPath)) {
        route = route.slice(longPath.length);
        return true;
      }
      return false;
    });

  return route;
}

export function normalizeWujieNavigationRoute(value: unknown, frontendUrl: unknown, decode = true) {
  const route = normalizeWujieSyncRoute(value, getWujieRoutePrefix(frontendUrl), decode);
  if (!route || !/^https?:\/\//i.test(route)) {
    return route;
  }

  try {
    if (typeof window === 'undefined') {
      return route;
    }

    const baseUrl = new URL(String(frontendUrl || '/'), window.location.origin);
    const targetUrl = new URL(route);
    const basePath = baseUrl.pathname.endsWith('/')
      ? baseUrl.pathname
      : baseUrl.pathname.replace(/[^/]*$/, '');

    if (targetUrl.origin !== baseUrl.origin || !targetUrl.pathname.startsWith(basePath)) {
      return '';
    }

    return targetUrl.pathname.slice(basePath.length) + targetUrl.search + targetUrl.hash;
  } catch {
    return route;
  }
}

export function resolveMicroAppFrontend(frontendUrl: string, proxyUrl?: string) {
  if (proxyUrl && /^\/ui\/microapp\/[^/?#]+\/(?:index\.html)?$/.test(frontendUrl)) {
    return proxyUrl.replace(/\/index\.html$/, '/');
  }
  return frontendUrl;
}

export function joinWujieUrlRoute(base: unknown, route: unknown) {
  const baseUrl = String(base || '');
  const routePath = String(route || '');

  if (!routePath) {
    return baseUrl;
  }

  if (/^https?:\/\//i.test(routePath) || !baseUrl || /^[?#]/.test(routePath)) {
    return baseUrl + routePath;
  }

  if (baseUrl.endsWith('/') && routePath.startsWith('/')) {
    return baseUrl + routePath.slice(1);
  }

  if (!baseUrl.endsWith('/') && !routePath.startsWith('/')) {
    return baseUrl + '/' + routePath;
  }

  return baseUrl + routePath;
}

type RouteChangeHandler = (route: string) => void;

const getIframeRoute = (iframeWindow: Window) => (
  iframeWindow.location.pathname
  + iframeWindow.location.search
  + iframeWindow.location.hash
);

export function createWujieHostRoutePlugin(onRouteChange: RouteChangeHandler) {
  return {
    windowPropertyOverride(iframeWindow: Window) {
      const history = iframeWindow.history;
      const rawPushState = history.pushState.bind(history);
      const rawReplaceState = history.replaceState.bind(history);
      let notifyPending = false;

      const notify = () => {
        if (notifyPending) {
          return;
        }
        notifyPending = true;
        Promise.resolve().then(() => {
          notifyPending = false;
          onRouteChange(getIframeRoute(iframeWindow));
        });
      };

      history.pushState = ((...args: Parameters<History['pushState']>) => {
        const result = rawPushState(...args);
        notify();
        return result;
      }) as History['pushState'];

      history.replaceState = ((...args: Parameters<History['replaceState']>) => {
        const result = rawReplaceState(...args);
        notify();
        return result;
      }) as History['replaceState'];

      iframeWindow.addEventListener('popstate', notify);
      iframeWindow.addEventListener('hashchange', notify);
    },
  };
}
