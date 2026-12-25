const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const Vue = require('vue');
const { createRenderer, h, nextTick } = Vue;
const { compile, parse, NodeTypes } = require(require.resolve('@vue/compiler-dom', { paths: [path.dirname(require.resolve('vue/package.json'))] }));
const { createRouter, createMemoryHistory } = require('vue-router');

const root = path.resolve(__dirname, '..');
const defaultMocks = new Proxy({ __esModule: true, default: {} }, { get: (value, key) => key in value ? value[key] : () => {} });
function component(filename, mocks = {}, globals = {}) {
  const source = fs.readFileSync(path.join(root, filename), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: name => mocks[name] || defaultMocks,
    window: { location: { origin: 'http://panel.test' } }, localStorage: { setItem() {} }, URL, ...globals,
  });
  return exports.default;
}
function resource(name, kind = 'Deployment', extraContainers = []) {
  return { kind, metadata: { name, namespace: 'tenant' }, spec: { template: { spec: {
    containers: [`${name}-container`, ...extraContainers].map(name => ({ name, volumeMounts: [] })),
  } }, selector: { matchLabels: { app: name } } } };
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function settle() { await nextTick(); await new Promise(resolve => setImmediate(resolve)); await nextTick(); }
const nativeRoute = (name, directory = '/www/wwwroot', kind = 'deployments') => (
  `/app/appgroup/site/${kind}/${name}/files?do=__panel_site_files__&microapp=site-tool#path=${encodeURIComponent(encodeURIComponent(directory))}`
);

async function harness({ initial = 'worker', initialRoute, getResource, getDirectory, getPid, extraContainers = [], replicas = 1, podUidPrefix = 'pod-uid', pwd = '/' } = {}) {
  const resources = [], pods = [], pidTargets = [], mounts = [], instances = [], lists = [], jobs = [];
  let selector, podSelector, confirmation, fileMenu;
  const api = { async get(url, config) {
    const namespace = url.match(/\/namespaces\/([^/]+)/)?.[1];
    if (url.endsWith('/jobs')) {
      jobs.push([url, config.params.labelSelector]);
      return { data: { items: [] } };
    }
    if (url.includes('/pods')) {
      const selector = config.params.labelSelector;
      pods.push(selector);
      const name = selector.slice('app='.length);
      const containers = [`${name}-container`, ...extraContainers].reverse();
      return { data: { items: Array.from({ length: replicas }, (_, index) => ({ metadata: {
        name: index === 0 ? `${name}-pod` : `${name}-pod-${index}`, namespace, uid: `${podUidPrefix}-${index}` },
        spec: { containers: containers.map(name => ({ name })) }, status: { phase: 'Running', hostIP: '192.0.2.1',
          containerStatuses: containers.map(name => ({ name, containerID: `containerd://${name}`, state: { running: {} } })) },
      })) } };
    }
    resources.push(url);
    if (getResource) return getResource(url);
    const kind = url.includes('/statefulsets/') ? 'StatefulSet' : 'Deployment';
    const data = resource(url.split('/').pop(), kind, extraContainers);
    data.metadata.namespace = namespace;
    return { data };
  } };
  const panelApi = { async get(url, config) {
    assert.equal(url, '/pid');
    pidTargets.push([config.params.podName, config.params.containerName]);
    const data = { podName: config.params.podName, containerName: config.params.containerName, namespace: config.params.namespace,
      pwd, pid: 1, webdavUrl: '/webdav/', webdavToken: 'token' };
    return { data: getPid ? await getPid(data) : data };
  } };
  const file = component('src/views/app/pages/files.vue', { '@/utils/api': { k8sproxy: api, panelApi },
    '@/store': { useNamespaceStore: () => ({ namespace: 'tenant' }) },
  });
  const firstMounted = file.mounted;
  file.mounted = function () { instances.push(this); if (firstMounted) firstMounted.call(this); };
  file.render = function () { return h('div', this.$slots.targets?.({ initializing: this.isInitializingFileList })); };
  file.methods = { ...file.methods,
    getDataVm() { mounts.push(this.appData.metadata.name); },
    getUserByWebDAV() {}, testForever() { return true; },
    async getDir() {
      const directory = this.form.path;
      lists.push({ directory, pod: this.form.pod_name });
      return getDirectory ? getDirectory(directory, this) : [{ key: directory, name: directory, type: 'directory' }];
    },
  };
  const filesRouteName = 'src/views/app/pages/files-route.vue';
  const filesRoute = component(filesRouteName, { './files.vue': { __esModule: true, default: file } });
  const template = fs.readFileSync(path.join(root, filesRouteName), 'utf8').match(/<template>([\s\S]*?)^<\/template>/m)[1];
  filesRoute.render = new Function('Vue', compile(template, { mode: 'function', prefixIdentifiers: true }).code)(Vue);
  const detail = component('src/views/app/apps/detail.vue', { '@/utils/api': { k8sproxy: api } });
  const scripts = component('src/views/app/pages/job.vue', {
    '@/utils/api': { k8sproxy: api },
    '@/utils/w7panel-resource': require('../src/utils/w7panel-resource.ts'),
  });
  scripts.render = () => null;
  const history = createMemoryHistory();
  const router = createRouter({ history, routes: [
    { path: '/app/appgroup/:group/helm/detail', name: 'group-helm-detail', component: { render: () => null } },
    { path: '/app/appgroup/:group/:kind/:id/files', name: 'app-detail-files', component: filesRoute },
    { path: '/app/appgroup/:group/:kind/:id/job', name: 'app-detail-job', component: scripts },
    { path: '/dialog/appgroup/:group/:kind/:id/files', name: 'dialog-files', component: filesRoute },
  ] });
  await router.push(initialRoute || nativeRoute(initial, '/old'));
  let host;
  const renderer = createRenderer({ createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
    setText() {}, setElementText() {}, parentNode() {}, nextSibling() {}, insert() {}, remove() {}, patchProp() {},
  });
  // Compile the production native router-view fragment so its data gate and
  // key are tested together with the actual component watchers and router.
  const detailSource = fs.readFileSync(path.join(root, 'src/views/app/apps/detail.vue'), 'utf8');
  const nativeView = detailSource.match(/<router-view v-else-if=[^\n]+/)[0].replace('v-else-if=', 'v-if=');
  const render = new Function('Vue', compile(nativeView, { mode: 'function', prefixIdentifiers: true }).code)(Vue);
  const menuItem = detailSource.match(/<a-menu-item v-if="mainFileApp"[\s\S]*?<\/a-menu-item>/)[0];
  const renderMenu = new Function('Vue', compile(menuItem, { mode: 'function', prefixIdentifiers: true }).code)(Vue);
  const app = renderer.createApp({
    mixins: [{
      data: () => ({ fileeditor: false, appStore: { hideMenu: false } }),
      computed: { mainFileApp: detail.computed.mainFileApp },
      watch: { '$route.name'(name, previous) { if (previous === 'group-helm-detail') this.dataDetail(); } },
      methods: { findMenu() {}, handleAppMenuClick: detail.methods.handleAppMenuClick },
    }],
    data: () => ({ data: resource(initial, router.currentRoute.value.params.kind === 'statefulsets' ? 'StatefulSet' : 'Deployment', extraContainers),
      namespaceActive: 'tenant', dataRequestId: 0, microDisposed: false, isHelmPage: false, isSiteFilesPage: false, appname: '',
      identifie: 'site', applist: [], title: 'Site', resolvedGroup: null }),
    computed: Object.fromEntries(['groupName', 'nativeWorkloadKey', 'nativePageData', 'routeWorkload']
      .filter(name => detail.computed[name]).map(name => [name, detail.computed[name]])),
    watch: detail.watch.nativeWorkloadKey ? { nativeWorkloadKey: detail.watch.nativeWorkloadKey } : {},
    methods: { dataDetail: detail.methods.dataDetail, openForm() {}, applyGroupInfo() {} },
    mounted() { host = this; },
    render() {
      if (this.$route.name === 'group-helm-detail') return renderMenu.call(this, this);
      if (this.$route.name === 'dialog-files') return h('main', [h(Vue.resolveComponent('router-view'))]);
      return render.call(this, this);
    },
  });
  app.component('icon-folder', { render: () => null });
  app.component('a-menu-item', {
    mounted() { fileMenu = this; },
    unmounted() { fileMenu = null; },
    methods: { click() { host.handleAppMenuClick(this.$.vnode.key); } },
    render() { return h('button', { onClick: this.click }, this.$slots.default()); },
  });
  app.component('a-select', {
    emits: ['change'], props: ['modelValue', 'disabled'],
    mounted() { if (this.$attrs['aria-label'] === '容器实例') podSelector = this; else selector = this; },
    unmounted() { if (selector === this) selector = null; if (podSelector === this) podSelector = null; },
    render() { return h('select', this.$slots.default()); },
  });
  app.component('a-option', { render() { return h('option', this.$slots.default()); } });
  app.config.globalProperties.$modal = { confirm: options => { confirmation = options; } };
  app.config.globalProperties.$message = { info() {}, warning() {} };
  app.use(router);
  app.mount({});
  await settle();
  return { app, router, history, host, resources, pods, pidTargets, mounts, lists, instances, jobs,
    current: () => instances[instances.length - 1],
    selector: () => selector,
    podSelector: () => podSelector,
    confirmation: () => confirmation,
    fileMenu: () => fileMenu,
    async back() { router.back(); await settle(); },
    async forward() { router.forward(); await settle(); },
  };
}

test('resource overview opens the first application file manager and can switch its container', async t => {
  const state = await harness({ initialRoute: '/app/appgroup/site/helm/detail', extraContainers: ['sidecar'] });
  t.after(() => state.app.unmount());
  const apps = [
    { groupName: 'site', isHelm: true },
    { groupName: 'another-group', kind: 'deployments', name: 'another-app' },
    { groupName: 'site', kind: 'deployments', name: 'main-app' },
    { groupName: 'site', kind: 'statefulsets', name: 'another-workload' },
  ];
  state.host.applist = apps;
  await settle();
  assert.equal(state.fileMenu(), undefined);
  state.host.applist = [];
  state.host.fileeditor = true;
  await settle();
  assert.equal(state.fileMenu(), undefined);
  state.host.applist = apps;
  await settle();

  state.fileMenu().click();
  await settle();
  assert.equal(state.router.currentRoute.value.fullPath, '/app/appgroup/site/deployments/main-app/files');
  assert.equal(state.resources.at(-1), '/apis/apps/v1/namespaces/tenant/deployments/main-app');
  assert.equal(state.podSelector(), undefined);
  assert.equal(state.current().form.containerName, 'main-app-container');
  state.selector().$emit('change', 'sidecar');
  await settle();
  assert.equal(state.current().form.containerName, 'sidecar');
  assert.deepEqual(state.pidTargets, [['main-app-pod', 'main-app-container'], ['main-app-pod', 'sidecar']]);
});

test('resource overview keeps the group namespace and opens files in the workload namespace', async t => {
  const state = await harness({ initialRoute: '/app/appgroup/site/helm/detail' });
  t.after(() => state.app.unmount());
  state.host.fileeditor = true;
  state.host.applist = [{ groupName: 'site', kind: 'deployments', name: 'site', namespace: 'workloads' }];
  await settle();
  state.fileMenu().click();
  await settle();
  assert.equal(state.router.currentRoute.value.query.namespace, undefined);
  assert.equal(state.router.currentRoute.value.query.resourceNamespace, 'workloads');
  assert.equal(state.resources.at(-1), '/apis/apps/v1/namespaces/workloads/deployments/site');
  assert.equal(state.current().form.namespace, 'workloads');
});

test('script navigation passes the resolved group and reloads Jobs for each workload', async t => {
  const state = await harness({ initialRoute: '/app/appgroup/tenant.site/helm/detail' });
  t.after(() => state.app.unmount());
  state.host.resolvedGroup = {groupName:'tenant.site', namespace:'tenant'};
  state.host.applist = ['web', 'worker'].map(name => ({
    groupName:'tenant.site', kind:'deployments', name, namespace:'workloads',
  }));
  for (const name of ['web', 'worker']) {
    await state.router.push('/app/appgroup/tenant.site/deployments/' + name + '/job?resourceNamespace=workloads');
    await settle();
  }
  assert.deepEqual(state.jobs, ['web', 'worker'].map(name => [
    '/apis/batch/v1/namespaces/workloads/jobs',
    'w7panel.com/group-name=tenant.site,w7panel.com/job-source=appgroup,app=' + name,
  ]));
});

test('instance switch protects drafts and remounts files for the selected Pod and locked container', async t => {
  const state = await harness({ extraContainers: ['sidecar'], replicas: 2,
    initialRoute: '/app/appgroup/site/deployments/worker/files?containerName=sidecar' });
  t.after(() => state.app.unmount());
  const before = state.current();
  assert.equal(state.podSelector().modelValue, 'worker-pod');
  before.file.openTabs = [{ modified: true }];
  state.podSelector().$emit('change', 'worker-pod-1');
  await settle();
  state.confirmation().onCancel();
  await settle();
  assert.equal(state.current(), before);
  assert.equal(state.podSelector().modelValue, 'worker-pod');

  state.podSelector().$emit('change', 'worker-pod-1');
  await settle();
  state.confirmation().onOk();
  await settle();
  assert.equal(before.filesDisposed, true);
  assert.equal(state.current().form.pod_name, 'worker-pod-1');
  assert.equal(state.current().form.containerName, 'sidecar');
  assert.equal(state.podSelector().modelValue, 'worker-pod-1');
  assert.equal(state.selector(), undefined);
});

test('file URLs default to the first declared container and hide the selector for explicit or single containers', async t => {
  const state = await harness({ extraContainers: ['sidecar'], initialRoute: '/app/appgroup/site/deployments/worker/files?containerName=' });
  t.after(() => state.app.unmount());
  assert.equal(state.current().form.containerName, 'worker-container');
  assert.equal(state.selector().modelValue, 'worker-container');

  await state.router.push({ query: { containerName: 'sidecar' } });
  await settle();
  assert.equal(state.current().form.containerName, 'sidecar');
  assert.equal(state.selector(), null);

  await state.router.push({ query: { container: 'missing' } });
  await settle();
  assert.match(state.current().initializationError, /missing/);
  assert.equal(state.current().form.containerName, '');
  assert.equal(state.selector(), null);

  await state.router.push({ query: {} });
  await settle();
  assert.equal(state.current().form.containerName, 'worker-container');
  assert(state.selector());

  const single = await harness();
  t.after(() => single.app.unmount());
  assert.equal(single.podSelector(), undefined);
  assert.equal(single.current().form.containerName, 'worker-container');
  assert.equal(single.selector(), undefined);
  assert.deepEqual(single.pidTargets, [['worker-pod', 'worker-container']]);
});

test('multiple Pods can switch while the only container remains selected and hidden', async t => {
  const state = await harness({ replicas: 2 });
  t.after(() => state.app.unmount());
  assert.equal(state.selector(), undefined);
  assert.equal(state.podSelector().modelValue, 'worker-pod');
  state.podSelector().$emit('change', 'worker-pod-1');
  await settle();
  assert.equal(state.selector(), undefined);
  assert.equal(state.podSelector().modelValue, 'worker-pod-1');
  assert.deepEqual(state.pidTargets, [['worker-pod', 'worker-container'], ['worker-pod-1', 'worker-container']]);
});

test('changing containers preserves a manually selected Pod and blocks switching during upload', async t => {
  const state = await harness({ extraContainers: ['sidecar'], replicas: 2 });
  t.after(() => state.app.unmount());
  state.podSelector().$emit('change', 'worker-pod-1');
  await settle();
  state.current().upload.uploading = true;
  state.selector().$emit('change', 'sidecar');
  await settle();
  assert.deepEqual(state.pidTargets.at(-1), ['worker-pod-1', 'worker-container']);
  assert.equal(state.router.currentRoute.value.query.fileContainer, undefined);
  state.current().upload.uploading = false;
  state.selector().$emit('change', 'sidecar');
  await settle();
  assert.deepEqual(state.pidTargets.at(-1), ['worker-pod-1', 'sidecar']);
  assert.equal(state.lists.at(-1).pod, 'worker-pod-1');
  assert.equal(state.podSelector().modelValue, 'worker-pod-1');
});

test('reopening the file URL restores the chosen namespace, Pod UID, container and directory', async t => {
  const options = { extraContainers: ['sidecar'], replicas: 2 };
  const state = await harness({ ...options, initialRoute: nativeRoute('worker', '/old').replace('#', '&namespace=tenant#') });
  t.after(() => state.app.unmount());
  state.podSelector().$emit('change', 'worker-pod-1');
  await settle();
  state.selector().$emit('change', 'sidecar');
  await settle();

  const { fullPath, query, hash } = state.router.currentRoute.value;
  assert.equal(query.namespace, 'tenant');
  assert.equal(query.filePod, 'worker-pod-1');
  assert.equal(query.filePodUid, 'pod-uid-1');
  assert.equal(query.fileContainer, 'sidecar');
  assert.equal(query.containerName, undefined);
  assert.equal(query.do, '__panel_site_files__');
  assert.equal(query.microapp, 'site-tool');
  assert.equal(hash, '#path=%2Fold');

  const reopened = await harness({ ...options, initialRoute: fullPath });
  t.after(() => reopened.app.unmount());
  assert.deepEqual(reopened.pidTargets, [['worker-pod-1', 'sidecar']]);
  assert.equal(reopened.current().form.namespace, 'tenant');
  assert.equal(reopened.current().form.path, '/old');
  assert.equal(reopened.podSelector().modelValue, 'worker-pod-1');
  assert.equal(reopened.selector().modelValue, 'sidecar');

  const stale = await harness({ ...options, initialRoute: fullPath, podUidPrefix: 'replacement-uid' });
  t.after(() => stale.app.unmount());
  assert.match(stale.current().initializationError, /worker-pod-1 \/ sidecar/);
  assert.deepEqual(stale.pidTargets, []);
});

test('container switching isolates old file reads and protects the editor and permanent drafts', async t => {
  const slowList = deferred(), slowFile = deferred();
  const state = await harness({ extraContainers: ['sidecar'], getDirectory: (directory, vm) => (
    vm.form.containerName === 'sidecar' ? [{ name: 'sidecar-file', type: 'file' }] : slowList.promise
  ) });
  t.after(() => state.app.unmount());
  const old = state.current();
  old.readWebdavText = () => slowFile.promise;
  await old.intoFile({ type: 'file', name: 'config', editable: true });
  const tab = { modified: true };
  old.file.openTabs = [tab];

  state.selector().$emit('change', 'sidecar');
  await settle();
  state.confirmation().onCancel();
  await settle();
  assert.equal(state.current(), old);
  assert.equal(state.selector().modelValue, 'worker-container');
  assert.equal(old.file.openTabs[0].modified, true);

  const explicitNavigation = state.router.push({ query: { containerName: 'sidecar' } });
  await settle();
  state.confirmation().onCancel();
  await explicitNavigation;
  assert.equal(state.current(), old);
  assert.equal(state.router.currentRoute.value.query.containerName, undefined);

  old.mfEdit = true;
  state.selector().$emit('change', 'sidecar');
  await settle();
  assert.equal(state.current(), old);
  old.mfEdit = false;
  old.savingFile = true;
  state.selector().$emit('change', 'sidecar');
  await settle();
  assert.equal(state.current(), old);
  old.savingFile = false;
  state.selector().$emit('change', 'sidecar');
  await settle();
  state.confirmation().onOk();
  await settle();
  assert.equal(state.current().form.containerName, 'sidecar');
  assert.equal(state.router.currentRoute.value.query.containerName, undefined);
  assert.equal(old.filesDisposed, true);
  slowList.resolve([{ name: 'stale-file', type: 'file' }]);
  slowFile.resolve('old content');
  await settle();
  assert.equal(old.file.dialog, false);
  assert.equal(state.current().file.openTabs.length, 0);
  assert.deepEqual(Array.from(state.current().fileList, item => item.name), ['sidecar-file']);
});

test('dialog file switching ignores a late PID and supports a locked URL', async t => {
  const pending = deferred();
  let oldPid;
  const state = await harness({ extraContainers: ['sidecar'], initialRoute: '/dialog/appgroup/site/deployments/worker/files',
    getPid: data => data.containerName === 'worker-container' ? (oldPid = data, pending.promise) : data });
  t.after(() => state.app.unmount());
  const old = state.current();
  assert.equal(state.selector().modelValue, 'worker-container');
  state.selector().$emit('change', 'sidecar');
  await settle();
  pending.resolve(oldPid);
  await settle();
  assert.equal(old.form.containerName, '');
  assert.equal(state.current().form.containerName, 'sidecar');
  await state.router.push({ query: { containerName: 'sidecar' } });
  await settle();
  assert.equal(state.current().form.containerName, 'sidecar');
  assert.equal(state.selector(), null);
});

test('native file target changes remount only after matching workload data arrives', async t => {
  const pending = deferred();
  const state = await harness({ getResource: () => pending.promise });
  t.after(() => state.app.unmount());
  const old = state.current();
  assert.equal(old.form.pod_name, 'worker-pod');
  await state.router.push(nativeRoute('site'));
  await settle();
  assert.equal(state.host.nativePageData, null);
  assert.equal(old.filesDisposed, true);
  assert.equal(state.instances.length, 1);
  pending.resolve({ data: resource('site') });
  await settle();
  assert.equal(state.current().appData.metadata.name, 'site');
  assert.equal(state.current().form.pod_name, 'site-pod');
  assert.equal(state.current().form.containerName, 'site-container');
  assert.equal(state.current().form.path, '/www/wwwroot');
  assert.deepEqual(state.pods, ['app=worker', 'app=site']);
  assert.equal(state.current().loading, false);
});

test('directory reset and browser Back/Forward sync the existing file instance without extra history', async t => {
  const state = await harness({ initial: 'site', initialRoute: nativeRoute('site') });
  t.after(() => state.app.unmount());
  const file = state.current();
  file.form.path = '/www/wwwroot/public';
  await settle();
  await state.router.push(nativeRoute('site'));
  await settle();
  assert.equal(file.form.path, '/www/wwwroot');
  assert.equal(state.current(), file);
  assert.equal(state.instances.length, 1);
  await state.back();
  assert.equal(file.form.path, '/www/wwwroot/public');
  assert.equal(state.router.currentRoute.value.hash, '#path=%2Fwww%2Fwwwroot%2Fpublic');
  await state.back();
  assert.equal(file.form.path, '/www/wwwroot');
  await state.forward();
  assert.equal(file.form.path, '/www/wwwroot/public');
  await state.forward();
  assert.equal(file.form.path, '/www/wwwroot');
  assert.equal(state.instances.length, 1);
  assert.equal(file.fileList[0].name, '/www/wwwroot');
});

test('returning to an initial URL without a path restores the pid working directory', async t => {
  const state = await harness({ initial: 'site', initialRoute: '/app/appgroup/site/deployments/site/files', pwd: '/home/site' });
  t.after(() => state.app.unmount());
  assert.equal(state.current().form.path, '/home/site');
  assert.equal(state.router.currentRoute.value.hash, '');
  state.current().form.path = '/www/wwwroot';
  await settle();
  await state.back();
  assert.equal(state.current().form.path, '/home/site');
  assert.equal(state.router.currentRoute.value.hash, '');
});

test('different workload kinds with the same name cannot reuse old data or pod', async t => {
  const state = await harness({ initial: 'site', initialRoute: nativeRoute('site') });
  t.after(() => state.app.unmount());
  const old = state.current();
  await state.router.push(nativeRoute('site', '/stateful', 'statefulsets'));
  await settle();
  assert.notEqual(state.current(), old);
  assert.equal(state.current().appData.kind, 'StatefulSet');
  assert.equal(state.current().form.path, '/stateful');
  assert.equal(state.resources.at(-1), '/apis/apps/v1/namespaces/tenant/statefulsets/site');
});

test('a slower previous workload response cannot replace the active workload', async t => {
  const a = deferred(), b = deferred();
  const state = await harness({ getResource: url => url.endsWith('/a') ? a.promise : b.promise });
  t.after(() => state.app.unmount());
  await state.router.push(nativeRoute('a'));
  await settle();
  await state.router.push(nativeRoute('b'));
  await settle();
  b.resolve({ data: resource('b') });
  await settle();
  a.resolve({ data: resource('a') });
  await settle();
  assert.equal(state.host.data.metadata.name, 'b');
  assert.equal(state.current().form.pod_name, 'b-pod');
  assert.deepEqual(state.pods, ['app=worker', 'app=b']);
  await state.back();
  assert.equal(state.current().appData.metadata.name, 'a');
  await state.forward();
  assert.equal(state.current().appData.metadata.name, 'b');
});

test('special-character directory hashes decode once for both external and internal navigation', async t => {
  const directory = '/www/中文 100% +?#&=/literal%2F';
  const state = await harness({ initial: 'site', initialRoute: nativeRoute('site', directory) });
  t.after(() => state.app.unmount());
  const file = state.current();
  assert.equal(file.form.path, directory);
  file.form.path = '/www/other';
  await settle();
  await state.back();
  assert.equal(file.form.path, directory);
  assert.equal(state.instances.length, 1);
});

test('a hash change during first list loading wins when initialization completes', async t => {
  const pending = deferred();
  const state = await harness({ initial: 'site', initialRoute: nativeRoute('site', '/'), getDirectory: directory => directory === '/' ? pending.promise : [{ name: directory, type: 'directory' }] });
  t.after(() => state.app.unmount());
  const file = state.current();
  assert.equal(file.isInitializingFileList, true);
  await state.router.push(nativeRoute('site', '/b'));
  await settle();
  pending.resolve([{ name: '/', type: 'directory' }]);
  await settle();
  assert.equal(file.form.path, '/b');
  assert.equal(file.fileList[0].name, '/b');
  assert.equal(file.loading, false);
});

test('a slow directory response is ignored and loading clears after the latest success or failure', async t => {
  const a = deferred(), b = deferred(), c = deferred();
  const pending = { '/a': a, '/b': b };
  let failNext = false;
  const state = await harness({ initial: 'site', initialRoute: nativeRoute('site'), getDirectory: directory => failNext ? c.promise : pending[directory]?.promise || [{ name: directory, type: 'directory' }] });
  t.after(() => state.app.unmount());
  const file = state.current();
  file.form.path = '/a'; await settle();
  file.form.path = '/b'; await settle();
  b.resolve([{ name: 'current-b', type: 'directory' }]); await settle();
  a.resolve([{ name: 'stale-a', type: 'directory' }]); await settle();
  assert.equal(file.fileList[0].name, 'current-b');
  assert.equal(file.loading, false);
  // Call the actual list method explicitly so a rejected transport is observed.
  failNext = true;
  const request = file.getFileList();
  c.reject(new Error('transport failed'));
  await assert.rejects(request, /transport failed/);
  await settle();
  assert.equal(file.loading, false);
});

test('terminal menu selects the main workload from resource overview and keeps a selected child workload', () => {
  const detail = component('src/views/app/apps/detail.vue', {}, { performance: { timeOrigin: 42 } });
  const visits = [];
  const context = {
    namespaceActive: 'tenant', groupName: 'tenant.site', appname: 'helm-tenant.site', webshell: true,
    $route: { params: { group: 'tenant.site' } },
    $router: { push: target => visits.push(target) },
    applist: [
      { isHelm: true, key: 'helm-site' },
      { kind: 'deployments', name: 'worker', key: 'deploymentsworker' },
      { kind: 'deployments', name: 'site', isMain: true, key: 'workloads/deploymentssite', namespace: 'workloads' },
    ],
  };
  detail.methods.changeKey.call(context, 'app-detail-pod-webshell');
  assert.equal(visits[0].name, 'app-detail-pod-webshell');
  assert.equal(visits[0].params.id, 'site');
  assert.equal(visits[0].query.namespace, undefined);
  assert.equal(visits[0].params.group, 'tenant.site');
  assert.equal(visits[0].query.resourceNamespace, 'workloads');
  assert.equal(visits[0].state.podTerminalLaunch, 42);
  context.$route.params = { group: 'site', kind: 'deployments', id: 'worker' };
  context.$route.query = { namespace: 'tenant', resourceNamespace: 'workers' };
  detail.methods.changeKey.call(context, 'app-detail-pod-webshell');
  assert.equal(visits[1].params.id, 'worker');
  assert.equal(visits[1].query.resourceNamespace, 'workers');
  assert.equal(visits[1].state.podTerminalLaunch, 42);
  detail.methods.changeKey.call({ ...context, webshell: false }, 'app-detail-pod-webshell');
  assert.equal(visits[2].state, undefined);
});

test('container list offers TUI when the exact Pod annotation key is present', () => {
  const key = 'app.w7panel.com/tui';
  const { transformPodItem } = component('src/views/app/pages/pod.vue', {
    '@/utils/pod-terminal': { TUI_ANNOTATION: key },
  }, { window: { formatDate: () => '' } }).methods;
  for (const [annotations, expected] of [
    [undefined, false],
    [{ [`${key}-other`]: 'echo ready' }, false],
    [{ [key]: '' }, true],
    [{ [key]: 'echo ready' }, true],
  ]) {
    assert.equal(transformPodItem({ metadata: { annotations } }).tui, expected);
  }
});

const podRowActions = fs.readFileSync(path.join(root, 'src/views/app/pages/pod.vue'), 'utf8')
  .match(/<div class="pod-row-actions">[\s\S]*?(?=\s*<\/template>\s*<\/a-table-column>)/)[0];

test('container list action triggers are spans with a single TUI icon', () => {
  const children = node => node.children.filter(child => child.type === NodeTypes.ELEMENT);
  const attribute = (node, name) => node.props.find(prop => prop.name === name)?.value?.content;
  const [row] = children(parse(podRowActions));
  const [yamlTip, logTip, cliTip, tuiTip, confirm] = children(row);
  assert.equal(confirm.tag, 'a-popconfirm');
  const tooltips = [yamlTip, logTip, cliTip, tuiTip, ...children(confirm)];
  assert.deepEqual(tooltips.map(tooltip => tooltip.tag), Array(5).fill('a-tooltip'));
  assert.deepEqual(tooltips.map(tooltip => attribute(tooltip, 'content')),
    ['yaml', '查看日志', '终端命令', '终端 TUI 交互', '销毁重建']);
  const triggers = tooltips.flatMap(children);
  assert.deepEqual(triggers.map(trigger => trigger.tag), Array(5).fill('span'));
  const [,, cli, tui] = triggers;

  assert.equal(attribute(cli, 'aria-label'), '终端命令');
  assert.equal(attribute(tui, 'aria-label'), '终端 TUI 交互');
  for (const trigger of [cli, tui]) assert.equal(attribute(trigger, 'role'), 'button');
  assert.deepEqual(children(cli).map(child => child.tag), ['icon-code-square']);
  const icons = children(tui);
  assert.deepEqual(icons.map(child => child.tag), ['svg']);
  assert.equal(attribute(icons[0], 'viewBox'), '0 0 48 48');
  assert.equal(attribute(icons[0], 'aria-hidden'), 'true');
  assert.deepEqual(children(icons[0]).map(child => attribute(child, 'd')), [
    'M23.071 17 16 24.071l7.071 7.071m9.001-14.624-4.14 15.454',
    'M32 6H9a1 1 0 0 0-1 1v34a1 1 0 0 0 1 1h30a1 1 0 0 0 1-1V14',
    'M34 8h8M38 4v8',
  ]);
});

test('container list terminal actions support click and keyboard with a restorable launch', async () => {
  const { openWs } = component('src/views/app/pages/pod.vue').methods;
  const visits = [];
  const params = { group: 'site', kind: 'statefulsets', id: 'worker' };
  const context = {
    webshell: 'true', $route: { params }, $router: { push: target => visits.push(target) },
  };
  const row = { name: 'worker-1', namespace: 'tenant', status: 'RUNNING', tui: true };
  const triggers = new Map();
  const renderer = createRenderer({
    createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
    setText() {}, setElementText() {}, parentNode() {}, nextSibling() {}, insert() {}, remove() {},
    patchProp(el, key, oldValue, value) {
      el[key] = value;
      if (key === 'aria-label') triggers.set(value, el);
    },
  });
  const render = new Function('Vue', compile(podRowActions, { mode: 'function', prefixIdentifiers: true }).code)(Vue);
  const app = renderer.createApp({
    render,
    data: () => ({ record: row, webshell: 'true', debug: false }),
    methods: { openWs(record, mode) { return openWs.call(context, record, mode); } },
  });
  for (const name of ['a-tooltip', 'a-popconfirm']) {
    app.component(name, { inheritAttrs: false, render() { return this.$slots.default(); } });
  }
  for (const name of ['icon-code', 'icon-file', 'icon-code-square', 'icon-delete']) {
    app.component(name, { render: () => h('svg') });
  }
  const host = app.mount({});
  for (const [label, mode] of [['终端命令', 'cli'], ['终端 TUI 交互', 'tui']]) {
    const trigger = triggers.get(label);
    assert.equal(trigger['aria-disabled'], false);
    assert.equal(trigger.tabindex, 0);
    let spacePrevented = false;
    trigger.onKeydown({ key: ' ', preventDefault() { spacePrevented = true; } });
    assert.equal(spacePrevented, true);
    trigger.onKeyup({ key: 'Escape' });
    for (const activate of [
      () => trigger.onClick(),
      () => trigger.onKeyup({ key: 'Enter', preventDefault() {} }),
      () => trigger.onKeyup({ key: ' ', preventDefault() {} }),
    ]) {
      activate();
      const visit = visits.pop();
      assert.equal(visit.name, 'app-detail-pod-webshell');
      assert.equal(visit.params, params);
      assert.deepEqual({ ...visit.query }, { pod: 'worker-1', resourceNamespace: 'tenant', mode, autoStart: '1' });
      assert.equal(visit.state, undefined);
      assert.equal(visits.length, 0);
    }
  }
  host.record.status = 'PENDING';
  await nextTick();
  for (const trigger of triggers.values()) {
    assert.equal(trigger['aria-disabled'], true);
    assert.equal(trigger.tabindex, -1);
    trigger.onClick();
    for (const key of ['Enter', ' ']) trigger.onKeyup({ key, preventDefault() {} });
  }
  openWs.call({ ...context, webshell: 'false' }, { ...row, status: 'RUNNING' }, 'cli');
  assert.equal(visits.length, 0);
  context.$route.query = { namespace: 'tenant', resourceNamespace: 'workers', containerName: 'web' };
  openWs.call(context, { ...row, namespace: 'workers', status: 'RUNNING' }, 'tui');
  assert.deepEqual({ ...visits[0].query }, {
    pod: 'worker-1', resourceNamespace: 'workers', containerName: 'web', mode: 'tui', autoStart: '1',
  });
});

test('only the current navigation can launch the requested Pod after concurrent workload reads', async () => {
  const first = deferred();
  const current = deferred();
  const history = { state: { position: 2 }, replaceState(value) { history.state = value; } };
  const next = [];
  const terminal = component('src/views/app/pages/pod-webshell.vue', {
    '@/utils/auth': { getWebshell: () => 'true' },
    '@/utils/pod-terminal': { TUI_ANNOTATION: 'app.w7panel.com/tui', hasTuiCommand: value => typeof value === 'string' && !!value.trim(), terminalSelection: () => undefined },
    '@/utils/site-panel': {
      selectTerminalPod: (pods, name) => name === undefined ? pods[0] : pods.find(pod => pod.metadata.name === name),
      sitePodSelector: () => 'app=worker', sitePanelPods: items => items, siteTerminalContainers: () => ['web'],
    },
    '@/utils/api': { k8sproxy: { get: (url, options) => {
      assert.equal(url, '/api/v1/namespaces/tenant/pods');
      assert.equal(options.params.labelSelector, 'app=worker');
      return next.shift();
    } } },
  }, { window: { history }, performance: { timeOrigin: 42 } });
  const annotated = { metadata: { name: 'worker-1', annotations: { 'app.w7panel.com/tui': 'echo ready' } } };
  const unavailable = { metadata: { name: 'worker-2' } };
  const context = {
    ...terminal.data(), ...terminal.methods, namespace: 'tenant',
    $route: { query: { namespace: 'tenant', pod: 'worker-1', mode: 'cli', autoStart: '1' } },
  };
  for (const name of ['pod', 'routeTarget', 'containerOptions', 'historyKey']) {
    Object.defineProperty(context, name, { get: () => terminal.computed[name].call(context) });
  }
  const launches = [];
  context.$nextTick = consume => {
    launches.push([context.podName, terminal.computed.initialMode.call(context)]);
    consume();
  };
  next.push(first.promise, current.promise);
  terminal.created.call(context);
  const newerRead = context.load();
  assert.deepEqual(history.state, { position: 2 });
  first.resolve({ data: { items: [unavailable] } });
  await settle();
  assert.equal(context.loading, true);
  assert.equal(launches.length, 0);
  current.resolve({ data: { items: [unavailable, annotated] } });
  await newerRead;
  assert.deepEqual(launches, [['worker-1', 'cli']]);

  // Reloading the row link restores the same Pod and explicit mode.
  next.push(Promise.resolve({ data: { items: [unavailable, annotated] } }));
  context.loadRoute();
  await settle();
  assert.equal(context.podName, 'worker-1');
  assert.equal(context.autoStart, false);
  assert.deepEqual(launches, [['worker-1', 'cli'], ['worker-1', 'cli']]);

  context.$route.query.mode = 'tui';
  next.push(Promise.resolve({ data: { items: [unavailable, annotated] } }));
  context.loadRoute();
  await settle();
  assert.deepEqual(launches, [['worker-1', 'cli'], ['worker-1', 'cli'], ['worker-1', 'tui']]);

  next.push(Promise.resolve({ data: { items: [unavailable] } }));
  context.loadRoute();
  await settle();
  assert.equal(context.podName, '');
  assert.match(context.error, /指定的 Pod「worker-1」不可用/);
  assert.equal(launches.length, 3);

  context.$route.query = {};
  history.state.podTerminalLaunch = 42;
  next.push(Promise.resolve({ data: { items: [unavailable, annotated] } }));
  await context.loadRoute();
  await settle();
  assert.equal(history.state.podTerminalLaunch, null);
  assert.deepEqual(launches, [['worker-1', 'cli'], ['worker-1', 'cli'], ['worker-1', 'tui'], ['worker-2', 'cli']]);

  next.push(Promise.resolve({ data: { items: [unavailable, annotated] } }));
  await context.load();
  assert.equal(launches.length, 4);

  history.state.podTerminalLaunch = 42;
  next.push(Promise.resolve({ data: { items: [] } }));
  context.loadRoute();
  await settle();
  assert.equal(context.podName, '');
  assert.equal(launches.length, 4);
});

test('Wujie file dialogs use the current MicroApp namespace even after switching applications', () => {
  const modals = component('src/components/wujie-modals.vue', {
    '@/store': {useNamespaceStore:()=>({namespace:'previous'})},
  });
  const ctx = {getFileAppgroup:()=> 'shop.v2', appNamespace:'team'};
  Object.defineProperty(ctx, 'namespaceActive', {get:modals.computed?.namespaceActive});
  for (const ns of ['team','buyer']) {
    ctx.appNamespace = ns;
    modals.methods.openFile.call(ctx,{kind:'deployments',appname:'api'});
    assert.equal(ctx.fileDialog.componentData.namespace,ns);
  }
  modals.methods.openFile.call(ctx,{kind:'deployments',appname:'api',resourceNamespace:'worker'});
  assert.equal(ctx.fileDialog.componentData.namespace,'worker');
});
