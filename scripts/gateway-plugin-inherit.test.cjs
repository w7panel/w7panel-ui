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

const helpers = load(fs.readFileSync(path.join(root, 'src/utils/gateway-plugin.ts'), 'utf8'), {});
const componentSource = fs.readFileSync(path.join(root, 'src/components/gateway-plugin-config.vue'), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
const component = load(componentSource, {
  '@/utils/gateway-plugin': helpers,
  '@/utils/api': { k8sproxy: {} },
  '@/store': { useNamespaceStore: () => ({ namespace: 'default' }) },
}).default;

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
