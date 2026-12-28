import { createRouter, createWebHistory } from 'vue-router';
import NProgress from 'nprogress';
import { legacyAppGroupRedirect } from '@/utils/appgroup';
import { applicationRouteNamespace } from '@/utils/app-instance';
import 'nprogress/nprogress.css';
import { useNamespaceStore, useAppStore } from '@/store';

import { appRoutes } from './routes';
import { REDIRECT_MAIN, NOT_FOUND_ROUTE } from './routes/base';
import { isLogin, getPermission, getToken, getK8sinfo } from '@/utils/auth';
import { hasPermission } from '@/utils/permission-match';
import { allowsClusterRoute, loadClusterContext } from '@/utils/cluster-access';
import { allowsExclusiveMenu, exclusiveMenus } from '@/utils/exclusive-menus';

import useK3kinfo from '@/hooks/k3k-info';

NProgress.configure({ showSpinner: false });

const DYNAMIC_IMPORT_RELOAD_KEY = 'w7panel-dynamic-import-reloaded';
const MICRO_APP_ALLOWED_ROUTE_NAMES = ['login', 'console-login', 'oidc-login-callback'];
const NORMAL_HOME = '/appgroup/w7panel-ckm-root/micro';
let verifiedToken = '';

const isMicroAppDirect = () => Boolean((window as any)?.w7_microapp?.name);

const isMicroAppAllowedRoute = (to: any) => {
  const path = String(to.path || '');
  return MICRO_APP_ALLOWED_ROUTE_NAMES.includes(String(to.name || '')) || path === '/person' || path.startsWith('/person/');
};

const getMenuGroupFromRoute = (to: any) => {
  const matchedGroup = [...(to.matched || [])]
    .reverse()
    .find((record) => record?.meta?.menuGroup)?.meta?.menuGroup;

  if (matchedGroup) {
    return matchedGroup;
  }

  if (['topapp', 'topapp-micro', 'topapp-direct'].includes(String(to.name || ''))) {
    return 'topapp';
  }

  return 'cloudserver';
};

const router = createRouter(({
  // history: createWebHistory(),
  history: createWebHistory('/'),
  base: (window as any)?.__MICRO_APP_BASE_URL__ || '/',
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/login/index.vue'),
      meta: {
        requiresAuth: false,
      },
    },
    {
      path: '/console-login',
      name: 'console-login',
      component: () => import('@/views/login/console-login.vue'),
      meta: {
        requiresAuth: false,
      },
    },
    {
      path: '/login/oidc/callback',
      name: 'oidc-login-callback',
      component: () => import('@/views/login/oidc-callback.vue'),
      meta: {
        requiresAuth: false,
      },
    },
    {
      path: '/login/ckm/callback',
      name: 'ckm-login-callback',
      component: () => import('@/views/login/oidc-callback.vue'),
      meta: { requiresAuth: false },
    },
    {
      path: '/',
      redirect: { name: 'cluster-panel' },
    },
    // 兼容已有书签，访问权限和菜单均由计划任务路由处理。
    { path: '/app/jobgroups', redirect: { name: 'app-cronjob' } },
    ...appRoutes,
    REDIRECT_MAIN,
    NOT_FOUND_ROUTE,
  ],
  scrollBehavior() {
    return { top: 0 };
  },
}) as any);

router.onError((error) => {
  const message = String(error?.message || error || '');
  if (!/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(message)) {
    return;
  }
  if (sessionStorage.getItem(DYNAMIC_IMPORT_RELOAD_KEY) === '1') {
    return;
  }
  sessionStorage.setItem(DYNAMIC_IMPORT_RELOAD_KEY, '1');
  window.location.reload();
});

router.afterEach(() => {
  sessionStorage.removeItem(DYNAMIC_IMPORT_RELOAD_KEY);
});

router.beforeEach(async (to, from, next) => {
  const namespaceList = useNamespaceStore().namespaceList;
  const appStore = useAppStore();

  if (isMicroAppDirect() && !isMicroAppAllowedRoute(to)) {
    next({ name: isLogin() ? 'cluster-panel' : 'login', replace: true });
    return;
  }

  // Switch menu group from route meta before async init to avoid showing the old menu briefly.
  appStore.changeMenuFilter(getMenuGroupFromRoute(to));

  if (to.meta.requiresAuth !== false && !isLogin()) {
    next({ name: 'login', query: { redirect: to.fullPath } });
    return;
  }

  if (to.meta.requiresAuth !== false && isLogin()) {
    try {
      const token = getToken() || '';
      if (token !== verifiedToken) {
        const { data } = await useK3kinfo();
        if (!data || !Object.prototype.hasOwnProperty.call(data, 'w7.cc/menu')) {
          throw new Error('用户权限信息缺失');
        }
        verifiedToken = getToken() || '';
      }
    } catch {
      if (!isLogin()) {
        next({ name: 'login', query: { redirect: to.fullPath }, replace: true });
      } else {
        next(false);
      }
      return;
    }
    if (!isLogin()) {
      next({ name: 'login', query: { redirect: to.fullPath }, replace: true });
      return;
    }

    const permissions = getPermission() || [];
    let isSubCluster: boolean | null = null;
    if (exclusiveMenus.value || to.matched.some((record) => record.meta?.clusterTypes || record.meta?.key)) {
      try {
        isSubCluster = (await loadClusterContext()).isSubCluster;
      } catch {
        // An unknown cluster type must not expose a restricted route.
      }
    }
    const forbidden = to.matched.some((record) => !allowsClusterRoute(record.meta, isSubCluster)
      || (record.meta?.key && (!hasPermission(permissions, record.path, String(record.meta.key)) || isSubCluster === null))
      || (exclusiveMenus.value && isSubCluster !== null
        && !allowsExclusiveMenu(exclusiveMenus.value, isSubCluster ? 'child' : 'main', record.path)));
    if (forbidden) {
      next(getK8sinfo()?.['w7.cc/role'] === 'normal'
        ? { path: NORMAL_HOME, replace: true }
        : { name: 'notFound', replace: true });
      return;
    }
  }

  const applicationNamespace = applicationRouteNamespace(to);
  if (to.params.group && to.query.namespace !== undefined && !applicationNamespace) {
    next(false);
    return;
  }
  if (applicationNamespace) {
    const redirect = legacyAppGroupRedirect(to, applicationNamespace);
    if (redirect) {
      next(redirect);
      return;
    }
    useNamespaceStore().setNamespace(applicationNamespace);
  }

  return new Promise<void>((resolve) => {
    if (namespaceList.length > 0) {
      resolve();
    } else if (to.name === 'login' || !isLogin()) {
      resolve();
    } else {
      // useNamespaceStore().setNamespaceList().finally(() => {})
      resolve();
    }
  }).then(() => {
    next();
  });
});

export default router;
