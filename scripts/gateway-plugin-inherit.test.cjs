const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
function load(source, imports) {
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, allowJs: true } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(name => imports[name] || {}, module, module.exports);
  return module.exports;
}

const resources = require('../src/utils/w7panel-resource.ts');
const helpers = load(fs.readFileSync(path.join(root, 'src/utils/gateway-plugin.ts'), 'utf8'), { '@/utils/w7panel-resource': resources });
const componentSource = fs.readFileSync(path.join(root, 'src/components/gateway-plugin-config.vue'), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
const component = load(componentSource, {
  '@/utils/gateway-plugin': helpers,
  '@/utils/api': { k8sproxy: {} },
  '@/store': { useNamespaceStore: () => ({ namespace: 'default' }) },
}).default;

test('domain rule support requires the explicit addon annotation', () => {
  const plugin = {
    metadata: { annotations: { 'w7.cc/plugin-support-rule': 'true' } },
    spec: { matchRules: [{ ingress: ['default/shop'] }] },
  };
  assert.equal(helpers.supportsRuleConfig(plugin), false);
  plugin.metadata.annotations['addon.w7panel.com/plugin-support-rule'] = 'false';
  assert.equal(helpers.supportsRuleConfig(plugin), false);
  plugin.metadata.annotations['addon.w7panel.com/plugin-support-rule'] = 'true';
  plugin.spec.matchRules = [];
  assert.equal(helpers.supportsRuleConfig(plugin), true);
});

test('toggling a global plugin changes only defaultConfigDisable', () => {
  const plugin = {
    metadata: { annotations: { 'w7.cc/plugin-enabled': 'true', 'w7.cc/plugin-disabled-state': 'false' } },
    spec: { defaultConfigDisable: false, matchRules: [{ configDisable: false }] },
  };
  const disabled = helpers.setGlobalPluginEnabled(plugin, false);
  assert.deepEqual(disabled, { ...plugin, spec: { ...plugin.spec, defaultConfigDisable: true } });
  assert.equal(plugin.spec.defaultConfigDisable, false);
  assert.deepEqual(helpers.setGlobalPluginEnabled(disabled, true), plugin);
  assert.deepEqual(helpers.setGlobalPluginEnabled({ spec: {} }, true), { spec: { defaultConfigDisable: false } });
});

test('clearing a domain override preserves other Ingress targets and global config', async () => {
  const original = {
    metadata: { name: 'cc', resourceVersion: '7' },
    spec: { defaultConfig: { rule_name: 'global' }, matchRules: [
      { ingress: ['default/own', 'default/other'], config: { rule_name: 'shared' }, configDisable: false },
    ] },
  };
  let saved;
  const view = {
    localPlugin: original, namespaceActive: 'default', ingress: { metadata: { name: 'own' } },
    persist: async data => { saved = data; return data; },
  };
  await component.methods.clearMicroRuleConfig.call(view);
  assert.deepEqual(original.spec.matchRules[0].ingress, ['default/own', 'default/other']);
  assert.deepEqual(saved.spec.matchRules[0].ingress, ['default/other']);
  assert.deepEqual(saved.spec.defaultConfig, original.spec.defaultConfig);
  assert.equal(saved.metadata.resourceVersion, '7');
});

test('a rule belongs to the Ingress namespace even when another space is selected', async () => {
  const ingress = { metadata: { name: 'shop', namespace: 'tenant' } };
  const context = helpers.getGatewayPluginRuleContext(ingress, 'default');
  assert.equal(helpers.getGatewayPluginIngressTarget(context), 'tenant/shop');
  const view = { ingress, namespaceActive: 'default', scope: 'rule', menuRoles: [], getCurrentConfig: () => ({}) };
  assert.equal(component.computed.microContextProps.call(view).namespace, 'tenant');
});

test('application domain, strategy and canary selectors keep Services across namespaces in the same AppGroup', async () => {
  const {listIngressServices, filterAppGroupWorkloadItems} = require('../src/utils/appgroup.ts');
  const service = (namespace, name, port) => ({metadata:{name,namespace},spec:{selector:{app:'worker'},ports:[{port}]}});
  const panelApi = {async get(url) {
    assert.equal(url,'/namespaces/team/appgroups/team.shop/services');
    return {data:{data:[service('team','site',80),service('shared','metrics',9090)]}};
  }};
  const deps = {panelApi, listIngressServices, filterAppGroupWorkloadItems, useNamespaceStore:()=>({namespace:'default'})};
  function loadDomainComponent(file) {
    const source = fs.readFileSync(path.join(root, 'src', file), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
    return load(source, {'@/utils/appgroup':deps, '@/utils/api':deps, '@/store':deps}).default;
  }
  const page = loadDomainComponent('views/app/pages/domain.vue');
  const items = ['team','shared'].map(namespace=>({kind:'Deployment',name:'worker',namespace,title:namespace}));
  const entries = await page.methods.loadGroupServices.call({namespaceActive:'team'},'team.shop',{status:{runtime:{items}}});
  assert.deepEqual(entries.map(s=>[s.name,s.ports,s.label]),[
    ['site',['80'],'site（team）'],['metrics',['9090'],'metrics（shared）'],
  ]);
  for (const name of ['domain-gray-release','domain-strategy']) {
    const options = loadDomainComponent('components/'+name+'.vue');
    const instance = {namespace:'team',$route:{},header:{},rewrite:{}};
    options.created.call(instance);
    assert.equal(instance.namespaceActive,'team');
    if(name==='domain-gray-release'){
      const services = await options.methods.loadServices.call(instance,'team.shop');
      assert.deepEqual(services.map(s=>[s.name,s.ports]),[['site',[80]],['metrics',[9090]]]);
    }else{
      await options.methods.changeGroup.call(instance,'team.shop');
      assert.deepEqual(instance.appList.map(s=>s.name),['site','metrics']);
    }
  }
});

test('domain list rejects conflicting labels, replaced resources and cross-namespace status entries', async () => {
  const {listGroupIngresses} = require('../src/utils/appgroup.ts');
  const key = 'w7panel.com/group-name';
  const group = 'team.shop';
  const item = (name, labels={}, creationTimestamp='now') => ({metadata:{name,namespace:'team',labels,creationTimestamp}});
  const client = {async get(url){
    const selector = new URL(url,'https://example.test').searchParams.get('labelSelector');
    if(selector===key+'='+group) return {data:{items:[item('new',{[key]:group})]}};
    if(selector==='group='+group+',!'+key) return {data:{items:[item('old',{group})]}};
    const name = url.split('/').pop();
    assert.notEqual(name,'foreign');
    return {data:name==='moved' ? item(name,{group,[key]:'other'}) : item(name)};
  }};
  const status = ['new','moved','replaced','tracked','foreign'].map(name=>({
    name,kind:'Ingress',namespace:name==='foreign'?'elsewhere':'team',creationTimestamp:name==='replaced'?'before':'now',
  }));
  const list = await listGroupIngresses(client,'team',group,status);
  assert.deepEqual(list.map(i=>i.metadata.name).sort(),['new','old','tracked']);
});

test('plugin capabilities use only their addon keys', () => {
  const annotations = { 'addon.w7panel.com/plugin-support-global': 'false', 'addon.w7panel.com/plugin-support-rule': 'true' };
  const plugin = { metadata: { annotations }, spec: { matchRules: [{}] } };
  assert.equal(helpers.supportsGlobalConfig(plugin), false);
  assert.equal(helpers.supportsRuleConfig(plugin), true);
  annotations['addon.w7panel.com/plugin-support-rule'] = 'false';
  annotations['addon.w7panel.com/plugin-support-global'] = 'true';
  assert.equal(helpers.supportsGlobalConfig(plugin), true);
  assert.equal(helpers.supportsRuleConfig(plugin), false);
});

test('only migrated MicroApps share presentation groups', () => {
  const apps = load(fs.readFileSync(path.join(root, 'src/utils/appgroup-microapps.ts'), 'utf8'), {
    './w7panel-resource': resources, './microapp-menu': require('../src/utils/microapp-menu.ts'),
    './appgroup': require('../src/utils/appgroup.ts'),
  });
  const item = prefix => ({ metadata: { labels: { [prefix + '/presentation-key']: 'shop' },
    annotations: { [prefix + '/presentation-mode']: 'singleton' } } });
  const list = Array.from({length: 3}, () => item('addon.w7panel.com'));
  assert.equal(apps.resolvePresentedMicroApps(list).length, 1);
  list[0].metadata.annotations['addon.w7panel.com/presentation-mode'] = 'multiple';
  assert.equal(apps.resolvePresentedMicroApps(list).length, 3);
});

test('legacy official labels do not block editing or override uninstall protection', async () => {
  const source = fs.readFileSync(path.join(root, 'src/views/gateway/plugins/index.vue'), 'utf8');
  const page = load(source.match(/<script>([\s\S]*?)<\/script>/)[1], {
    '@/utils/gateway-plugin': helpers,
    '@/utils/w7panel-resource': resources,
    '@/utils/appgroup': require('../src/utils/appgroup.ts'),
  }).default;
  const labels = { 'addon.w7panel.com/official-app': 'true' };
  const resource = { metadata: { name: 'plugin', labels: { 'w7panel.com/group-name': 'demo' } }, spec: {} };
  const view = { appGroupMap: { demo: { metadata: { labels } } }, microapps: [], microappInfoMap: {}, upgradeInfoMap: {} };
  const row = page.methods.buildListRow.call(view, resource);
  assert.equal(row.denyDelete, false);
  assert.equal('officialApp' in row, false);
  page.methods.openForm.call(view, row);
  assert.equal(view.form.edit, true);
  assert.match(source, /record\.installed && permission\.includes\('gateway\/plugins\/edit'\)"\s+@click="openForm\(record\)"/);
  labels['addon.w7panel.com/deny-delete'] = 'true';
  const protectedRow = page.methods.buildListRow.call(view, resource);
  assert.equal(protectedRow.denyDelete, true);
  let warning;
  await page.methods.uninstallPluginApplication.call({ $message: { warning: value => { warning = value; } } }, protectedRow);
  assert.match(warning, /禁止卸载/);
});
