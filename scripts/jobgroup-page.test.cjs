const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const groupsApi = require('../src/utils/appgroup.ts');
const resources = require('../src/utils/w7panel-resource.ts');
const quotaApi = require('../src/utils/resource-quota.mjs');
const { quantity } = quotaApi;
const { groupQuotaForm, saveGroupQuotas, observeGroupUsage, formatQuotaValue } = require('../src/utils/app-overview.mjs');
const panelApi = { post: async () => ({ data: [['ce'], ['shi']] }) };
const resourcesApi = {
  ...require('../src/utils/workload-resources.mjs'),
  ...require('../src/utils/workload-form.mjs'),
  ...require('../src/utils/template-app-edit.mjs'),
};

const page = fs.readFileSync('src/views/app/cronjob/jobgroup.vue', 'utf8');
const script = page.match(/<script>([\s\S]*?)<\/script>/)[1]
  .replace(/^\s*import .*;\s*$/gm, '')
  .replace('export default', 'return');
let saved;
let requestPath;
let deleteOptions;
const api = {
  post: async (_path, group) => { saved = group; },
  put: async (path, group) => { requestPath = path; saved = group; },
  delete: async (path, options) => { requestPath = path; deleteOptions = options; },
};
const component = new Function('k8sproxy', 'yamlDrawer', 'nodeSelect', 'ResourceQuotaModal', 'panelApi', 'observeGroupUsage', 'formatQuotaValue', 'groupQuotaForm', 'saveGroupQuotas', ...Object.keys(quotaApi), 'useNamespaceStore', 'getPermission', ...Object.keys(groupsApi), script)(api, {}, {}, {}, panelApi, observeGroupUsage, formatQuotaValue, groupQuotaForm, saveGroupQuotas, ...Object.values(quotaApi), () => ({}), () => [], ...Object.values(groupsApi));

function pageModel(group) {
  const errors = [];
  const model = {
    ...component.data(), ...component.methods,
    namespaceActive: 'default', rows: group ? [{ name: group.metadata.name, group }] : [],
    permission: ['app/jobgroups','app/jobgroups/edit','app/jobgroups/delete'],
    $message: { success() {}, error: (message) => errors.push(message) },
    $emit() {},
  };
  return { model, errors };
}

function group(spec) {
  const batch = groupsApi.newBatchGroup('default','batch');
  batch.spec.scheduling = {nodeLabels:{}, tolerations:[], ...spec};
  return batch;
}

// Exercise the independent modal against an AppGroup merge-patch endpoint.
function quotaModel(existing) {
  existing = structuredClone(existing);
  const { model } = pageModel();
  Object.assign(existing.metadata, { uid: 'group-uid', resourceVersion: '17' });
  model.rows = [{ name: existing.metadata.name, group: existing }];
  model.openQuota(existing);
  api.patch = async (path, body) => {
    requestPath = path;
    assert.equal(path, groupsApi.getAppGroupApi(existing.metadata.name));
    assert.deepEqual(body.metadata, { uid: 'group-uid', resourceVersion: '17' });
    assert.deepEqual(Object.keys(body.spec.scheduling), ['resourceLimits']);
    const patch = body.spec.scheduling.resourceLimits;
    saved = structuredClone(existing);
    const limits = saved.spec.scheduling.resourceLimits ||= {};
    if (patch.coveredResources) limits.coveredResources = patch.coveredResources;
    limits.resources = { ...limits.resources, ...patch.resources };
    return { data: saved };
  };
  return model;
}

test('group title derives an editable identifier, creates without quotas and preserves manual changes', async () => {
  const {model,errors} = pageModel();
  model.editGroup();
  model.form.title = '测试App-123';
  await model.titleInput(model.form.title);
  assert.equal(model.form.name, 'csapp-123');
  await model.saveGroup();
  assert.deepEqual(errors, []);
  assert.equal(saved.spec.info.title, '测试App-123');
  assert.equal(saved.spec.scheduling.placementStrategy, 'binpack');
  assert.equal(saved.spec.scheduling.queueingStrategy, 'BestEffortFIFO');
  assert.equal('resourceLimits' in saved.spec.scheduling, false);
  model.editGroup();
  const pending = model.titleInput(model.form.title = '测试');
  model.form.manual = true;
  model.form.name = 'custom';
  await pending;
  assert.equal(model.form.name, 'custom');
});

test('group advanced settings start collapsed on each open without resetting saved scheduling', () => {
  const existing = group({ placementStrategy: 'spread', queueingStrategy: 'Disabled' });
  const { model } = pageModel(existing);
  model.editGroup();
  assert.equal(model.showExtra, false);
  model.showExtra = true;
  model.editGroup(existing);
  assert.equal(model.showExtra, false);
  assert.equal(model.form.placementStrategy, 'spread');
  assert.equal(model.form.queueing, false);
  model.showExtra = true;
  model.editGroup();
  assert.equal(model.showExtra, false);
});

test('queue switch writes only queueingStrategy and preserves StrictFIFO on edit', async () => {
  const existing = group({ queueingStrategy: 'StrictFIFO', resourceLimits: { coveredResources: ['pods','rootfs-disk-size'], resources: {pods:'2','rootfs-disk-size':'5Gi'} } });
  const { model } = pageModel(existing);
  model.editGroup(existing);
  await model.saveGroup();
  assert.equal(saved.spec.scheduling.queueingStrategy, 'StrictFIFO');
  assert.equal('queueingEnabled' in saved.spec, false);
  model.form.queueing = false;
  await model.saveGroup();
  assert.equal(saved.spec.scheduling.queueingStrategy, 'Disabled');
  assert.deepEqual(saved.spec.scheduling.resourceLimits, existing.spec.scheduling.resourceLimits);
  assert.equal('queueingEnabled' in saved.spec, false);

  const disabled = group({ queueingStrategy: 'Disabled', resourceLimits: { coveredResources: [], resources: {} } });
  const second = pageModel(disabled).model;
  second.editGroup(disabled);
  second.form.queueing = true;
  await second.saveGroup();
  assert.equal(saved.spec.scheduling.queueingStrategy, 'BestEffortFIFO');
});

test('separate group and quota edits retain custom durations and partially configured node tolerations', async () => {
  const timed = { key: 'node.kubernetes.io/unreachable', operator: 'Exists', effect: 'NoExecute', tolerationSeconds: 120 };
  const unschedulable = { key: 'node.kubernetes.io/unschedulable', operator: 'Exists', effect: 'NoSchedule' };
  const custom = { key: 'workload', operator: 'Equal', value: 'render', effect: 'NoSchedule' };
  for (const tolerations of [[timed, custom, unschedulable], [timed, custom]]) {
    const existing = group({ tolerations, resourceLimits: { coveredResources: ['pods'], resources: { pods: '2' } } });
    const { model } = pageModel(existing);
    model.editGroup(existing);
    assert.equal('quotas' in model.form, false);
    const editor = quotaModel(existing);
    editor.editQuota.form.quotas.pods.value = '3';
    await editor.saveQuota();
    assert.equal(saved.spec.scheduling.resourceLimits.resources.pods, '3');
    assert.deepEqual(saved.spec.scheduling.tolerations, tolerations);
    model.form.tolerateNodes = !model.form.tolerateNodes;
    await model.saveGroup();
    assert.deepEqual(saved.spec.scheduling.tolerations, tolerations.length === 3 ? [custom] : [timed, custom, unschedulable]);
  }
});

test('existing dotted names remain editable without relaxing new group names', async () => {
  const existing = groupsApi.newBatchGroup('default', 'nightly.v2');
  existing.metadata.resourceVersion = '25';
  const { model, errors } = pageModel(existing);
  model.editGroup(existing);
  model.form.title = '夜间任务';
  await model.saveGroup();
  assert.deepEqual(errors, []);
  assert.equal(requestPath, groupsApi.getAppGroupApi() + '/nightly.v2');
  assert.equal(saved.metadata.resourceVersion, '25');
  assert.equal(saved.spec.info.title, '夜间任务');
  model.rows = [];
  model.editGroup(existing);
  await model.saveGroup();
  assert.equal(errors.length, 1);
  model.editGroup();
  model.form.title = model.form.name = 'nightly.v2';
  await model.saveGroup();
  assert.equal(errors.length, 2);
});

test('unchecking a quota removes coverage and preserves its value', async () => {
  const existing = group({ queueingStrategy: 'BestEffortFIFO', resourceLimits: { coveredResources: ['pods', 'cpu'], resources: { pods: '2', cpu: '1' } } });
  const model = quotaModel(existing);
  model.editQuota.form.quotas.pods.checked = false;
  await model.saveQuota();
  assert.deepEqual(saved.spec.scheduling.resourceLimits.coveredResources, ['cpu']);
  assert.deepEqual(saved.spec.scheduling.resourceLimits.resources, { pods: '2', cpu: '1' });
});

test('migrated groups display fixed units and preserve untouched quantities and one-way bandwidth', async () => {
  const resources = { 'rootfs-disk-size': '512Mi', 'example.com/custom': '2', cpu: '250m', memory: '512M', 'egress-bandwidth': '2G' };
  const existing = group({ resourceLimits: { coveredResources: Object.keys(resources), resources } });
  const model = quotaModel(existing);
  assert.equal(model.editQuota.form.quotas.cpu.value, '0.25');
  assert.equal(model.editQuota.form.quotas.memory.value, '0.476837158203125');
  assert.equal(model.editQuota.form.quotas['rootfs-disk-size'].value, '0.5');
  assert.equal(model.editQuota.form.quotas['egress-bandwidth'].value, '2000');
  assert.equal(model.editQuota.form.splitBandwidth, true);
  requestPath = '';
  await model.saveQuota();
  assert.equal(requestPath, '');
  model.openQuota(model.rows[0].group);
  model.editQuota.form.quotas.memory.value = '0.75';
  model.editQuota.form.quotas['rootfs-disk-size'].value = '1';
  await model.saveQuota();
  assert.deepEqual(saved.spec.scheduling.resourceLimits.resources, { ...resources, memory: '0.75Gi', 'rootfs-disk-size': '1Gi' });
  assert.deepEqual(saved.spec.scheduling.resourceLimits.coveredResources, Object.keys(resources));
});

test('raw byte quantities, uncommon suffixes and disabled limits survive edits', async () => {
  const resources = { cpu: '100u', memory: '536870912', 'rootfs-disk-size': '1e9', 'ingress-bandwidth': '2000000', 'egress-bandwidth': '2000000' };
  const existing = group({ resourceLimits: { coveredResources: ['cpu', 'memory', 'rootfs-disk-size', 'ingress-bandwidth'], resources } });
  const model = quotaModel(existing);
  assert.equal(model.editQuota.form.quotas.memory.value, '0.5');
  assert.equal(model.editQuota.form.quotas.cpu.value, '0.0001');
  assert.equal(model.editQuota.form.quotas['rootfs-disk-size'].value, '0.9313225746154785');
  assert.equal(model.editQuota.form.quotas['ingress-bandwidth'].value, '2');
  assert.equal(model.editQuota.form.quotas['egress-bandwidth'].value, '');
  requestPath = '';
  await model.saveQuota();
  assert.equal(requestPath, '');
});

test('new quotas default to Gi and Mbps and reject empty quantities', async () => {
  const model = quotaModel(group({}));
  for (const key of ['memory', 'rootfs-disk-size', 'egress-bandwidth']) {
    model.editQuota.form.quotas[key].checked = true;
    model.editQuota.form.quotas[key].value = '2';
  }
  await model.saveQuota();
  assert.deepEqual(saved.spec.scheduling.resourceLimits.resources, {
    memory: '2Gi', 'rootfs-disk-size': '2Gi', 'egress-bandwidth': '2M', 'ingress-bandwidth': '2M',
  });
  model.openQuota(saved);
  model.editQuota.form.quotas.memory.value = '';
  await model.saveQuota();
  assert.match(model.editQuota.error, /大于 0/);
});

test('bandwidth split mirrors upstream when disabled', async () => {
  const existing = group({ resourceLimits: { coveredResources: ['egress-bandwidth', 'ingress-bandwidth'], resources: { 'egress-bandwidth': '5M', 'ingress-bandwidth': '3M' } } });
  const model = quotaModel(existing);
  assert.equal(model.quotaText(existing), '上行5Mbps/下行3Mbps');
  assert.equal(model.editQuota.form.splitBandwidth, true);
  model.editQuota.form.splitBandwidth = false;
  await model.saveQuota();
  assert.equal(saved.spec.scheduling.resourceLimits.resources['ingress-bandwidth'], '5M');
  assert.equal(model.quotaText(saved), '5Mbps');
  assert.equal(page.includes('上行带宽'), true);
});

test('task detail only offers task creation and returns to groups via breadcrumbs', () => {
  const template = fs.readFileSync('src/' + plannedPage + '.vue', 'utf8').split('<script>')[0];
  assert.doesNotMatch(template, /关联资源|showResources|icon-refresh|刷新|返回分组|关联任务/);
  assert.doesNotMatch(page, /resourcesVisible|关联资源|openResourceBrowser/);
  assert.match(template, /<jobgroup v-if="!selectedName"/);
  const actions = template.match(/<div v-if="canAddTask"[^>]*>([\s\S]*?)<\/div>/)[1];
  assert.equal(actions.match(/<a-button\b/g).length, 1);
  assert.match(actions, /@click="openCronjobDrawer\(\)"[\s\S]*新增任务/);
  const view = vueMethods(plannedPage, {}, { query: { namespace: 'team', group: 'team.batch', tab: '2' } });
  assert.deepEqual(view.breadcrumbs.at(-2), { name: 'app-cronjob', label: '计划任务', query: { namespace: 'team' } });
});

test('task list excludes CronJob execution Jobs but retains logical tasks', () => {
  global.window = { formatDate: () => '' };
  const annotated = { annotations: { 'w7panel.com/group-name': 'batch' } };
  const own = { metadata: { ...annotated, name: 'own' } };
  const labelOnly = { metadata: { labels: { 'w7panel.com/group-name': 'batch' }, name: 'label-only' } };
  const child = { metadata: { ...annotated, name: 'child', ownerReferences: [{ kind: 'CronJob', name: 'cron' }] } };
  const manualRun = { metadata: { ...annotated, name: 'manual', labels: { 'w7panel.com/job-source': 'cronjob' } } };
  const tasks = vueMethods('views/app/cronjob/cronjob', {});
  tasks.namespaceActive = 'default';
  tasks.selectedName = 'batch';
  tasks.currentGroup = groupsApi.newBatchGroup('default','batch');
  const cron = { metadata: { ...annotated, name:'cron',uid:'daily' }, spec:{schedule:'* * * * *'} };
  tasks.setTasks([own,child,manualRun,labelOnly],[cron]);
  assert.deepEqual(tasks.joblist.map(row=>row.name),['own','label-only']);
  assert.deepEqual(tasks.list.map(row=>row.name),['cron']);
});

test('Helm tasks use the same namespace, explicit group and installation marker as admission', () => {
  const resource = (name, extra = {}) => ({
    metadata: { name, namespace: 'default', uid: name, annotations: { 'meta.helm.sh/release-name': 'batch', ...extra } },
  });
  const items = [
    resource('worker'),
    resource('install', { 'w7panel.com/skip-appgroup-scheduling': 'true' }),
    resource('foreign', { 'meta.helm.sh/release-namespace': 'other' }),
    resource('elsewhere', { 'w7panel.com/group-name': 'other' }),
    resource('explicit', { 'meta.helm.sh/release-name': 'other', 'w7panel.com/group-name': 'batch' }),
  ];
  for (const kind of ['Job', 'CronJob']) {
    const members = items.filter(item => groupsApi.getSchedulingGroup(item, 'default', kind) === 'batch');
    assert.deepEqual(members.map(item => item.metadata.name), ['worker', 'explicit']);
  }
  const web = { ...resource('web'), kind: 'Deployment', apiVersion: 'apps/v1' };
  assert.equal(groupsApi.getSchedulingGroup({ ...web, kind: 'Service' }, 'default'), '');
  const template = { metadata: { annotations: { 'w7panel.com/group-name': 'batch' } } };
  const job = { spec: { template } };
  assert.equal(groupsApi.getSchedulingGroup(job, 'default', 'Deployment'), 'batch');
  assert.equal(groupsApi.getSchedulingGroup({ spec: { jobTemplate: job } }, 'default', 'CronJob'), 'batch');
  assert.equal(groupsApi.getSchedulingGroup({ ...web, spec: job.spec }, 'default'), 'batch');
  assert.equal(groupsApi.getSchedulingGroup({ ...items[1], spec: job.spec }, 'default', 'Job'), '');
});

test('group page loads usage only when the popover opens', async t => {
  const { model } = pageModel();
  const current = group({ resourceLimits: { coveredResources: ['cpu'], resources: { cpu: '1' } } });
  current.status = { scheduling: { resources: { allocated: { cpu: '500m' }, used: { cpu: '250m' }, remaining: { cpu: '500m' } } } };
  global.document = new EventTarget();
  t.after(() => { model.stopUsage?.(); delete global.document; delete panelApi.get; });
  let calls = 0;
  panelApi.get = async path => {
    calls++;
    assert.equal(path, '/namespaces/default/appgroups/batch/usage');
    return {data: {cpu:'350m'}};
  };
  assert.equal(model.quotaRows(current)[0].used, '-');
  assert.equal(calls, 0);
  model.showUsage(current, true);
  await new Promise(resolve => setImmediate(resolve));
  const [cpu] = model.quotaRows(current);
  assert.equal(calls, 1);
  model.showUsage(current, false);
  assert.equal(current.status.scheduling.resources.used.cpu, '250m');
  assert.equal(cpu.used, '350m');
  assert.equal(cpu.allocated, '500m');
  assert.equal(cpu.remaining, '500m');
});

test('system disk alone loads system directory usage and refreshes only while open', async t => {
  const { model } = pageModel();
  const disk = 'rootfs-disk-size';
  const current = group({ resourceLimits: { coveredResources: [disk], resources: { [disk]: '2Gi' } } });
  global.document = new EventTarget();
  t.mock.timers.enable({apis: ['setTimeout']});
  t.after(() => { model.stopUsage?.(); delete global.document; delete panelApi.get; });
  const samples = [{[disk]:'536870912'}, {[disk]:'0'}, {'longhorn-actual-size':'256Mi'}];
  let calls = 0;
  panelApi.get = async () => ({data: samples[calls++]});
  const flush = () => new Promise(resolve => setImmediate(resolve));
  assert.equal(model.quotaRows(current)[0].used, '-');
  model.showUsage(current, true);
  await flush();
  assert.deepEqual(model.quotaRows(current)[0], {
    name:'系统盘', limit:'2 Gi', allocated:'0 Mi', used:'512 Mi', remaining:'-', pending:'0 Mi',
  });
  t.mock.timers.tick(10000);
  await flush();
  assert.equal(model.quotaRows(current)[0].used, '0 Mi');
  t.mock.timers.tick(10000);
  await flush();
  assert.equal(model.quotaRows(current)[0].used, '-');
  model.showUsage(current, false);
  t.mock.timers.tick(20000);
  await flush();
  assert.equal(calls, 3);
});

test('bandwidth-only popovers refresh Mbps while visible and distinguish zero from missing', async t => {
  const { model } = pageModel();
  const down = 'ingress-bandwidth', up = 'egress-bandwidth';
  const current = group({ resourceLimits: { coveredResources: [down], resources: { [down]: '10M' } } });
  current.status = { scheduling: { resources: { allocated: { [down]: '2M' }, used: { [down]: '3M' } } } };
  global.document = new EventTarget();
  t.mock.timers.enable({apis: ['setTimeout']});
  t.after(() => { model.stopUsage?.(); delete global.document; delete panelApi.get; });
  let calls = 0;
  panelApi.get = async () => ({data: ++calls === 1 ? {cpu:'1m'} : { [down]: '1500k', [up]: '0' }});
  const flush = () => new Promise(resolve => setImmediate(resolve));
  model.showUsage(current, true);
  await flush();
  assert.equal(model.quotaRows(current)[0].used, '-');
  t.mock.timers.tick(10000);
  await flush();
  assert.deepEqual(model.quotaRows(current)[0], {
    name: '下行带宽', limit: '10 Mbps', allocated: '2 Mbps', used: '1.5 Mbps', remaining: '-', pending: '0 Mbps',
  });
  t.mock.timers.tick(9999);
  await flush();
  assert.equal(calls, 2);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(calls, 3);
  model.showUsage(current, false);
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(calls, 3);
  assert.equal(model.quotaRows(current)[0].used, '-');
  current.spec.scheduling.resourceLimits.coveredResources = [up];
  model.showUsage(current, true);
  await flush();
  assert.equal(model.quotaRows(current)[0].used, '0 Mbps');
  model.showUsage(current, false);
  current.spec.scheduling.resourceLimits.coveredResources = ['pods'];
  model.showUsage(current, true);
  await flush();
  assert.equal(calls, 4);
});

function vueMethods(path, client, route) {
  const body = fs.readFileSync('src/' + path + '.vue', 'utf8').match(/<script[^>]*>([\s\S]*?)<\/script>/)[1]
    .replace(/^\s*import .*$/gm, '').replace(/components:\s*\{[^}]*\}/, 'components:{}')
    .replace('export default', 'return ');
  const view = new Function('k8sproxy', 'quantity', 'RESOURCE_GROUP_LABEL', ...Object.keys(resourcesApi), ...Object.keys(groupsApi), body)(
    client, quantity, resources.RESOURCE_GROUP_LABEL, ...Object.values(resourcesApi), ...Object.values(groupsApi));
  const model = { ...view.data(), ...view.methods, namespaceActive: 'team' };
  if (route) {
    model.$route = route;
    for (const [name, get] of Object.entries(view.computed)) Object.defineProperty(model, name, { get });
  }
  return model;
}

test('application scripts list real Jobs in the selected workload space, group and app', async () => {
  global.window = { formatDate: value => value };
  const labels = {'w7panel.com/group-name':'owner.shop', 'w7panel.com/job-source':'appgroup', app:'web'};
  const job = (name, overrides = {}) => ({
    metadata: {name, uid:name, namespace:'runtime', creationTimestamp:'2026-12-24T01:00:00Z', labels, ...overrides},
  });
  const requests = [];
  const model = vueMethods('views/app/pages/job', {
    get: async (path, options) => {
      requests.push({path, selector:options.params.labelSelector});
      return {data:{items:[
        job('custom'),
        job('install', {creationTimestamp:'2026-12-25T01:00:00Z', labels:{...labels,'w7panel.com/shell-type':'install'}}),
        job('other-space', {namespace:'owner'}),
        job('other-group', {labels:{...labels,'w7panel.com/group-name':'other.shop'}}),
        job('other-source', {labels:{...labels,'w7panel.com/job-source':'cronjob'}}),
        job('other-app', {labels:{...labels,app:'worker'}}),
        job('deleting', {deletionTimestamp:'2026-12-25T01:00:00Z'}),
      ]}};
    },
  });
  model.groupIdentity = {groupName:'owner.shop', namespace:'owner'};
  model.data = {metadata:{name:'web', namespace:'runtime'}};
  await model.getList();
  assert.deepEqual(requests, [{
    path:'/apis/batch/v1/namespaces/runtime/jobs',
    selector:'w7panel.com/group-name=owner.shop,w7panel.com/job-source=appgroup,app=web',
  }]);
  assert.deepEqual(model.joblist.map(row => [row.name, row.installation]), [['install',true], ['custom',false]]);
  const install = model.joblist[0];
  model.toLog(install);
  assert.equal(model.namespaceActive, 'runtime');
  assert.equal(model.log.name, 'install');
  assert.equal(model.log.installation, true);
  model.toDelete(install);
  model.openYaml(install);
  assert.equal(requests.length, 1);
});

test('application scripts never query without a resolved group, namespace and workload', async () => {
  const model = vueMethods('views/app/pages/job', {get: () => assert.fail('unexpected Job query')});
  for (const [groupIdentity, metadata] of [
    [null, {name:'web',namespace:'team'}],
    [{groupName:'team.shop'}, {name:'web'}],
    [{groupName:'team.shop',namespace:'team'}, {}],
  ]) {
    model.groupIdentity = groupIdentity;
    model.data = {metadata};
    model.joblist = [{name:'old'}];
    await model.getList();
    assert.deepEqual(model.joblist, []);
  }
});

test('new Job and CronJob round-trip through the group list before status arrives', async () => {
  global.window = { formatDate: () => '' };
  const batch = groupsApi.newBatchGroup('team','batch');
  const { model } = pageModel(batch);
  model.namespaceActive = 'team';
  model.editGroup(batch);
  await model.saveGroup();
  assert.equal(requestPath, '/apis/w7panel.com/v1alpha1/appgroups/team.batch');
  assert.equal(saved.metadata.name, 'team.batch');
  for (const runtype of ['1', '2']) {
    const form = vueMethods('views/app/cronjob/cronjob-drawer', api);
    form.type = runtype === '1' ? 'cronjob' : 'job';
    form.group = batch;
    form.createName = () => 'demo';
    await form.getData();
    assert.equal(form.form.name, 'demo');
    form.form.name = 'custom-id';
    form.$refs = { editor: { formToData: () => ({ containers: [{ image: 'demo' }] }) } };
    const task = form.formTodata();
    assert.equal(task.metadata.name, 'custom-id');
    assert.equal(task.metadata.annotations['w7panel.com/group-name'], 'team.batch');
    assert.equal(task.metadata.annotations['w7panel.com/jobgroup'], undefined);
    if (runtype === '1') assert.equal(task.spec.jobTemplate.metadata.annotations['w7panel.com/group-name'], 'team.batch');
    const view = vueMethods(plannedPage, {}, {query:{group:'team.batch'}});
    view.currentGroup = batch;
    if (runtype === '1') view.setTasks([], [task]);
    else view.setTasks([task], []);
    assert.equal((runtype === '1' ? view.list : view.joblist)[0].dataItem, task);
    form.group = null;
    assert.equal(form.formTodata().metadata.annotations['w7panel.com/group-name'], undefined);
  }
});

test('image build settings delegate occupancy checks to live delete admission', async () => {
  let group;
  const deleted = [];
  const client = {
    get: async path => {
      assert.equal(path, '/apis/w7panel.com/v1alpha1/appgroups/team.image-build');
      if (!group) throw {response:{status:404}};
      return {data:group};
    },
    post: async (path, value) => {
      assert.equal(path, '/apis/w7panel.com/v1alpha1/appgroups');
      group = value;
      group.metadata.uid = 'u1';
      group.metadata.resourceVersion = '1';
      return { data:group };
    },
    put: async (path, value) => {
      assert.equal(path, '/apis/w7panel.com/v1alpha1/appgroups/team.image-build');
      group = value;
      return {data:group};
    },
    delete: async (path, options) => {
      deleted.push(path);
      assert.deepEqual(options.data.preconditions, {uid:'u1', resourceVersion:'1'});
      throw {response:{status:403, data:{message:'请先清理关联资源，再关闭构建任务'}}};
    },
  };
  const model = vueMethods('views/cluster/nodes/image-list', client);
  const errors = [];
  model.$message = { success(){}, warning(){}, error:message => errors.push(message) };
  await model.openBuildTasks();
  assert.equal(model.buildGroup.enabled, false);
  model.buildGroup.enabled = true;
  model.buildGroup.concurrency = 3;
  await model.saveBuildGroup();
  assert.equal(group.kind, 'AppGroup');
  assert.equal(group.spec.scheduling.queueingStrategy, 'StrictFIFO');
  assert.equal(group.metadata.labels['w7panel.com/resource-type'], 'batch');
  assert.equal(group.metadata.labels['w7panel.com/core-app'], 'true');
  assert.equal(group.metadata.labels['w7panel.com/deny-delete'], 'true');
  delete group.metadata.labels['w7panel.com/core-app'];
  delete group.metadata.labels['w7panel.com/deny-delete'];
  group.metadata.labels.custom = 'keep';
  assert.deepEqual(group.spec.scheduling.resourceLimits, {coveredResources:['pods'], resources:{pods:'3'}});
  group.spec.scheduling.nodeLabels = {pool:'build'};
  group.spec.scheduling.resourceLimits.coveredResources.push('cpu');
  group.spec.scheduling.resourceLimits.resources.cpu = '500m';
  await model.openBuildTasks();
  assert.equal(model.buildGroup.concurrency, 3);
  model.buildGroup.concurrency = 4;
  await model.saveBuildGroup();
  assert.equal(group.spec.scheduling.nodeLabels.pool, 'build');
  assert.equal(group.metadata.labels.custom, 'keep');
  assert.equal(group.metadata.labels['w7panel.com/core-app'], 'true');
  assert.equal(group.metadata.labels['w7panel.com/deny-delete'], 'true');
  assert.equal(group.spec.scheduling.resourceLimits.resources.pods, '4');
  assert.equal(group.spec.scheduling.resourceLimits.resources.cpu, '500m');
  assert.deepEqual(group.spec.scheduling.resourceLimits.coveredResources, ['pods','cpu']);
  model.buildGroup.enabled = false;
  await model.saveBuildGroup();
  assert.deepEqual(deleted, ['/apis/w7panel.com/v1alpha1/appgroups/team.image-build']);
  assert.deepEqual(errors, ['请先清理关联资源，再关闭构建任务']);
  assert.equal(model.buildGroup.enabled, true);
  group.metadata.labels['w7panel.com/resource-type'] = 'apps';
  assert.equal(await groupsApi.getImageBuildGroup(client, 'team'), group);
  assert.equal(deleted.length, 1);
});

test('build list and delete operate on individual Jobs, never aggregate Workload', async () => {
  global.window = {formatDate: () => ''};
  const group = groupsApi.newBatchGroup('team', 'image-build');
  group.spec.scheduling = {queueingStrategy:'StrictFIFO',resourceLimits:{resources:{pods:'1'}}};
  group.status = {scheduling:{items:[{kind:'Job',uid:'q',phase:'Queued'}]}};
  const job = uid => ({metadata:{name:uid,uid,annotations:{'w7panel.com/group-name':group.metadata.name}}});
  const legacy = job('ok');
  legacy.metadata.annotations['w7panel.com/group-name'] = 'image-build';
  legacy.status = {conditions:[{type:'Complete',status:'True'}]};
  const other = job('other');
  other.metadata.annotations['w7panel.com/group-name'] = 'elsewhere.image-build';
  const jobs = [job('q'), legacy, other, {metadata:{name:'unbound'}}];
  const deleted = [];
  const model = vueMethods('views/cluster/nodes/build-image', {
    get: async path => ({data:path.endsWith('/jobs') ? {items:jobs} : group}),
    delete: async (path, opts) => deleted.push([path, opts.data.preconditions.uid]),
  });
  model.$message = {success(){}, error:assert.fail};
  await model.getList();
  assert.deepEqual(model.list.map(r => r.statusTxt), ['排队中', '成功']);
  await model.delItem(model.list[0]);
  assert.deepEqual(deleted, [['/apis/batch/v1/namespaces/team/jobs/q','q']]);
});

test('edits and deletes use the namespace key and current group identity', async () => {
  const stored = groupsApi.newBatchGroup('team', 'batch');
  Object.assign(stored.metadata, { uid: 'original', resourceVersion: '9' });
  const path = groupsApi.getAppGroupApi() + '/team.batch';
  const { model, errors } = pageModel(stored);
  model.namespaceActive = 'team';
  const original = api.get;
  const current = structuredClone(stored);
  api.get = async url => ({ data: url === path ? current : { items: [stored] } });
  try {
    const selected = model.rows[0].group;
    model.editGroup(selected);
    await model.saveGroup();
    assert.equal(requestPath, path);
    assert.equal(saved.metadata.name, stored.metadata.name);
    requestPath = '';
    current.metadata.uid = 'replacement';
    await model.deleteGroup(selected);
    current.metadata.uid = 'original';
    current.metadata.labels['w7panel.com/namespace'] = 'other';
    await model.deleteGroup(selected);
    assert.equal(requestPath, '');
    assert.equal(errors.length, 2);
    current.metadata.labels['w7panel.com/namespace'] = 'team';
    await model.deleteGroup(selected);
    assert.equal(requestPath, path);
    assert.deepEqual(deleteOptions.data.preconditions, {uid:'original',resourceVersion:'9'});
    const tasks = vueMethods(plannedPage,api,{query:{group:'team.batch'}});
    tasks.currentGroup = selected;
    tasks.permission = ['app/cronjob/delete'];
    tasks.getData = () => {};
    tasks.$message = {success(){},error:assert.fail};
    await tasks.toDelete({type:'jobs',name:'once',dataItem:{metadata:{uid:'j1'}}});
    assert.equal(requestPath, '/apis/batch/v1/namespaces/team/jobs/once');
    assert.equal(deleteOptions.data.preconditions.uid, 'j1');
  } finally { api.get = original; }
});

test('image-build performs only one lookup and refuses an occupied name', async () => {
  const calls = [];
  const client = { get: async url => {
    calls.push(url);
    throw { response: { status: 404 } };
  }};
  assert.equal(await groupsApi.getImageBuildGroup(client, 'team'), null);
  assert.deepEqual(calls, [groupsApi.getAppGroupApi() + '/team.image-build']);
  const app = { metadata: { name: 'image-build', labels: { 'w7panel.com/namespace': 'default' } } };
  client.get = async () => ({ data: app });
  await assert.rejects(groupsApi.getImageBuildGroup(client, 'default'), /占用/);
});

test('finished Jobs retain their result even with a legacy suspend flag', () => {
  const model = vueMethods('views/app/cronjob/cronjob', {});
  const job = {spec:{suspend:true}, status:{conditions:[{type:'Complete',status:'False'}]}};
  assert.equal(model.jobResult(job).status_text, '挂起');
  job.status.conditions[0].status = 'True';
  assert.equal(model.jobResult(job).status_text, '成功');
  assert.equal(model.jobResult(job).suspend, false);
  job.status.conditions[0].type = 'Failed';
  assert.equal(model.jobResult(job).status_text, '失败');
  assert.equal(model.jobResult({}).status_text, '待调度');
  assert.equal(model.jobResult({status:{active:1,succeeded:1}}).status_text, '运行中');
});

test('list category stays fixed while dependency checks include mixed groups', async () => {
  const batch = groupsApi.newBatchGroup('default', 'build');
  const app = {metadata:{name:'normal',labels:{'w7panel.com/namespace':'default'},uid:'app-id'}};
  batch.metadata.uid = 'mixed-id';
  batch.spec.dependencies = [{name:'normal'}];
  batch.status = {runtime:{items:[{kind:'Deployment'}]},scheduling:{items:[{kind:'Job'}]}};
  app.status = {scheduling:{items:[{kind:'Job'}]}};
  const deleted = [];
  const client = {
    get: async url => ({data: url.endsWith('/build') ? batch : url.endsWith('/normal') ? app : {items:[app,batch]}}),
    delete: async (url,opts) => deleted.push([url,opts.data.preconditions.uid]),
  };
  assert.deepEqual(await groupsApi.listAppGroupsByType(client, ''), [app]);
  batch.status = {};
  assert.deepEqual(await groupsApi.listAppGroupsByType(client, ''), [app]);
  await groupsApi.uninstallAppGroup(client,'default','normal',{waitForDeletion:false});
  assert.deepEqual(deleted, [[groupsApi.getAppGroupApi()+'/build','mixed-id'],[groupsApi.getAppGroupApi()+'/normal','app-id']]);
});

test('resource lookups use the namespace independently of list category', async () => {
  assert.equal(decodeURIComponent(groupsApi.groupListPath('team').split('=')[1]),
    'w7panel.com/namespace=team');
  const batch = groupsApi.newBatchGroup('default','demo');
  const client = {get: async url => ({data:url.endsWith('/demo') ? batch : {items:[batch]}})};
  assert.deepEqual(await resources.loadResourcesByGroupNames(client,resources.APPGROUP_API,['demo'],true),[batch]);
});

test('task titles open history and the action column uses panel icons and delete confirmation', () => {
  const source = fs.readFileSync('src/' + plannedPage + '.vue', 'utf8');
  const detail = source.slice(source.indexOf('<a-tabs'), source.indexOf('<job-log'));
  const actions = detail.slice(detail.indexOf('title="操作"'));
  assert.match(detail, /<a-table\b[^>]*class="cptable"/);
  assert.match(detail, /<a-link[^>]+@click="showHis\(record\)"[^>]*>\s*{{record.title \|\| record.name}}/);
  assert.doesNotMatch(actions, /showHis|执行记录|日志/);
  assert.match(actions, /<icon-play-circle\b/);
  assert.match(actions, /<icon-play-arrow\b/);
  const confirm = actions.match(/<a-popconfirm\b[^>]*>/)[0];
  assert.match(confirm, /class="popconfirm-delete"/);
  assert.match(confirm, /type="warning"/);
  assert.match(confirm, /:ok-button-props="[^"]*danger/);
  assert.match(confirm, /@ok="toDelete\(record\)"/);
  assert.match(confirm, /v-if="canDeleteTask\(record\)"/);
  assert.match(page, /v-if="canDeleteGroup\(group\)"/);
  assert.match(page, /permission\.includes\('app\/jobgroups\/delete'\)/);
});

test('deny-delete protects tasks and the group independently of the group name', async () => {
  const group = groupsApi.newBatchGroup('team', 'reports');
  const key = 'w7panel.com/deny-delete';
  group.metadata.labels[key] = 'true';
  const view = vueMethods(plannedPage, {delete:assert.fail}, {query:{group:'team.reports'}});
  view.currentGroup = group;
  view.permission = ['app/cronjob/delete', 'app/cronjob/add', 'app/cronjob/edit'];
  const {model} = pageModel(group);
  model.namespaceActive = 'team';
  assert.equal(model.canDeleteGroup(group), false);
  assert.equal(model.canDeleteFromGroup(group), false);
  requestPath = '';
  await model.deleteGroup(group);
  assert.equal(requestPath, '');
  model.editGroup(group);
  assert.equal(model.form.show, true);
  assert.equal(view.canAddTask, true);
  for (const type of ['jobs', 'cronjobs']) {
    const row = {type, name:'daily', dataItem:{metadata:{uid:type}}};
    assert.equal(view.readOnly(row), false);
    assert.equal(view.canDeleteTask(row), false);
    await view.toDelete(row);
    group.metadata.labels[key] = 'false';
    assert.equal(view.canDeleteTask(row), true);
    assert.equal(model.canDeleteGroup(group), true);
    view.permission = [];
    assert.equal(view.canDeleteTask(row), false);
    await view.toDelete(row);
    view.permission = ['app/cronjob/delete'];
    group.metadata.labels[key] = 'true';
  }
});

test('system task controls and source follow the loaded AppGroup, even after a rename', async () => {
  global.window = {formatDate:()=>''};
  const group = groupsApi.newBatchGroup('team', 'maintenance', '系统维护');
  group.metadata.labels['w7panel.com/core-app'] = 'true';
  group.metadata.labels['w7panel.com/deny-delete'] = 'true';
  const view = vueMethods(plannedPage, {get:assert.fail, delete:assert.fail}, {query:{group:'team.maintenance'}});
  view.permission = ['app/cronjob/delete','app/cronjob/edit','app/cronjob/add'];
  view.currentGroup = group;
  const task = name => ({metadata:{name, uid:name, namespace:'team', annotations:{'w7panel.com/group-name':group.metadata.name}},
    spec:{schedule:'5 * * * *'}});
  view.setTasks([task('run')], [task('timer')]);
  assert.equal(view.canAddTask, false);
  assert.equal(view.canDeleteTasks, false);
  assert.equal(view.systemGroup, true);
  for (const row of [view.joblist[0], view.list[0]]) {
    assert.equal(row.sourceTitle, '系统维护');
    assert.equal(view.readOnly(row), true);
    await view.toDelete(row);
    await view.toYaml(row);
    view.toEdit(row);
    assert.equal(view.form.show, false);
  }
  const {model} = pageModel(group);
  model.editGroup(group);
  assert.equal(model.form.show, false);
  // A resource name alone must not confer protection.
  view.$route.query.group = 'team.image-build';
  view.currentGroup = groupsApi.newBatchGroup('team', 'image-build');
  delete view.currentGroup.metadata.labels['w7panel.com/core-app'];
  delete view.currentGroup.metadata.labels['w7panel.com/deny-delete'];
  assert.equal(view.systemGroup, false);
  assert.equal(view.canDeleteTasks, true);
  assert.equal(model.canDeleteGroup(view.currentGroup), true);
});

test('scheduled task deletion is scoped to the displayed Job or CronJob UID', async () => {
  const view = vueMethods(plannedPage, api, {query:{group:'team.batch'}});
  view.currentGroup = groupsApi.newBatchGroup('team','batch');
  view.permission = ['app/cronjob/delete'];
  view.getData = () => {};
  view.$message = {success(){}, error:assert.fail};
  for (const type of ['jobs','cronjobs']) {
    await view.toDelete({type,name:'demo',dataItem:{metadata:{uid:type+'-id'}}});
    assert.equal(requestPath, '/apis/batch/v1/namespaces/team/'+type+'/demo');
    assert.equal(deleteOptions.data.preconditions.uid, type+'-id');
  }
});

test('running a Job again retains application resources and discards the old controller and pause state', async () => {
  const group = 'w7panel.com/group-name';
  const labels = { [group]: 'suite', 'w7panel.com/job-source': 'appgroup' };
  const generated = { 'controller-uid': 'u', 'batch.kubernetes.io/controller-uid': 'u', 'job-name': 'old', 'batch.kubernetes.io/job-name': 'old' };
  const annotations = { [group]: 'suite', 'kubernetes.io/ingress-bandwidth': '1M', 'sysrunc.io/rootfs-disk-size': '512Mi' };
  const old = {
    metadata: { name: 'old', uid: 'u', resourceVersion: '23', managedFields: [], labels: { ...labels, ...generated },
      annotations: { [group]: 'suite', 'w7panel.com/desired-suspend': 'true', 'addon.w7panel.com/resume': '{"0":true}' } },
    spec: { selector: {}, manualSelector: true, suspend: true, parallelism: 2,
      template: { metadata: { labels: { ...labels, ...generated }, annotations }, spec: { containers: [{ image: 'example', resources: { limits: { cpu: '1' } } }] } } },
    status: { succeeded: 1 },
  };
  let copy;
  const view = vueMethods('views/app/cronjob/cronjob', {
    get: async () => ({ data: old }),
    post: async (url, body) => {
      assert.equal(url, '/apis/batch/v1/namespaces/team/jobs');
      copy = body;
    },
  });
  view.createName = () => 'new';
  await view.copyJob({ name: 'old' });
  const migrated = { [group]: 'suite', 'w7panel.com/job-source': 'appgroup' };
  assert.deepEqual(copy.metadata, { name: 'new', namespace: 'team', labels: migrated, annotations: { [group]: 'suite' } });
  assert.deepEqual(copy.spec.template.metadata, { labels: migrated, annotations });
  assert.deepEqual(copy.spec.template.spec, old.spec.template.spec);
  assert.equal(copy.spec.suspend, false);
  assert.equal(copy.spec.parallelism, 2);
  assert.equal(copy.spec.selector, undefined);
  assert.equal(copy.spec.manualSelector, undefined);
  assert.equal(copy.status, undefined);
  assert.equal(old.metadata.labels['job-name'], 'old');
  const form = vueMethods('views/app/cronjob/cronjob-drawer', api);
  form.id = 'old';
  form.data = old;
  form.form.kind = 'jobs';
  form.$refs = { editor: { formToData: () => old.spec.template.spec } };
  assert.deepEqual(form.formTodata().spec.template.metadata, { labels: migrated, annotations });
});

test('only new tasks in the resource group form opt in to same-node placement', () => {
  const key = 'w7panel.com/group-name';
  for (const runtype of ['1', '2']) {
    const drawer = vueMethods('views/app/cronjob/cronjob-drawer', api);
    drawer.form.kind = runtype === '1' ? 'cronjobs' : 'jobs';
    drawer.group = groupsApi.newBatchGroup('default', 'suite');
    const template = item => (item.spec.jobTemplate?.spec || item.spec).template;
    const inputs = { containers: [{ image: 'demo' }] };
    drawer.$refs = { editor: { formToData: () => inputs } };
    drawer.group.spec.scheduling = {placementStrategy:'spread'};
    const spread = template(drawer.formTodata());
    assert.equal(spread.spec.affinity, undefined);
    assert.equal(spread.metadata.labels[key], undefined);
    drawer.group.spec.scheduling.placementStrategy = 'binpack';
    const task = drawer.formTodata();
    const pod = template(task);
    const rule = { labelSelector: { matchLabels: { [key]: 'suite' } }, topologyKey: 'kubernetes.io/hostname' };
    assert.equal(pod.metadata.labels[key], 'suite');
    assert.deepEqual(pod.spec.affinity.podAffinity.requiredDuringSchedulingIgnoredDuringExecution, [rule]);
    inputs.saveSelectContainerLabels = [{ app: 'db' }];
    const terms = template(drawer.formTodata()).spec.affinity.podAffinity.requiredDuringSchedulingIgnoredDuringExecution;
    assert.deepEqual(terms.map(term => term.labelSelector.matchLabels), [{ app: 'db' }, { [key]: 'suite' }]);
    delete inputs.saveSelectContainerLabels;
    drawer.id = 'saved';
    drawer.data = task;
    assert.deepEqual(template(drawer.formTodata()).spec.affinity, pod.spec.affinity);
    drawer.id = '';
    drawer.group = null;
    assert.equal(template(drawer.formTodata()).spec.affinity, undefined);
  }
});

test('new CronJobs and Jobs get a deadline, but only CronJobs get a concurrency policy', () => {
  const drawer = vueMethods('views/app/cronjob/cronjob-drawer', api);
  drawer.$refs = {editor:{formToData:()=>({containers:[]})}};
  const cron = drawer.formTodata();
  assert.equal(cron.spec.concurrencyPolicy, 'Forbid');
  assert.equal(cron.spec.jobTemplate.spec.activeDeadlineSeconds, 300);
  assert.equal('backoffLimit' in JSON.parse(JSON.stringify(cron)).spec.jobTemplate.spec, false);
  drawer.form.backoffLimit = 0;
  assert.equal(drawer.formTodata().spec.jobTemplate.spec.backoffLimit, 0);
  drawer.form.kind = 'jobs';
  const job = drawer.formTodata();
  assert.equal(job.kind, 'Job');
  assert.equal(job.spec.activeDeadlineSeconds, 300);
  assert.equal(job.spec.backoffLimit, 0);
  assert.equal('concurrencyPolicy' in job.spec, false);
});

test('editing a CronJob title preserves concurrency, scheduling and Job settings', async () => {
  const spec = {
    containers: [{name:'worker', image:'worker'}], restartPolicy: 'OnFailure', serviceAccountName: 'runner',
    nodeSelector: {pool:'compute'}, tolerations: [{key:'worker', operator:'Exists'}],
    imagePullSecrets: [{name:'private'}], volumes: [{name:'cache', emptyDir:{}}],
  };
  const original = { parallelism: 4, completions: 8, backoffLimit: 1, activeDeadlineSeconds: 900, template: {spec} };
  const existing = { metadata:{name:'nightly'},spec:{schedule:'0 12 * * *',concurrencyPolicy:'Replace',jobTemplate:{
    metadata:{labels:{searchJob:'search',origin:'test'}, annotations:{custom:'yes'}},spec: original,
  }}};
  const drawer = vueMethods('views/app/cronjob/cronjob-drawer', {get:async()=>({data:existing})});
  drawer.id = 'nightly';
  drawer.type = 'cronjob';
  drawer.visible = true;
  drawer.getData();
  await Promise.resolve();
  drawer.form.title = 'updated';
  drawer.$refs = {editor:{formToData:()=>({containers:spec.containers})}};
  const result = drawer.formTodata();
  assert.equal(result.spec.concurrencyPolicy, 'Replace');
  assert.equal(result.spec.schedule, '0 12 * * *');
  const template = result.spec.jobTemplate;
  assert.equal(template.metadata.labels.origin, 'test');
  assert.equal(template.metadata.annotations.custom, 'yes');
  assert.equal(template.metadata.annotations.title, 'updated');
  assert.equal(template.spec.parallelism, 4);
  assert.equal(template.spec.completions, 8);
  assert.equal(template.spec.backoffLimit, 1);
  assert.equal(template.spec.activeDeadlineSeconds, 900);
  assert.deepEqual(JSON.parse(JSON.stringify(template.spec.template.spec)), spec);
  drawer.form.activeDeadlineSeconds = undefined;
  drawer.form.backoffLimit = undefined;
  const payload = JSON.parse(JSON.stringify(drawer.formTodata()));
  assert.equal('activeDeadlineSeconds' in payload.spec.jobTemplate.spec, false);
  assert.equal('backoffLimit' in payload.spec.jobTemplate.spec, false);
});

test('ordinary Job form preserves an explicit zero retry limit', async () => {
  const existing = { metadata: { name: 'manual' }, spec: { backoffLimit: 0 } };
  const drawer = vueMethods('views/app/cronjob/cronjob-drawer', { get: async () => ({ data: existing }) });
  drawer.id = 'manual';
  drawer.type = 'job';
  drawer.visible = true;
  drawer.getData();
  await Promise.resolve();
  drawer.$refs = { editor: { formToData: () => ({ containers: [] }) } };
  assert.equal(drawer.formTodata().spec.backoffLimit, 0);
});

test('manual CronJob runs use clean identities and retain the Job template', async () => {
  const name = 'w7panel.com/group-name';
  const cron = {
    metadata:{uid:'old',annotations:{[name]:'suite','addon.w7panel.com/resume':'{}'}},
    spec:{jobTemplate:{metadata:{labels:{searchJob:'keep'},annotations:{'w7panel.com/desired-suspend':'true'}},
      spec:{parallelism:3,template:{spec:{containers:[{image:'backup'}]}}}}},
  };
  let job;
  const view = vueMethods('views/app/cronjob/cronjob',{get:async()=>({data:cron}),post:async(_,body)=>{job=body;}});
  view.createName = ()=>'run';
  await view.exeOnce({name:'backup'});
  assert.deepEqual(job.metadata.annotations,{[name]:'suite'});
  assert.equal(job.metadata.uid,undefined);
  assert.equal(job.metadata.labels.searchJob,'keep');
  assert.equal(job.spec.parallelism,3);
  assert.equal(job.spec.suspend,false);
});

test('queue indicator requires coverage and an enabled strategy', () => {
  const {model} = pageModel();
  const resourceLimits = {coveredResources:['pods']};
  assert.equal(model.queueingLabel({resourceLimits}), '已开启');
  assert.equal(model.queueingLabel({queueingStrategy:'Disabled',resourceLimits}), '已关闭');
  assert.equal(model.queueingLabel({resourceLimits:{coveredResources:[]}}), '未设置配额');
});

test('resource group warns about explicit cleanup and reports over-quota status', () => {
  assert.match(page, /仅在模板中绑定的资源/);
  assert.match(page, /仅按 Helm 发布名关联的资源会保留/);
  assert.match(page, /因配额排队的副本和任务将恢复，手动暂停的任务保持暂停/);
  assert.match(page, /InvalidResources/);
  assert.match(page, /group.status\?\.scheduling\?\.phase === 'OverQuota'/);
});

const plannedPage = 'views/app/cronjob/cronjob';

function renderColumn(source, title, methods = {}) {
  const { compile, createSSRApp } = require('vue');
  const { renderToString } = require('vue/server-renderer');
  const column = source.split('title="' + title + '"')[1].split('</a-table-column>')[0];
  const cell = column.match(/<template #cell="[^"]+">([\s\S]*?)<\/template>/)[1];
  const render = compile(cell, { isCustomElement: tag => tag.startsWith('a-') });
  return record => renderToString(createSSRApp({ render, methods, data: () => ({ record }) }));
}

test('task list shows the last run under the schedule without separate source or last-run columns', async () => {
  const source = fs.readFileSync('src/' + plannedPage + '.vue', 'utf8');
  assert.doesNotMatch(source, /title="来源"|title="上次执行时间"/);
  const show = renderColumn(source, '执行周期');
  global.window = { formatDate: value => value };
  const view = vueMethods(plannedPage, {});
  view.currentGroup = groupsApi.newBatchGroup('team', 'backup');
  const cron = (name, lastScheduleTime) => ({
    metadata: { name, uid: name, labels: { 'w7panel.com/group-name': 'team.backup' } },
    spec: { schedule: '0 1 * * *' },
    status: { lastScheduleTime },
  });
  view.setTasks([], [cron('new'), cron('daily', '2026-12-29 01:00:00')]);
  assert.match(await show(view.list[0]), /上次执行 -/);
  assert.match(await show(view.list[1]), /每天 01:00:00 执行<\/div>\s*<div class="subtext">上次执行 2026-12-29 01:00:00/);
});

test('only system batch groups show the system tag next to their title', async () => {
  const show = renderColumn(page, '分组名称', component.methods);
  const build = groupsApi.newBatchGroup('team', 'image-build');
  const row = group => ({ group, name: group.metadata.name, title: groupsApi.getAppGroupTitle(group) });
  assert.match(await show(row(build)), /镜像构建<\/a-link>\s*<a-tag[^>]*>系统任务<\/a-tag>/);
  assert.doesNotMatch(await show(row(groupsApi.newBatchGroup('team', 'default-jobs', '默认任务'))), /系统任务/);
  delete build.metadata.labels['w7panel.com/core-app'];
  assert.doesNotMatch(await show(row(build)), /系统任务/);
});

test('only periodic task rows expose the policy selector, immediately before status', () => {
  const drawer = fs.readFileSync('src/' + plannedPage + '-drawer.vue', 'utf8');
  assert.doesNotMatch(drawer.split('</template>\n\n<script')[0], /label="并发策略"|label="超时（秒）"|label="失败重试次数"|form\.concurrencyPolicy/);
  const source = fs.readFileSync('src/' + plannedPage + '.vue', 'utf8');
  const columns = source.split(`<template v-if="activekey === '1'">`)[1].split('<template v-else>')[0];
  assert.match(columns, /title="并发策略"[^>]*>\s*<template[^>]*>\s*<a-select[^]*?record\.dataItem\.spec\.concurrencyPolicy \|\| 'Allow'[^]*?changeConcurrencyPolicy\(record,value\)[^]*?<\/a-table-column>\s*<a-table-column title="状态"[^>]*>/);
});

test('policy changes patch only the current CronJob, guard permissions and retain the last saved value on error', async () => {
  global.window = {formatDate:()=>''};
  const currentGroup = groupsApi.newBatchGroup('team','suite');
  const live = {
    metadata:{uid:'original',resourceVersion:'42',name:'daily',namespace:'team',annotations:{'w7panel.com/group-name':'team.suite'}},
    spec:{schedule:'0 1 * * *',suspend:true,jobTemplate:{}},
  };
  const path = '/apis/batch/v1/namespaces/team/cronjobs/daily';
  const writes = [], errors = [];
  let reads = 0;
  const view = vueMethods(plannedPage, {
    get:async url=>{ reads++; assert.equal(url,path); return {data:structuredClone(live)}; },
    patch:async (url,body,options)=>{
      writes.push({url,body,headers:options.headers});
      if (body.spec.concurrencyPolicy === 'Replace') throw new Error('conflict');
      return {data:{spec:body.spec}};
    },
  }, {query:{group:'team.suite'}});
  Object.assign(view,{currentGroup,$message:{error:msg=>errors.push(msg),success() {}}});
  view.setTasks([], [structuredClone(live)]);
  const row = view.list[0];
  assert.deepEqual(view.concurrencyPolicies.map(v=>[v.value,v.label]), [
    ['Allow','允许并发'],['Forbid','禁止并发'],['Replace','替换执行'],
  ]);
  await view.changeConcurrencyPolicy(row,'Forbid');
  view.permission = ['app/cronjob/edit'];
  currentGroup.metadata.labels['w7panel.com/core-app'] = 'true';
  await view.changeConcurrencyPolicy(row,'Forbid');
  delete currentGroup.metadata.labels['w7panel.com/core-app'];
  await view.changeConcurrencyPolicy({...row,type:'jobs'},'Forbid');
  await view.changeConcurrencyPolicy({...row,readOnly:true},'Forbid');
  await view.changeConcurrencyPolicy(row,'Allow');
  await view.changeConcurrencyPolicy(row,'invalid');
  assert.equal(reads,0);
  const saving = view.changeConcurrencyPolicy(row,'Forbid');
  assert.equal(view.canChangePolicy(row),false);
  await view.changeConcurrencyPolicy(row,'Replace');
  await saving;
  assert.deepEqual(writes,[{url:path,headers:{'Content-Type':'application/merge-patch+json'},
    body:{metadata:{uid:'original',resourceVersion:'42'},spec:{concurrencyPolicy:'Forbid'}}}]);
  assert.equal(row.dataItem.spec.concurrencyPolicy,'Forbid');
  await view.changeConcurrencyPolicy(row,'Replace');
  assert.deepEqual(errors,['conflict']);
  assert.equal(row.dataItem.spec.concurrencyPolicy,'Forbid');
  assert.equal(view.canChangePolicy(row),true);
  live.metadata.uid = 'recreated';
  await view.changeConcurrencyPolicy(row,'Allow');
  assert.equal(writes.length,2);
  assert.match(errors[1],/任务已变化/);
});

function applicationGroup(name) {
  const group = groupsApi.newBatchGroup('team',name);
  group.metadata.labels['w7panel.com/resource-type'] = 'apps';
  group.status = {};
  return group;
}

test('task home lists live batch groups including empty ones and only creates groups', async () => {
  const empty = groupsApi.newBatchGroup('team', 'empty');
  const unlabeled = applicationGroup('legacy');
  delete unlabeled.metadata.labels['w7panel.com/resource-type'];
  const deleting = groupsApi.newBatchGroup('team','deleting');
  deleting.metadata.deletionTimestamp = '2026-12-21T00:00:00Z';
  const items = [empty, applicationGroup('suite'), unlabeled, deleting, groupsApi.newBatchGroup('elsewhere','other'),
    groupsApi.newBatchGroup('team','backup'), groupsApi.newBatchGroup('team','image-build')];
  const calls = [];
  const g = 'w7panel.com/group-name';
  const appJob = {metadata:{name:'run',namespace:'team',annotations:{[g]:'team.suite'}}};
  const cron = {metadata:{name:'daily',namespace:'team'},spec:{jobTemplate:{metadata:{annotations:{[g]:'team.backup'}}}}};
  const view = vueMethods(plannedPage, {
    get: async (url,{params}) => {
      calls.push(url);
      if (url===groupsApi.getAppGroupApi()) {
        assert.equal(params.labelSelector,'w7panel.com/namespace=team,w7panel.com/resource-type=batch');
        return {data:{items}};
      }
      assert.equal(params.limit,200);
      return {data:{items:url.endsWith('/team/cronjobs') ? [cron] : [appJob]}};
    },
  }, {path:'/app/cronjob',query:{}});
  view.permission = ['*'];
  await view.getData();
  assert.equal(view.error, '');
  assert.deepEqual(calls, [groupsApi.getAppGroupApi(),'/apis/batch/v1/namespaces/team/jobs',
    '/apis/batch/v1/namespaces/team/cronjobs']);
  assert.deepEqual(view.visibleGroups.map(g=>[g.name,g.jobCount,g.cronJobCount]),
    [['team.empty',0,0],['team.backup',0,1],['team.image-build',0,0]]);
  assert.equal(view.taskCounts.has('team.suite'), false);
  const source = fs.readFileSync('src/'+plannedPage+'.vue','utf8');
  assert.doesNotMatch(source,/显示无任务分组|分组类型|groupOptions/);
  const home = page.slice(0, page.indexOf('<a-drawer'));
  assert.match(source, /<breadcrumb\b[^>]*\/>\s*<div v-if="!selectedName && permission.includes\('app\/jobgroups\/add'\)"[^>]*>\s*<a-button\b[^>]*>[\s\S]*?新增分组/);
  assert.doesNotMatch(home, /新增任务|openCronjobDrawer|@(?:row|cell)-click/);
  const links = [...home.matchAll(/<a-link\b[^>]*@click="\$emit\('open', (?:record|group\.metadata)\.name\)"[^>]*>(.*?)<\/a-link>/g)];
  assert.deepEqual(links.map(match => match[1].trim()), ['{{ record.title }}', '查看任务']);
  view.permission=['app/cronjob/add','app/jobgroups/add'];
  view.openCronjobDrawer();
  assert.equal(view.form.show,false);
  const navigated = [];
  view.$router = {push: target=>navigated.push(target)};
  view.onGroupSaved('team.empty');
  assert.deepEqual(navigated, [{path:'/app/cronjob',query:{group:'team.empty'}}]);
  items.push(applicationGroup('default-jobs'));
  await view.getData();
  assert.ok(!view.visibleGroups.some(g=>g.name==='team.default-jobs'));
});

test('task list and detail keep the actual group name without a namespace prefix', async () => {
  const group = groupsApi.newBatchGroup('team', 'reports');
  group.metadata.name = 'reports.nightly.v2';
  const route = {query:{}};
  const view = vueMethods(plannedPage, {get:async path=>{
    if (path === groupsApi.getAppGroupApi()) return {data:{items:[group]}};
    if (path === groupsApi.getAppGroupApi(group.metadata.name)) return {data:group};
    assert.ok(path.startsWith('/apis/batch/v1/namespaces/team/'));
    return {data:{items:[]}};
  }},route);
  await view.getData();
  assert.equal(view.visibleGroups[0].name, group.metadata.name);
  route.query.group = view.visibleGroups[0].name;
  await view.getData();
  assert.equal(view.currentGroup, group);
  assert.equal(view.inBatchGroup, true);
});

test('tasks can only be added inside the current editable batch group', async () => {
  const route = {path:'/app/cronjob',query:{group:'team.empty'}};
  const view = vueMethods(plannedPage,{},route);
  const batch = groupsApi.newBatchGroup('team','empty');
  view.permission = ['app/cronjob/add'];
  for (const group of [null, applicationGroup('empty'), groupsApi.newBatchGroup('team','other')]) {
    view.currentGroup = group;
    view.openCronjobDrawer();
    assert.equal(view.form.show,false);
  }
  route.query.group = 'team.image-build';
  view.currentGroup = groupsApi.newBatchGroup('team','image-build');
  view.openCronjobDrawer();
  assert.equal(view.form.show,false);
  route.query.group = 'team.empty';
  view.currentGroup = batch;
  view.permission = ['app/jobgroups/add'];
  view.openCronjobDrawer();
  assert.equal(view.form.show,false);
  view.permission = ['app/cronjob/add'];
  let refreshed = 0;
  view.getData = ()=>{refreshed++;};
  for (const [tab,type] of [['1','cronjob'],['2','job']]) {
    view.activekey = tab;
    view.openCronjobDrawer();
    assert.equal(view.form.show,true);
    assert.equal(view.form.type,type);
    view.closeForm(true, tab);
    assert.equal(view.form.show,false);
    assert.equal(view.selectedName,'team.empty');
    assert.equal(view.activekey,tab);
  }
  assert.equal(refreshed,2);
  assert.match(fs.readFileSync('src/'+plannedPage+'.vue','utf8'),/:group="currentGroup"/);
  assert.doesNotMatch(fs.readFileSync('src/'+plannedPage+'-drawer.vue','utf8'),/所属分组|groupOptions|update:group/);
});

test('a space without batch groups skips job scans and does not expose the application as a target', async () => {
  const calls = [];
  const view = vueMethods(plannedPage, {get:async path=>{
    calls.push(path);
    return {data:{items:[applicationGroup('shop')]}};
  }}, {query:{}});
  await view.getData();
  assert.equal(view.error, '');
  assert.deepEqual(calls,[groupsApi.getAppGroupApi()]);
  assert.deepEqual(view.visibleGroups,[]);
  assert.equal(view.canAddTask,false);
});

test('home counts every page, ignores execution history and drops deleted tasks on refresh', async () => {
  const group = groupsApi.newBatchGroup('team','shop');
  const g = 'w7panel.com/group-name';
  const job = (name,meta={})=>({metadata:{name,namespace:'team',labels:{[g]:'team.shop'},...meta}});
  const jobs = [
    job('child',{ownerReferences:[{kind:'CronJob'}]}),
    job('manual',{annotations:{'w7panel.com/job-source':'cronjob'}}),
    job('history',{labels:{[g]:'team.shop','w7panel.com/cronjob-uid':'old'}}),
    job('deleting',{deletionTimestamp:'2026-12-01T00:00:00Z'}),
    job('other',{annotations:{[g]:'team.other'}}),
    job('external',{namespace:'foreign'}),
  ];
  const hook = job('hook',{annotations:{'helm.sh/hook':'pre-install','w7panel.com/skip-appgroup-scheduling':'true'}});
  let pageTwo = [hook, job('completed',{labels:{},annotations:{'meta.helm.sh/release-name':'shop'}})];
  const view = vueMethods(plannedPage,{get:async (path,options)=>{
    if (path===groupsApi.getAppGroupApi()) return {data:{items:[group]}};
    if (path.endsWith('/team/cronjobs')) return {data:{items:[]}};
    assert.ok(path.endsWith('/team/jobs'));
    if (options.params.continue==='next') return {data:{items:pageTwo}};
    return {data:{metadata:{continue:'next'},items:jobs}};
  }},{query:{}});
  await view.getData();
  assert.equal(view.error,'');
  assert.equal(view.visibleGroups[0].jobCount,2);
  assert.deepEqual(view.allJobs,[]);
  pageTwo = [];
  await view.getData(true);
  assert.deepEqual(view.visibleGroups.map(g=>[g.name,g.jobCount,g.cronJobCount]),[['team.shop',0,0]]);
});

test('default namespace reads jobs once and excludes installers for a different namespace', async () => {
  const group = groupsApi.newBatchGroup('default','build');
  const labels = {'w7panel.com/group-name':'build','w7panel.com/helm-install':'true'};
  const jobs = [{metadata:{name:'local',namespace:'default',labels}},
    {metadata:{name:'other',namespace:'default',labels:{...labels,'w7panel.com/appgroup-namespace':'team'}}}];
  let reads = 0;
  const view = vueMethods(plannedPage,{get:async path=>{
    if (path===groupsApi.getAppGroupApi()) return {data:{items:[group]}};
    if (path.endsWith('/default/jobs')) {
      reads++;
      return {data:{items:jobs}};
    }
    return {data:{items:[]}};
  }},{query:{}});
  view.namespaceActive='default';
  await view.getData();
  assert.equal(view.visibleGroups[0].jobCount,1);
  assert.equal(reads,1);
});

test('the migration group name is available for normal creation and does not exist implicitly',async ()=>{
  const view = vueMethods(plannedPage,{get:async()=>({data:{items:[]}}),post:assert.fail},{query:{}});
  await view.getData();
  assert.equal(view.canAddTask,false);
  const {model,errors} = pageModel();
  model.editGroup();
  model.form.title=model.form.name='default-jobs';
  await model.saveGroup();
  assert.deepEqual(errors,[]);
  assert.equal(saved.metadata.name,'default-jobs');
  assert.equal(saved.metadata.labels['w7panel.com/default-jobs'],undefined);
});

test('batch detail reads only local jobs, protects lifecycle hooks and groups CronJob history', async () => {
  global.window = {formatDate:()=>''};
  const g = 'w7panel.com/group-name';
  const group = groupsApi.newBatchGroup('team','suite');
  const job = name=>({metadata:{uid:name,name,namespace:'team',labels:{[g]:'team.suite'},annotations:{'w7panel.com/job-source-name':'main'}}});
  const hook = job('hook');
  hook.metadata.annotations['helm.sh/hook']='post-install';
  const custom = job('custom');
  custom.metadata.annotations['addon.w7panel.com/custom-hook']='true';
  custom.metadata.annotations['w7panel.com/title']='更新索引';
  const wrong = job('wrong');
  wrong.metadata.annotations[g]='other';
  const cron = job('daily');
  cron.spec={schedule:'5 * * * *',jobTemplate:{metadata:{labels:{searchJob:'x'}}}};
  const child = job('auto');
  child.metadata.ownerReferences=[{kind:'CronJob',uid:'daily',name:'daily'}];
  const manual = job('manual');
  Object.assign(manual.metadata.labels,{'w7panel.com/job-source':'cronjob',searchJob:'x','w7panel.com/cronjob-uid':'daily'});
  const orphan = structuredClone(child);
  orphan.metadata.uid='old';
  orphan.metadata.ownerReferences[0].uid='deleted';
  const jobs = [hook,custom,child,manual,wrong,orphan];
  const requests = [];
  const view = vueMethods(plannedPage, {
    get: async (path,options)=>{
      requests.push(path);
      if (path===groupsApi.getAppGroupApi('team.suite')) return {data:group};
      if (path.endsWith('/team/cronjobs')) return {data:{items:[cron]}};
      assert.ok(path.endsWith('/team/jobs'));
      return { data:{ items:options.params?.labelSelector ? [manual] : jobs } };
    },
    delete:assert.fail,post:assert.fail,put:assert.fail,
  },{query:{group:'team.suite'}});
  await view.getData();
  assert.equal(view.error,'');
  assert.deepEqual(view.joblist.map(row=>row.sourceTitle), ['应用生命周期脚本','应用脚本']);
  assert.equal(view.joblist[1].title,'更新索引');
  assert.equal(view.joblist[1].readOnly,false);
  assert.equal(view.list.length,1);
  const row = view.joblist[0];
  assert.equal(row.readOnly,true);
  await view.toDelete(row);
  await view.copyJob(row);
  await view.toYaml(row);
  view.toEdit(row);
  assert.equal(view.form.show,false);
  assert.equal(requests.length,3);
  await view.showHis(row);
  assert.equal(view.jobLogModal.namespace,'team');
  assert.equal(view.jobLogModal.jobName,'hook');
  assert.equal(view.jobLogModal.installation,true);
  await view.showHis(view.list[0]);
  assert.deepEqual(view.jobLogModal.jobList.map(row=>row.name), ['auto','manual']);
  view.permission=['app/cronjob/add'];
  view.openCronjobDrawer();
  assert.equal(view.form.show,true);
  assert.equal(view.selectedName,'team.suite');
});

test('form uses the detail group for both task kinds, with no fallback when the group is missing', async () => {
  const requests = [];
  const view = vueMethods('views/app/cronjob/cronjob-drawer',{
    get: assert.fail,
    post: async (path,data)=>{
      requests.push({path,data});
      return {data};
    },
  });
  view.$refs={editor:{validate:()=>true,formToData:()=>({containers:[{image:'busybox'}]})}};
  view.form.title='日报';
  const errors=[];
  view.$message={success(){},error:msg=>errors.push(msg)};
  let closed;
  view.$emit=(...args)=>{closed=args;};
  for (const group of [null, groupsApi.newBatchGroup('team', 'image-build')]) {
    view.group=group;
    await view.submit();
  }
  assert.equal(requests.length,0);
  assert.equal(errors.length,2);
  view.group=groupsApi.newBatchGroup('team', 'daily');
  for (const [tab,resource] of [['1','cronjobs'],['2','jobs']]) {
    view.visible=true;
    view.form.kind=resource;
    await view.submit();
    const {path,data}=requests.at(-1);
    assert.equal(path,'/apis/batch/v1/namespaces/team/'+resource);
    assert.equal(data.metadata.annotations['w7panel.com/group-name'],'team.daily');
    if (tab==='1') assert.equal(data.spec.jobTemplate.metadata.annotations['w7panel.com/group-name'],'team.daily');
    assert.deepEqual(closed,['close',true,tab]);
  }
  assert.equal(requests.length,2);
});

test('task settings reject a non-batch group before saving', async () => {
  const app = applicationGroup('suite');
  const {model,errors}=pageModel(app);
  model.namespaceActive='team';
  model.$emit=assert.fail;
  requestPath = '';
  model.editGroup(app);
  await model.saveGroup();
  assert.match(errors[0],/分组已变化/);
  assert.equal(requestPath,'');
});

test('a delayed group response cannot populate the next group or its task list', async () => {
  global.window = {formatDate:()=>''};
  let resolveFirst;
  const first = new Promise(resolve=>{resolveFirst=resolve;});
  const route = {query:{group:'team.first'}};
  const view = vueMethods(plannedPage, {get:async url=>{
    if (url.endsWith('team.first')) return first;
    if (url.endsWith('team.next')) return {data:groupsApi.newBatchGroup('team','next')};
    return {data:{items:[]}};
  }},route);
  const pending = view.getData();
  route.query.group='team.next';
  await view.getData();
  resolveFirst({data:applicationGroup('first')});
  await pending;
  assert.equal(view.currentGroup.metadata.name,'team.next');
  assert.equal(view.error,'');
  assert.deepEqual(view.joblist,[]);
});

test('installer markers stay read only and Helm-only edits retain their original binding', () => {
  assert.ok(groupsApi.isInstallationJob({metadata:{annotations:{'w7panel.com/helm-install':'true'}}}));
  assert.ok(groupsApi.isInstallationJob({metadata:{labels:{'w7panel.com/shell-type':'upgrade'}}}));
  const form = vueMethods('views/app/cronjob/cronjob-drawer', {});
  form.id='task';
  form.group=groupsApi.newBatchGroup('team', 'suite');
  form.form.kind='jobs';
  form.data={
    metadata:{name:'task',annotations:{'meta.helm.sh/release-name':'suite'},labels:{'w7panel.com/job-source':'appgroup'}},
    spec:{template:{spec:{containers:[{image:'worker'}]}}},
  };
  form.$refs={editor:{formToData:()=>({containers:form.data.spec.template.spec.containers})}};
  const job=form.formTodata();
  assert.equal(job.metadata.annotations['w7panel.com/group-name'],undefined);
  assert.equal(job.metadata.annotations['w7panel.com/job-source'],'appgroup');
  assert.equal(job.metadata.annotations['w7.cc/job-source'], undefined);
  assert.equal(groupsApi.taskGroupName(job,'team','Job'),'team.suite');
});

test('migrated and build groups stay visible at zero, only ordinary batch groups are deletable', async () => {
  const standard = groupsApi.newBatchGroup('team','default-jobs','默认任务');
  standard.metadata.labels['w7panel.com/default-jobs']='true';
  const build = groupsApi.newBatchGroup('team','image-build');
  const jobs = [];
  const view = vueMethods(plannedPage,{get:async path=>({data:{items:path===groupsApi.getAppGroupApi()
    ? [standard,build] : path.endsWith('/team/jobs') ? jobs : []}})},{query:{}});
  await view.getData();
  assert.deepEqual(view.visibleGroups.map(row=>row.name),['team.default-jobs','team.image-build']);
  jobs.push({metadata:{name:'compile',namespace:'team',annotations:{'w7panel.com/group-name':'team.image-build'}}});
  await view.getData();
  assert.deepEqual(view.visibleGroups.map(row=>[row.name,row.jobCount]),[['team.default-jobs',0],['team.image-build',1]]);
  const {model} = pageModel(standard);
  assert.equal(model.canDeleteGroup(standard),true);
  assert.equal(model.canDeleteGroup(build),false);
  assert.equal(model.canDeleteGroup(applicationGroup('app')),false);
  const batch = groupsApi.newBatchGroup('team','batch');
  assert.equal(model.canDeleteGroup(batch),true);
  batch.metadata.annotations = {'w7panel.com/uninstall-crds':'plan'};
  assert.equal(model.canDeleteGroup(batch),false);
  batch.metadata.annotations = {'w7.cc/uninstall-crds':'ignored'};
  assert.equal(model.canDeleteGroup(batch),true);
  batch.spec.install = {type:'helm'};
  assert.equal(model.canDeleteGroup(batch),false);
  model.permission=['app/cronjob/delete'];
  assert.equal(model.canDeleteGroup(groupsApi.newBatchGroup('team','jobs')),false);
});

test('neither ordinary, legacy nor admin permissions can open an application by task URL', async () => {
  const app = applicationGroup('suite');
  const batch = groupsApi.newBatchGroup('team','batch');
  for (const permission of [['app/cronjob'],['app/jobgroups'],['*']]) {
    const route = {query:{}};
    const calls = [];
    const view=vueMethods(plannedPage,{get:async path=>{
      calls.push(path);
      return {data:path.endsWith('team.suite') ? app : {items:path===groupsApi.getAppGroupApi() ? [app,batch] : []}};
    }},route);
    view.permission=permission;
    await view.getData();
    assert.deepEqual(view.groups,[batch]);
    route.query.group='team.suite';
    await view.getData();
    assert.equal(view.currentGroup,null);
    assert.match(view.error,/不存在/);
    assert.equal(calls.length,4);
    assert.ok(!calls.some(url=>url.endsWith('/default/jobs')));
  }
});

test('unchecked edits retain the latest quantity without enabling coverage', async () => {
  const existing = group({resourceLimits:{coveredResources:['pods','cpu'],resources:{pods:'2',cpu:'1'}}});
  const model = quotaModel(existing);
  const q = model.editQuota.form.quotas;
  Object.assign(q.pods, {value:'5',checked:false});
  Object.assign(q.cpu, {value:'0.5',checked:false});
  Object.assign(q.memory, {value:'0.25',checked:false});
  Object.assign(q['egress-bandwidth'], {value:'10',checked:false});
  await model.saveQuota();

  assert.deepEqual(saved.spec.scheduling.resourceLimits, {coveredResources:[], resources:{
    pods:'5',cpu:'0.5',memory:'0.25Gi','egress-bandwidth':'10M','ingress-bandwidth':'10M',
  }});
  model.openQuota(saved);
  assert.equal(model.editQuota.form.quotas.pods.checked,false);
  assert.equal(model.editQuota.form.quotas.pods.value,'5');
  assert.equal(model.editQuota.form.splitBandwidth,false);
});

test('fractional or zero concurrency is rejected and canonical quantities display counts', async () => {
  const existing = group({resourceLimits:{coveredResources:['pods'],resources:{pods:'1k'}}});
  const model = quotaModel(existing);
  assert.equal(model.editQuota.form.quotas.pods.value,'1000');
  for (const value of ['1.5','0','-2','1m','']) {
    model.editQuota.form.quotas.pods.value=value;
    requestPath='';
    await model.saveQuota();
    assert.equal(requestPath,'');
    assert.match(model.editQuota.error,/正整数/);
  }
  model.editQuota.form.quotas.pods.value='3';
  await model.saveQuota();
  assert.equal(saved.spec.scheduling.resourceLimits.resources.pods,'3');
});

test('group list offers read-only YAML, group edit and quota edit separately', () => {
  assert.doesNotMatch(page, /编辑调度\s*YAML/);
  assert.match(page, /@click="openYaml\(group\)">YAML/);
  assert.match(page, /@click="editGroup\(group\)">编辑/);
  assert.match(page, /@click="openQuota\(group\)">修改/);

  const existing = group({ nodeLabels: { zone: 'a' } });
  const { model } = pageModel(existing);
  model.openYaml(existing);
  assert.equal(model.yamlData.show, true);
  assert.deepEqual(model.yamlData.data, existing);
  const drawer = page.match(/<yaml-drawer\b[^>]*>/)[0];
  assert.match(drawer, /:disabled="true"/);
  assert.match(drawer, /:nofooter="true"/);
  assert.doesNotMatch(drawer, /@submit/);
});

test('node label picker keeps missing labels, supports switching values and leaves affinity mode intact', async () => {
  const selector=vueMethods('components/node/node-select',{get:async path=>{
    assert.equal(path,'/api/v1/nodes');
    return {data:{items:['a','b','a'].map((pool,index)=>({
      metadata:{labels:{pool}},status:{addresses:[{type:'InternalIP',address:'10.0.0.'+index}]},
    }))}};
  }});
  selector.labels={pool:'b',zone:'absent'};
  selector.$emit=(event,labels)=>{assert.equal(event,'select');selector.labels=labels;selector.selectLabels();};
  await selector.getNodes();
  assert.deepEqual(selector.nodes[0].ips,['10.0.0.0','10.0.0.2']);
  assert.deepEqual(selector.nodes[2].ips,[]);
  selector.selectRows([...selector.node_selector,selector.nodes[0].id]);
  assert.deepEqual(selector.labels,{pool:'a',zone:'absent'});
  selector.selectRows([selector.nodes[0].id]);
  assert.deepEqual(selector.labels,{pool:'a'});
  const existing=group({nodeLabels:{zone:'old'}});
  const {model}=pageModel(existing);
  model.editGroup(existing);
  model.form.nodeLabels=selector.labels;
  await model.saveGroup();
  assert.deepEqual(saved.spec.scheduling.nodeLabels,{pool:'a'});
  selector.labels=undefined;
  selector.ns={podAffinity:{custom:'keep'}};
  selector.$emit=(_,v)=>{selector.ns=v};
  selector.selectRows([0,1]);
  assert.deepEqual(selector.ns.podAffinity,{custom:'keep'});
  assert.deepEqual(selector.ns.nodeAffinity.requiredDuringSchedulingIgnoredDuringExecution.nodeSelectorTerms[0].matchExpressions,
    [{key:'pool',operator:'In',values:['a','b']}]);
});

test('task limits are checked per dimension on the submitted Pod spec, including init containers', async () => {
  const editor = vueMethods('components/app-form-container', {});
  editor.layout = 'cronjob';
  editor.handleAdd();
  editor.handleAdd();
  editor.fl[1].isInitContainers = true;
  for (const runtype of ['1', '2']) {
    const errors = [], sent = [];
    const view = vueMethods('views/app/cronjob/cronjob-drawer', {post: async (_, data) => { sent.push(data); }});
    view.group = group({queueingStrategy:'Disabled', resourceLimits:{coveredResources:['memory','cpu','ingress-bandwidth']}});
    view.form.kind = runtype === '1' ? 'cronjobs' : 'jobs';
    view.$refs = {editor: {validate:()=>true,formToData:()=>editor.formToData()}};
    view.$message = {error: msg => errors.push(msg)};
    assert.equal(view.resourceRequired('ingress-bandwidth'), true);
    view.bandwidth[1].value = '1';
    const task = view.formTodata();
    const spec = (task.spec.jobTemplate?.spec || task.spec).template.spec;
    for (const c of [...spec.containers, ...spec.initContainers]) assert.deepEqual(c.resources.limits, {});
    await view.submit();
    assert.match(errors.pop(), /CPU/);
    assert.equal(sent.length, 0);
    spec.resources = {limits:{cpu:'500m'}};
    spec.containers[0].resources.limits.memory = '128Mi';
    spec.initContainers[0].resources.limits.memory = '0';
    assert.equal(view.validateComputeLimits(task), false);
    assert.match(errors.pop(), /内存/);
    spec.initContainers[0].resources.limits.memory = '256Mi';
    assert.equal(view.validateComputeLimits(task), true);
    spec.resources.limits.memory = '0';
    assert.equal(view.validateComputeLimits(task), false);
    assert.match(errors.pop(), /Pod.*内存/);
    spec.resources.limits.memory = '1Gi';
    assert.equal(view.validateComputeLimits(task), true);
    view.data = {spec: {suspend:true}};
    assert.equal(view.validateComputeLimits(view.formTodata()), runtype === '1');
  }
});

test('CronJob edits allow filling missing covered bandwidth without changing the other direction', async () => {
  const original = {metadata:{name:'old'},spec:{jobTemplate:{spec:{template:{
    metadata:{annotations:{'kubernetes.io/ingress-bandwidth':'1234567'}},spec:{containers:[{name:'worker'}]}
  }}}}};
  const view = vueMethods('views/app/cronjob/cronjob-drawer', {get: async () => ({data:original})});
  Object.assign(view, {id:'old',type:'cronjob',visible:true,
    group:group({resourceLimits:{coveredResources:['egress-bandwidth','ingress-bandwidth']}}),
    $refs:{editor:{formToData:()=>original.spec.jobTemplate.spec.template.spec}},
    $message:{error:msg=>assert.match(msg,/上行带宽/)}});
  view.getData();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(view.bandwidth.map(row=>row.key), ['egress-bandwidth']);
  assert.equal(view.validateBandwidth(), false);
  view.bandwidth[0].value='3';
  assert.equal(view.validateBandwidth(), true);
  assert.deepEqual(view.formTodata().spec.jobTemplate.spec.template.metadata.annotations,
    {'kubernetes.io/ingress-bandwidth':'1234567','kubernetes.io/egress-bandwidth':'3M'});
});

test('both task types require only covered bandwidth and write the Pod template in Mbps', async () => {
  for (const runtype of ['1','2']) {
    const requests=[],errors=[];
    const view=vueMethods('views/app/cronjob/cronjob-drawer',{post:async (path,data)=>{requests.push(data); return {data}}});
    view.$refs={editor:{validate:()=>true,formToData:()=>({containers:[{image:'worker'}]})}};
    view.$message={error:msg=>errors.push(msg),success(){}};
    view.$emit=()=>{};
    view.group=groupsApi.newBatchGroup('team', 'batch');
    view.form.kind=runtype === '1' ? 'cronjobs' : 'jobs';
    view.group.spec.scheduling={resourceLimits:{coveredResources:['ingress-bandwidth'],resources:{'ingress-bandwidth':'1G'}}};
    assert.equal(view.bandwidthLimit('ingress-bandwidth'),1000);
    for (const input of ['', '0','-1','oops']) {
      view.bandwidth[1].value=input;
      await view.submit();
      assert.match(errors.pop(),/下行带宽/);
    }
    assert.equal(requests.length,0);
    view.bandwidth[1].value='2.5';
    await view.submit();
    const pod = task=>(task.spec.jobTemplate?.spec || task.spec).template;
    assert.deepEqual(pod(requests[0]).metadata.annotations,{'kubernetes.io/ingress-bandwidth':'2.5M'});
    view.group.spec.scheduling.resourceLimits.coveredResources.push('egress-bandwidth');
    await view.submit();
    assert.equal(requests.length,1);
    assert.match(errors.pop(),/上行带宽/);
    view.bandwidth[0].value='4';
    await view.submit();
    assert.deepEqual(pod(requests[1]).metadata.annotations,{'kubernetes.io/ingress-bandwidth':'2.5M','kubernetes.io/egress-bandwidth':'4M'});
    view.bandwidth.forEach(row=>row.value='');
    view.group.spec.scheduling.queueingStrategy='Disabled';
    assert.equal(view.validateBandwidth(),false);
    assert.match(errors.pop(),/上行带宽/);
    view.group.spec.scheduling.queueingStrategy='BestEffortFIFO';
    view.data={spec:{suspend:true}};
    assert.equal(view.validateBandwidth(),runtype==='1');
  }
});

test('periodic edits preserve hidden bandwidth, single edits can change bandwidth on the new Job', async () => {
  for (const type of ['job','cronjob']) {
    const annotations={'kubernetes.io/egress-bandwidth':'2G','kubernetes.io/ingress-bandwidth':'1234567',custom:'old'};
    const jobSpec={template:{metadata:{annotations},spec:{containers:[{image:'worker'}]}}};
    const original={metadata:{name:'old',uid:'ref'},spec:type==='job'?jobSpec:{jobTemplate:{spec:jobSpec}}};
    const requests=[];
    const capture=method=>async(path,data)=>{requests.push({method,path,data});return {data}};
    const view=vueMethods('views/app/cronjob/cronjob-drawer',{get:async()=>({data:original}),post:capture('POST'),put:capture('PUT')});
    Object.assign(view,{id:'old',uid:'ref',visible:true,type,group:groupsApi.newBatchGroup('team', 'batch'),createName:()=> 'new',
      $refs:{editor:{validate:()=>true,formToData:()=>jobSpec.template.spec}},
      $message:{error:assert.fail,success(){}},$emit(){}});
    view.getData();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(view.bandwidth.map(row=>row.value),type==='job'?['2000','1.234567']:[]);
    const pod = task=>(task.spec.jobTemplate?.spec || task.spec).template;
    assert.deepEqual(pod(view.formTodata()).metadata.annotations,annotations);
    if (type==='job') view.bandwidth[1].value='';
    await view.submit();
    assert.equal(requests.length,1);
    const {method,path,data}=requests[0];
    assert.equal(method,type==='job'?'POST':'PUT');
    assert.equal(data.metadata.name,type==='job'?'new':'old');
    assert.ok(path.endsWith(type==='job'?'/jobs':'/cronjobs/old'));
    assert.deepEqual(pod(data).metadata.annotations,type==='job'?{'kubernetes.io/egress-bandwidth':'2G',custom:'old'}:annotations);
  }
});

test('editing a CronJob without bandwidth skips hidden requirements and resets the drawer for creation', async () => {
  const original={metadata:{name:'old'},spec:{jobTemplate:{spec:{template:{spec:{containers:[{image:'worker'}]}}}}}};
  const view=vueMethods('views/app/cronjob/cronjob-drawer',{get:async()=>({data:original})});
  Object.assign(view,{id:'old',type:'cronjob',visible:true,
    scheduling:{resourceLimits:{coveredResources:['egress-bandwidth','ingress-bandwidth']}},
    $refs:{editor:{formToData:()=>original.spec.jobTemplate.spec.template.spec}},
    $message:{error:assert.fail}});
  view.bandwidth[0].value='4';
  view.getData();
  assert.deepEqual(view.bandwidth,[]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(view.bandwidth,[]);
  assert.equal(view.validateBandwidth(),true);
  assert.deepEqual(view.formTodata().spec.jobTemplate.spec.template.metadata.annotations,{});

  view.id='';
  view.getData();
  assert.deepEqual(view.bandwidth.map(row=>row.value),['','']);
});

test('only migrated job sources and custom hooks affect task classification', () => {
  const meta = { name: 'manual', namespace: 'team', labels: { 'w7.cc/job-source': 'cronjob' } };
  assert.equal(groupsApi.jobSourceField(meta), undefined);
  meta.labels['w7panel.com/job-source'] = 'cronjob';
  assert.equal(groupsApi.jobSourceField(meta), 'cronjob');
  assert.equal(groupsApi.taskSource({metadata:{annotations:{'addon.w7panel.com/custom-hook':'true'}}}, 'Job'), '应用脚本');
});

test('image build exposes only quota edits, protects concurrency and checks permissions again on save', async () => {
  const group = groupsApi.newBatchGroup('default', 'image-build');
  group.spec.scheduling = { queueingStrategy: 'StrictFIFO', resourceLimits: { coveredResources: ['pods'], resources: { pods: '3' } } };
  const model = quotaModel(group);
  assert.equal(model.canEdit(group), false);
  assert.equal(model.canEditQuota(group), true);
  model.editQuota.form.quotas.pods.checked = false;
  assert.equal(await model.saveQuota(), false);
  assert.match(model.editQuota.error, /并发数/);
  model.editQuota.form.quotas.pods.checked = true;
  model.editQuota.form.quotas.pods.value = '4';
  model.permission = [];
  assert.equal(await model.saveQuota(), false);
  assert.match(model.editQuota.error, /权限/);
});

test('merged task bandwidth mirrors both directions and split changes stay independent', () => {
  const view = vueMethods(plannedPage + '-drawer', {});
  view.setBandwidth('15', 0);
  assert.deepEqual(view.bandwidth.map(row => row.value), ['15', '15']);
  view.splitBandwidth = true;
  view.setBandwidth('30', 1);
  assert.deepEqual(view.bandwidth.map(row => row.value), ['15', '30']);
  view.splitBandwidth = false;
  view.mergeBandwidth(false);
  assert.deepEqual(view.bandwidth.map(row => row.value), ['15', '15']);
});

test('Job and CronJob submissions preserve scheduling, original units and unrelated resource fields', async () => {
  for (const type of ['job', 'cronjob']) {
    const retained = { key: 'team', value: 'backup', operator: 'Equal' };
    const affinity = { podAntiAffinity: { preferredDuringSchedulingIgnoredDuringExecution: [] } };
    const spec = {
      containers: [{ name: 'worker', image: 'busybox' }], affinity,
      resources: { requests: { cpu: '100m' }, limits: { cpu: '1', memory: '128Mi', custom: '7' } },
      tolerations: [retained], nodeSelector: { os: 'linux' },
    };
    const job = { template: { spec } };
    const resource = { metadata: { name: 'nightly' }, spec: type === 'job' ? job : { jobTemplate: { spec: job } } };
    const view = vueMethods('views/app/cronjob/cronjob-drawer', { get: async () => ({ data: resource }) });
    Object.assign(view, { type, id: 'nightly', visible: true, $refs: { editor: { formToData: () => ({ containers: spec.containers }) } } });
    await view.getData();
    assert.equal(view.form.name, 'nightly');
    const pod = () => {
      const { spec } = view.formTodata();
      return (spec.jobTemplate?.spec || spec).template.spec;
    };
    assert.deepEqual(pod().resources, spec.resources);
    view.settings.resources.cpuRequest = '250';
    view.settings.resources.memory = '';
    view.settings.tolerateCordon = true;
    const nodeAffinity = { requiredDuringSchedulingIgnoredDuringExecution: { nodeSelectorTerms: [
      { matchExpressions: [{ key: 'pool', operator: 'In', values: ['batch'] }] },
    ] } };
    view.settings.affinity = { ...affinity, nodeAffinity };
    const edited = pod();
    assert.deepEqual(edited.resources, { requests: { cpu: '250m' }, limits: { cpu: '1', custom: '7' } });
    assert.deepEqual(edited.tolerations, [retained, { key: 'node.kubernetes.io/unschedulable', operator: 'Exists', effect: 'NoSchedule' }]);
    assert.deepEqual(edited.nodeSelector, spec.nodeSelector);
    assert.deepEqual(edited.affinity, { ...affinity, nodeAffinity });
    assert.deepEqual(spec.tolerations, [retained]);
    view.settings.affinity = {};
    assert.equal(pod().affinity, undefined);
    view.id = '';
    await view.getData();
    assert.equal(view.settings.resources.cpu, '');
    assert.equal(view.settings.tolerateCordon, false);
    assert.equal(view.settings.affinity, undefined);
  }
});

test('batch editor writes Pod limits alongside group and manually selected placement rules', async () => {
  const requests = [];
  const view = vueMethods('views/app/cronjob/cronjob-drawer', { post: async (path, data) => {
    requests.push({ path, data });
    return { data };
  } });
  const worker = { name: 'worker', image: 'busybox' };
  const editor = { validate: () => true, formToData: () => ({ containers: [worker] }) };
  Object.assign(view, {
    $refs: { editor }, group: group({ placementStrategy: 'binpack', resourceLimits: { coveredResources: ['cpu'] } }),
    $message: { error: assert.fail, success() {} }, $emit() {},
  });
  for (const type of ['cronjob', 'job']) {
    view.type = type;
    await view.getData();
    view.form.name = 'report';
    view.settings.resources.cpu = '2';
    view.settings.affinity = { nodeAffinity: { preferredDuringSchedulingIgnoredDuringExecution: [] } };
    await view.submit();
    const { path, data } = requests.pop();
    assert.equal(path, '/apis/batch/v1/namespaces/team/' + type + 's');
    assert.equal(data.metadata.name, 'report');
    const spec = (data.spec.jobTemplate?.spec || data.spec).template.spec;
    assert.deepEqual(spec.resources, { limits: { cpu: '2' } });
    assert.deepEqual(spec.affinity.nodeAffinity, view.settings.affinity.nodeAffinity);
    assert.equal(spec.affinity.podAffinity.requiredDuringSchedulingIgnoredDuringExecution.length, 1);
    assert.equal(view.settings.affinity.podAffinity, undefined);
  }
});

test('batch containers can replace an image pull secret without losing unlisted secrets or resource requests', () => {
  const editor = vueMethods('components/app-form-container', {});
  const container = { name: 'worker', image: 'registry.example/team/worker', resources: { requests: { cpu: '100m' } } };
  const imagePullSecrets = [{ name: 'old' }, { name: 'unlisted' }];
  editor.layout = 'cronjob';
  editor.mirror = [{ label: 'registry.example', namespace: 'team', value: 'old' }];
  editor.data = { spec: { template: { spec: { imagePullSecrets } } } };
  editor.cl = [structuredClone(container)];
  editor.dataToForm();
  assert.equal(editor.fl[0].imagePullSecrets, 'old');
  assert.deepEqual(editor.formToData().imagePullSecrets, imagePullSecrets);
  editor.fl[0].imagePullSecrets = 'new';
  const saved = editor.formToData();
  assert.deepEqual(saved.imagePullSecrets, [{ name: 'new' }, { name: 'unlisted' }]);
  assert.deepEqual(saved.containers[0].resources, container.resources);
  editor.fl[0].imagePullSecrets = '';
  assert.deepEqual(editor.formToData().imagePullSecrets, [{ name: 'unlisted' }]);
});
