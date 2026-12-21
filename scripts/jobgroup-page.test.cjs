const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const groupsApi = require('../src/utils/appgroup.ts');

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
  get: async () => ({ data: { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web', namespace: 'default', uid: 'uid-1', resourceVersion: '42', annotations: { 'w7panel.com/group-name': 'batch' } }, spec: { replicas: 1 } } }),
  delete: async (path, options) => { requestPath = path; deleteOptions = options; },
};
const component = new Function('k8sproxy', 'yamlDrawer', 'cronjobDrawer', 'jobLog', 'useNamespaceStore', 'getPermission', ...Object.keys(groupsApi), script)(api, {}, {}, {}, () => ({}), () => [], ...Object.values(groupsApi));

function pageModel(group) {
  const errors = [];
  const model = {
    ...component.data(), ...component.methods,
    namespaceActive: 'default', groups: group ? [group] : [],
    $message: { error: (message) => errors.push(message) },
    getGroups: async () => {},
  };
  return { model, errors };
}

function group(spec) {
  return { metadata: { name: 'batch' }, spec: { info: { name: "batch" }, scheduling: { nodeLabels: {}, tolerations: [], ...spec } } };
}

test('queue switch writes only queueingStrategy and preserves StrictFIFO on edit', async () => {
  const existing = group({ queueingStrategy: 'StrictFIFO', resourceLimits: { coveredResources: [], resources: {} } });
  const { model } = pageModel(existing);
  model.editGroup(existing);
  await model.saveGroup();
  assert.equal(saved.spec.scheduling.queueingStrategy, 'StrictFIFO');
  assert.equal('queueingEnabled' in saved.spec, false);
  model.form.queueing = false;
  await model.saveGroup();
  assert.equal(saved.spec.scheduling.queueingStrategy, 'Disabled');
  assert.equal('queueingEnabled' in saved.spec, false);

  const disabled = group({ queueingStrategy: 'Disabled', resourceLimits: { coveredResources: [], resources: {} } });
  const second = pageModel(disabled).model;
  second.editGroup(disabled);
  second.form.queueing = true;
  await second.saveGroup();
  assert.equal(saved.spec.scheduling.queueingStrategy, 'BestEffortFIFO');
});

test('quota-only edits retain custom durations and partially configured node tolerations', async () => {
  const timed = { key: 'node.kubernetes.io/unreachable', operator: 'Exists', effect: 'NoExecute', tolerationSeconds: 120 };
  const unschedulable = { key: 'node.kubernetes.io/unschedulable', operator: 'Exists', effect: 'NoSchedule' };
  const custom = { key: 'workload', operator: 'Equal', value: 'render', effect: 'NoSchedule' };
  for (const tolerations of [[timed, custom, unschedulable], [timed, custom]]) {
    const existing = group({ tolerations, resourceLimits: { coveredResources: ['pods'], resources: { pods: '2' } } });
    const { model } = pageModel(existing);
    model.editGroup(existing);
    model.form.quotas.pods.value = '3';
    await model.saveGroup();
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
  model.form.quotas.pods.checked = true;
  model.form.quotas.pods.value = '4';
  await model.saveGroup();
  assert.deepEqual(errors, []);
  assert.equal(requestPath, groupsApi.getAppGroupApi() + '/nightly.v2');
  assert.equal(saved.metadata.resourceVersion, '25');
  assert.equal(saved.spec.scheduling.resourceLimits.resources.pods, '4');
  model.groups = [];
  model.editGroup(existing);
  await model.saveGroup();
  assert.equal(errors.length, 1);
  model.editGroup();
  model.form.name = 'nightly.v2';
  await model.saveGroup();
  assert.equal(errors.length, 2);
});

test('unchecking a quota removes coverage and preserves its value', async () => {
  const existing = group({ queueingStrategy: 'BestEffortFIFO', resourceLimits: { coveredResources: ['pods', 'cpu'], resources: { pods: '2', cpu: '1' } } });
  const { model } = pageModel(existing);
  model.editGroup(existing);
  model.form.quotas.pods.checked = false;
  await model.saveGroup();
  assert.deepEqual(saved.spec.scheduling.resourceLimits.coveredResources, ['cpu']);
  assert.deepEqual(saved.spec.scheduling.resourceLimits.resources, { pods: '2', cpu: '1' });
});

test('editing a migrated group retains quantity units and one-way bandwidth', async () => {
  const resources = { 'ephemeral-storage': '512Mi', 'example.com/custom': '2', cpu: '250m', memory: '512M', 'egress-bandwidth': '2G' };
  const existing = group({ resourceLimits: { coveredResources: Object.keys(resources), resources } });
  const { model, errors } = pageModel(existing);
  model.editGroup(existing);
  assert.equal(model.form.quotas.memory.unit, 'M');
  assert.equal(model.form.quotas['ephemeral-storage'].unit, 'Mi');
  assert.equal(model.form.splitBandwidth, true);
  await model.saveGroup();
  assert.deepEqual(saved.spec.scheduling.resourceLimits, existing.spec.scheduling.resourceLimits);
  model.form.quotas.memory.value = '768';
  model.form.quotas['ephemeral-storage'].unit = 'Gi';
  model.form.quotas['ephemeral-storage'].value = '1';
  await model.saveGroup();
  assert.deepEqual(saved.spec.scheduling.resourceLimits.resources, { ...resources, memory: '768M', 'ephemeral-storage': '1Gi' });
  assert.deepEqual(errors, []);
});

test('raw byte quantities, uncommon suffixes and disabled limits survive edits', async () => {
  const resources = { cpu: '100u', memory: '536870912', 'ephemeral-storage': '1e9', 'ingress-bandwidth': '2000000', 'egress-bandwidth': '2000000' };
  const existing = group({ resourceLimits: { coveredResources: ['cpu', 'memory', 'ephemeral-storage', 'ingress-bandwidth'], resources } });
  const { model, errors } = pageModel(existing);
  model.editGroup(existing);
  assert.equal(model.form.quotas.memory.unit, 'B');
  assert.ok(model.form.quotas.cpu.units.includes('u'));
  await model.saveGroup();
  assert.deepEqual(errors, []);
  assert.deepEqual(saved.spec.scheduling.resourceLimits, existing.spec.scheduling.resourceLimits);
});

test('new quotas default to Gi and Mbps and reject empty quantities', async () => {
  const { model, errors } = pageModel();
  model.editGroup();
  model.form.name = 'new';
  for (const key of ['memory', 'ephemeral-storage', 'egress-bandwidth']) {
    model.form.quotas[key].checked = true;
    model.form.quotas[key].value = '2';
  }
  await model.saveGroup();
  assert.deepEqual(saved.spec.scheduling.resourceLimits.resources, {
    memory: '2Gi', 'ephemeral-storage': '2Gi', 'egress-bandwidth': '2M', 'ingress-bandwidth': '2M',
  });
  model.form.quotas.memory.value = '';
  await model.saveGroup();
  assert.match(errors[0], /大于 0/);
});

test('bandwidth split mirrors upstream when disabled', async () => {
  const existing = group({ resourceLimits: { coveredResources: ['egress-bandwidth', 'ingress-bandwidth'], resources: { 'egress-bandwidth': '5M', 'ingress-bandwidth': '3M' } } });
  const { model } = pageModel(existing);
  model.editGroup(existing);
  assert.equal(model.form.splitBandwidth, true);
  model.form.splitBandwidth = false;
  await model.saveGroup();
  assert.equal(saved.spec.scheduling.resourceLimits.resources['ingress-bandwidth'], '5M');
  assert.equal(page.includes('上行带宽'), true);
});

test('associated resources can be edited and deleted in the group page', async () => {
  const { model, errors } = pageModel();
  model.selectedName = 'batch';
  const record = { kind: 'Deployment', name: 'web', uid: 'uid-1' };
  await model.openResourceYaml(record, true);
  assert.equal(model.yamlData.editable, true);
  const changed = structuredClone(model.yamlData.data);
  changed.spec.replicas = 2;
  delete changed.metadata.resourceVersion;
  await model.saveResourceYaml(changed);
  assert.equal(requestPath, '/apis/apps/v1/namespaces/default/deployments/web');
  assert.equal(saved.metadata.resourceVersion, '42');
  assert.equal(saved.spec.replicas, 2);
  assert.equal(model.yamlData.show, false);

  await model.openResourceYaml(record, true);
  const moved = structuredClone(model.yamlData.data);
  moved.metadata.annotations['w7panel.com/group-name'] = 'other';
  requestPath = '';
  await model.saveResourceYaml(moved);
  assert.equal(requestPath, '');
  assert.match(errors[0], /不能修改/);

  await model.deleteResource(record);
  assert.equal(requestPath, '/apis/apps/v1/namespaces/default/deployments/web');
  assert.equal(deleteOptions.data.preconditions.uid, 'uid-1');
  requestPath = '';
  await model.deleteResource({ ...record, uid: 'stale' });
  assert.equal(requestPath, '');
  assert.match(errors[1], /资源已变化/);
  assert.match(page, /permission\.includes\('app\/jobgroups\/delete'\)/);
});

test('task list excludes CronJob execution Jobs but retains logical tasks', () => {
  global.window = { formatDate: () => '' };
  const { model } = pageModel();
  model.selectedName = 'batch';
  const annotated = { annotations: { 'w7panel.com/group-name': 'batch' } };
  const own = { metadata: { ...annotated, name: 'own' } };
  const labelOnly = { metadata: { labels: { 'w7panel.com/group-name': 'batch' }, name: 'label-only' } };
  const child = { metadata: { ...annotated, name: 'child', ownerReferences: [{ kind: 'CronJob', name: 'cron' }] } };
  const manualRun = { metadata: { ...annotated, name: 'manual', labels: { 'w7.cc/job-source': 'cronjob' } } };
  assert.deepEqual(model.taskRows([own, child, manualRun, labelOnly], 'jobs').map((item) => item.name), ['own']);
  assert.deepEqual(model.taskRows([{ metadata: { ...annotated, name: 'cron' } }], 'cronjobs').map((item) => item.name), ['cron']);
});

test('Helm tasks use the same namespace, explicit group and installation marker as admission', async () => {
  global.window = { formatDate: () => '' };
  const { model, errors } = pageModel();
  model.selectedName = 'batch';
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
  for (const type of ['jobs', 'cronjobs']) {
    model.tasks = model.taskRows(items, type);
    assert.deepEqual(component.computed.resources.call(model).map(row => row.name), ['worker', 'explicit']);
  }
  const web = { ...resource('web'), kind: 'Deployment', apiVersion: 'apps/v1' };
  model.yamlData = { data: web, editable: true, path: '/web' };
  await model.saveResourceYaml(structuredClone(web));
  assert.equal(requestPath, '/web');
  assert.equal(saved.metadata.annotations['w7panel.com/group-name'], undefined);
  assert.deepEqual(errors, []);
  assert.equal(groupsApi.getSchedulingGroup({ ...web, kind: 'Service' }, 'default'), '');
  const template = { metadata: { annotations: { 'w7panel.com/group-name': 'batch' } } };
  const job = { spec: { template } };
  assert.equal(groupsApi.getSchedulingGroup(job, 'default', 'Deployment'), 'batch');
  assert.equal(groupsApi.getSchedulingGroup({ spec: { jobTemplate: job } }, 'default', 'CronJob'), 'batch');
  assert.equal(groupsApi.getSchedulingGroup({ ...web, spec: job.spec }, 'default'), 'batch');
  assert.equal(groupsApi.getSchedulingGroup({ ...items[1], spec: job.spec }, 'default', 'Job'), '');
});

test('group page shows measured usage and opens observed Pod YAML', () => {
  const { model } = pageModel();
  const current = group({ resourceLimits: { coveredResources: ['cpu'], resources: { cpu: '1' } } });
  current.status = { scheduling: { resources: { allocated: { cpu: '500m' }, used: { cpu: '250m' }, remaining: { cpu: '500m' } } } };
  assert.equal(model.quotaRows(current)[0].used, '250m');
  assert.equal(model.resourcePath({ kind: 'Pod', name: 'helm-pod' }), '/api/v1/namespaces/default/pods/helm-pod');
  assert.match(page, /\['Job', 'CronJob', 'Pod'\]\.includes\(record\.kind\)/);
});

function vueMethods(path, client) {
  const body = fs.readFileSync('src/' + path + '.vue', 'utf8').match(/<script[^>]*>([\s\S]*?)<\/script>/)[1]
    .replace(/^\s*import .*$/gm, '').replace(/components:\s*\{[^}]*\}/, 'components:{}')
    .replace('export default', 'return ');
  const view = new Function('k8sproxy', ...Object.keys(groupsApi), body)(client, ...Object.values(groupsApi));
  return { ...view.data(), ...view.methods, namespaceActive: 'team' };
}

test('new Job and CronJob round-trip through the group list before status arrives', async () => {
  global.window = { formatDate: () => '' };
  const model = pageModel().model;
  model.namespaceActive = 'team';
  model.loadTasks = async () => {};
  const original = api.get;
  api.get = async () => ({ data: { items: [groupsApi.newBatchGroup('team', 'batch')] } });
  try {
    await component.methods.getGroups.call(model);
  } finally { api.get = original; }
  assert.equal(model.selectedName, 'batch');
  model.editGroup(model.groups[0]);
  await model.saveGroup();
  assert.equal(requestPath, '/apis/w7panel.com/v1alpha1/appgroups/team.batch');
  assert.equal(saved.metadata.name, 'team.batch');
  for (const runtype of ['1', '2']) {
    const form = vueMethods('views/app/cronjob/cronjob-drawer', api);
    form.form.runtype = runtype;
    form.group = model.selectedName;
    form.createName = () => 'demo';
    form.$refs = { appformcontainer: { formToData: () => ({ containers: [{ image: 'demo' }] }) } };
    const task = form.formTodata();
    assert.equal(task.metadata.annotations['w7panel.com/group-name'], 'batch');
    assert.equal(task.metadata.annotations['w7panel.com/jobgroup'], undefined);
    if (runtype === '1') assert.equal(task.spec.jobTemplate.metadata.annotations['w7panel.com/group-name'], 'batch');
    model.tasks = model.taskRows([task], runtype === '1' ? 'cronjobs' : 'jobs');
    assert.equal(component.computed.resources.call(model)[0].raw, task);
    form.group = '';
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
  assert.deepEqual(group.spec.scheduling.resourceLimits, {coveredResources:['pods'], resources:{pods:'3'}});
  group.spec.scheduling.nodeLabels = {pool:'build'};
  await model.openBuildTasks();
  assert.equal(model.buildGroup.concurrency, 3);
  model.buildGroup.concurrency = 4;
  await model.saveBuildGroup();
  assert.equal(group.spec.scheduling.nodeLabels.pool, 'build');
  assert.equal(group.spec.scheduling.resourceLimits.resources.pods, '4');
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
  const job = uid => ({metadata:{name:uid,uid,annotations:{'w7panel.com/group-name':'image-build'}}});
  const jobs = [job('q'), {...job('ok'),status:{conditions:[{type:'Complete',status:'True'}]}}, {metadata:{name:'other'}}];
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
  const { model, errors } = pageModel();
  model.namespaceActive = 'team';
  model.loadTasks = async () => {};
  const original = api.get;
  const current = structuredClone(stored);
  api.get = async url => ({ data: url === path ? current : { items: [stored] } });
  try {
    await component.methods.getGroups.call(model);
    assert.equal(model.selectedName, 'batch');
    const selected = model.groups[0];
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
    await model.deleteTask({type:'jobs',raw:{metadata:{name:'once',uid:'j1'}}});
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
  const resources = require('../src/utils/w7panel-resource.ts');
  const batch = groupsApi.newBatchGroup('default','demo');
  const client = {get: async url => ({data:url.endsWith('/demo') ? batch : {items:[batch]}})};
  assert.deepEqual(await resources.loadResourcesByGroupNames(client,resources.APPGROUP_API,['demo'],true),[batch]);
});

test('scheduled task deletion is scoped to the displayed Job or CronJob UID', async () => {
  const view = vueMethods('views/app/cronjob/cronjob', api);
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
  const labels = { [group]: 'suite', 'w7.cc/job-source': 'appgroup' };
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
  assert.deepEqual(copy.metadata, { name: 'new', namespace: 'team', labels, annotations: { [group]: 'suite' } });
  assert.deepEqual(copy.spec.template.metadata, { labels, annotations });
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
  form.form.runtype = '2';
  form.$refs = { appformcontainer: { formToData: () => old.spec.template.spec } };
  assert.deepEqual(form.formTodata().spec.template.metadata, { labels, annotations });
});

test('only new tasks in the resource group form opt in to same-node placement', () => {
  const key = 'w7panel.com/group-name';
  for (const runtype of ['1', '2']) {
    const drawer = vueMethods('views/app/cronjob/cronjob-drawer', api);
    drawer.form.runtype = runtype;
    drawer.group = 'suite';
    const template = item => (item.spec.jobTemplate?.spec || item.spec).template;
    const inputs = { containers: [{ image: 'demo' }] };
    drawer.$refs = { appformcontainer: { formToData: () => inputs } };
    drawer.placementStrategy = 'spread';
    const spread = template(drawer.formTodata());
    assert.equal(spread.spec.affinity, undefined);
    assert.equal(spread.metadata.labels[key], undefined);
    drawer.placementStrategy = 'binpack';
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
    drawer.group = '';
    assert.equal(template(drawer.formTodata()).spec.affinity, undefined);
  }
});

test('new CronJobs and Jobs get a deadline, but only CronJobs get a concurrency policy', () => {
  const drawer = vueMethods('views/app/cronjob/cronjob-drawer', api);
  drawer.$refs = {appformcontainer:{formToData:()=>({containers:[]})}};
  const cron = drawer.formTodata();
  assert.equal(cron.spec.concurrencyPolicy, 'Forbid');
  assert.equal(cron.spec.jobTemplate.spec.activeDeadlineSeconds, 300);
  assert.equal('backoffLimit' in JSON.parse(JSON.stringify(cron)).spec.jobTemplate.spec, false);
  drawer.form.backoffLimit = 0;
  assert.equal(drawer.formTodata().spec.jobTemplate.spec.backoffLimit, 0);
  drawer.form.runtype = '2';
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
  drawer.getData();
  await Promise.resolve();
  drawer.form.title = 'updated';
  drawer.$refs = {appformcontainer:{formToData:()=>({containers:spec.containers})}};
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
  drawer.getData();
  await Promise.resolve();
  drawer.$refs = { appformcontainer: { formToData: () => ({ containers: [] }) } };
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
