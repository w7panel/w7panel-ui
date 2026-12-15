const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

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
  get: async () => ({ data: { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web', namespace: 'default', uid: 'uid-1', resourceVersion: '42', annotations: { 'w7panel.com/appgroup': 'batch' } }, spec: { replicas: 1 } } }),
  delete: async (path, options) => { requestPath = path; deleteOptions = options; },
};
const component = new Function('k8sproxy', 'yamlDrawer', 'cronjobDrawer', 'jobLog', 'useNamespaceStore', 'getPermission', script)(api, {}, {}, {}, () => ({}), () => []);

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
  return { metadata: { name: 'batch' }, spec: { nodeLabels: {}, tolerations: [], ...spec } };
}

test('queue switch writes only queueingStrategy and preserves StrictFIFO on edit', async () => {
  const existing = group({ queueingEnabled: true, queueingStrategy: 'StrictFIFO', resourceLimits: { coveredResources: [], resources: {} } });
  const { model } = pageModel(existing);
  model.editGroup(existing);
  await model.saveGroup();
  assert.equal(saved.spec.queueingStrategy, 'StrictFIFO');
  assert.equal('queueingEnabled' in saved.spec, false);
  model.form.queueing = false;
  await model.saveGroup();
  assert.equal(saved.spec.queueingStrategy, 'Disabled');
  assert.equal('queueingEnabled' in saved.spec, false);

  const disabled = group({ queueingStrategy: 'Disabled', resourceLimits: { coveredResources: [], resources: {} } });
  const second = pageModel(disabled).model;
  second.editGroup(disabled);
  second.form.queueing = true;
  await second.saveGroup();
  assert.equal(saved.spec.queueingStrategy, 'BestEffortFIFO');
});

test('unchecking a quota removes coverage and preserves its value', async () => {
  const existing = group({ queueingStrategy: 'BestEffortFIFO', resourceLimits: { coveredResources: ['pods', 'cpu'], resources: { pods: '2', cpu: '1' } } });
  const { model } = pageModel(existing);
  model.editGroup(existing);
  model.form.quotas.pods.checked = false;
  await model.saveGroup();
  assert.deepEqual(saved.spec.resourceLimits.coveredResources, ['cpu']);
  assert.deepEqual(saved.spec.resourceLimits.resources, { pods: '2', cpu: '1' });
});

test('bandwidth split mirrors upstream when disabled', async () => {
  const existing = group({ resourceLimits: { coveredResources: ['egress-bandwidth', 'ingress-bandwidth'], resources: { 'egress-bandwidth': '5M', 'ingress-bandwidth': '3M' } } });
  const { model } = pageModel(existing);
  model.editGroup(existing);
  assert.equal(model.form.splitBandwidth, true);
  model.form.splitBandwidth = false;
  await model.saveGroup();
  assert.equal(saved.spec.resourceLimits.resources['ingress-bandwidth'], '5M');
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
  moved.metadata.annotations['w7panel.com/appgroup'] = 'other';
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
  const annotated = { annotations: { 'w7panel.com/appgroup': 'batch' } };
  const own = { metadata: { ...annotated, name: 'own' } };
  const child = { metadata: { ...annotated, name: 'child', ownerReferences: [{ kind: 'CronJob', name: 'cron' }] } };
  const manualRun = { metadata: { ...annotated, name: 'manual', labels: { 'w7.cc/job-source': 'cronjob' } } };
  assert.deepEqual(model.taskRows([own, child, manualRun], 'jobs').map((item) => item.name), ['own']);
  assert.deepEqual(model.taskRows([{ metadata: { ...annotated, name: 'cron' } }], 'cronjobs').map((item) => item.name), ['cron']);
});

test('group page shows measured usage and opens observed Pod YAML', () => {
  const { model } = pageModel();
  const current = group({ resourceLimits: { coveredResources: ['cpu'], resources: { cpu: '1' } } });
  current.status = { scheduling: { resources: { allocated: { cpu: '500m' }, used: { cpu: '250m' }, remaining: { cpu: '500m' } } } };
  assert.equal(model.quotaRows(current)[0].used, '250m');
  assert.equal(model.resourcePath({ kind: 'Pod', name: 'helm-pod' }), '/api/v1/namespaces/default/pods/helm-pod');
  assert.match(page, /\['Job', 'CronJob', 'Pod'\]\.includes\(record\.kind\)/);
});
