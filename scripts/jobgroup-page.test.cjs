const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const page = fs.readFileSync('src/views/app/cronjob/jobgroup.vue', 'utf8');
const script = page.match(/<script>([\s\S]*?)<\/script>/)[1]
  .replace(/^\s*import .*;\s*$/gm, '')
  .replace('export default', 'return');
let saved;
const api = { post: async (_path, group) => { saved = group; }, put: async (_path, group) => { saved = group; } };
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
  const existing = group({ queueingEnabled: true, queueingStrategy: 'StrictFIFO', resourceLimits: [] });
  const { model } = pageModel(existing);
  model.editGroup(existing);
  await model.saveGroup();
  assert.equal(saved.spec.queueingStrategy, 'StrictFIFO');
  assert.equal('queueingEnabled' in saved.spec, false);
  model.form.queueing = false;
  await model.saveGroup();
  assert.equal(saved.spec.queueingStrategy, 'Disabled');
  assert.equal('queueingEnabled' in saved.spec, false);

  const disabled = group({ queueingStrategy: 'Disabled', resourceLimits: [] });
  const second = pageModel(disabled).model;
  second.editGroup(disabled);
  second.form.queueing = true;
  await second.saveGroup();
  assert.equal(saved.spec.queueingStrategy, 'BestEffortFIFO');
});

test('unchecking the last quota keeps its value in one resourceLimits rule', async () => {
  const existing = group({ queueingStrategy: 'BestEffortFIFO', resourceLimits: [{ coveredResources: ['pods'], resources: { pods: '2', cpu: '1' } }] });
  const { model } = pageModel(existing);
  model.editGroup(existing);
  model.form.quotas.pods.checked = false;
  await model.saveGroup();
  assert.deepEqual(saved.spec.resourceLimits, [{ coveredResources: [], resources: { cpu: '1', pods: '2' } }]);
});

test('bandwidth split mirrors upstream when disabled and rejects editing multiple rules', async () => {
  const existing = group({ resourceLimits: [{ coveredResources: ['egress-bandwidth', 'ingress-bandwidth'], resources: { 'egress-bandwidth': '5M', 'ingress-bandwidth': '3M' } }] });
  const { model, errors } = pageModel(existing);
  model.editGroup(existing);
  assert.equal(model.form.splitBandwidth, true);
  model.form.splitBandwidth = false;
  await model.saveGroup();
  assert.equal(saved.spec.resourceLimits[0].resources['ingress-bandwidth'], '5M');
  assert.equal(page.includes('上行带宽'), true);

  model.form.show = false;
  model.editGroup(group({ resourceLimits: [existing.spec.resourceLimits[0], existing.spec.resourceLimits[0]] }));
  assert.equal(model.form.show, false);
  assert.match(errors[0], /仅支持一条/);
});

test('task list excludes CronJob execution Jobs but retains logical tasks', () => {
  global.window = { formatDate: () => '' };
  const { model } = pageModel();
  model.selectedName = 'batch';
  const annotated = { annotations: { 'w7panel.com/jobgroup': 'batch' } };
  const own = { metadata: { ...annotated, name: 'own' } };
  const child = { metadata: { ...annotated, name: 'child', ownerReferences: [{ kind: 'CronJob', name: 'cron' }] } };
  const manualRun = { metadata: { ...annotated, name: 'manual', labels: { 'w7.cc/job-source': 'cronjob' } } };
  assert.deepEqual(model.taskRows([own, child, manualRun], 'jobs').map((item) => item.name), ['own']);
  assert.deepEqual(model.taskRows([{ metadata: { ...annotated, name: 'cron' } }], 'cronjobs').map((item) => item.name), ['cron']);
});
