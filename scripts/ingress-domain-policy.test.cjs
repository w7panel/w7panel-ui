const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parse, compileScript, compileTemplate } = require('vue/compiler-sfc');

const resource = require('../src/utils/w7panel-resource.ts');
const { DENY_DELETE_ANNOTATION, REQUIRE_HTTPS_ANNOTATION } = resource;
const tls = require('../src/utils/tls-route.js');

function component(file, overrides = {}) {
  const { descriptor, errors } = parse(fs.readFileSync(file, 'utf8'), { filename: file });
  assert.deepEqual(errors, []);
  const context = { module: { exports: {} }, ...resource, ...tls };
  const code = descriptor.script.content.replace(/^import\s+(.+?)\s+from\s+['"].+?['"];?\s*$/gm, (_, imports) => {
    for (const name of imports.replace(/[{}]/g, '').split(',').map(s => s.trim())) {
      if (name && !(name in context)) context[name] = {};
    }
    return '';
  });
  Object.assign(context, overrides);
  vm.runInNewContext(code.replace('export default', 'module.exports ='), context);
  return context.module.exports;
}

const domain = component('src/views/app/pages/domain.vue', {
  applyWildcardSsl: async () => {},
});
const ingress = (name, annotations, parent) => ({
  metadata: { name, annotations, labels: parent ? { parents: parent } : {} },
  spec: { rules: [{ host: 'pending-test.invalid', http: { paths: [{ path: '/', backend: { service: { name: 'app', port: { number: 80 } } } }] } }] },
});

test('required Ingress and protected children block single and batch deletion before cleanup', async () => {
  const warnings = [];
  const root = ingress('root', {});
  const child = ingress('child', { [DENY_DELETE_ANNOTATION]: 'true' }, 'root');
  const instance = {
    ...domain.methods, dataList: [root, child], inRvproxy: false, appDefaultDomain: '',
    $message: { warning: message => warnings.push(message) },
    cleanupIngressPluginRules: () => assert.fail('must not clean plugins before protected deletion'),
    list: [{ part: [{ name: 'child' }] }], checkList: ['child'],
  };
  assert.equal(instance.domainDeleteDenied({ name: 'root', part: [{ name: 'child' }] }), true);
  await instance.toDelete({ name: 'root', part: [{ name: 'child' }] });
  await instance.delPath({ name: 'child' });
  await instance.multipleDelete();
  assert.equal(warnings.length, 3);
});

test('explicitly optional Ingress can be deleted while legacy default domains stay protected', () => {
  const instance = { ...domain.methods, dataList: [ingress('optional', { [DENY_DELETE_ANNOTATION]: 'false' })], inRvproxy: false, appDefaultDomain: 'http://example.test' };
  assert.equal(instance.domainDeleteDenied({ name: 'optional', fullDomain: 'http://example.test' }), false);
  assert.equal(instance.domainDeleteDenied({ name: 'legacy', fullDomain: 'http://example.test' }), true);
});

test('editing a required HTTPS placeholder fills TLS and issuer for the real host', async () => {
  const writes = [];
  const options = component('src/views/app/pages/domain.vue', {
    applyWildcardSsl: async () => {},
    ensureWildcardResolution: async host => { assert.equal(host, 'real.example.test'); return false; },
    k8sproxy: { put: async (_, data) => { writes.push(data); return { data }; } },
  });
  const instance = {
    ...options.methods, dataList: [ingress('root', { [REQUIRE_HTTPS_ANNOTATION]: 'true' })],
    domainForm: { name: 'root', domain: 'real.example.test', originType: 1, auto_ssl: false },
    whiteListReady: true, whiteList: [], $refs: {}, inRvproxy: true,
    normalizeDirectAppTarget() {}, domainToname: () => 'real-example-test',
  };
  await instance.submitDomainForm({ noMessage: true });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].spec.rules[0].host, 'real.example.test');
  assert.equal(writes[0].spec.tls[0].hosts[0], 'real.example.test');
  assert.equal(writes[0].metadata.annotations['cert-manager.io/cluster-issuer'], 'w7-letsencrypt-prod');
  assert.equal(writes[0].metadata.annotations['addon.w7panel.com/ssl-redirect'], 'true');
  assert.equal(instance.domainForm.auto_ssl, true);
});

test('certificate drawer requires HTTPS and redirect when an Ingress carries the constraint', () => {
  const options = component('src/components/domain-cert.vue', { isAutoSslIssuer: () => false });
  const raw = ingress('root', { [REQUIRE_HTTPS_ANNOTATION]: 'true' });
  const instance = { ...options.methods, tlsForm: { list: [] }, manualOnly: false, findIngress: () => raw, getIngressList: () => [raw] };
  instance.getSecrets('root');
  assert.equal(instance.tlsForm.forceSSL, true);
  assert.equal(instance.tlsForm.auto_ssl, true);
  assert.equal(instance.tlsForm.redirect, true);
});

test('domain policy only reads migrated annotations', () => {
  const fields = { 'w7.cc/deny-delete': 'true', 'w7panel.com/tls-route': 'passthrough' };
  const row = ingress('app', fields);
  const page = { ...domain.methods, dataList: [row] };
  assert.equal(page.ingressDeleteDenied('app'), false);
  assert.equal(page.isPassthroughIngress(row), false);
  fields[DENY_DELETE_ANNOTATION] = 'true';
  fields[tls.TLS_ROUTE] = 'passthrough';
  assert.equal(page.ingressDeleteDenied('app'), true);
  assert.equal(page.isPassthroughIngress(row), true);
});

test('changed Vue scripts and templates compile', () => {
  for (const file of ['src/views/app/pages/domain.vue', 'src/components/domain-cert.vue', 'src/components/wildcard-auto-ssl.vue', 'src/views/topapp/domain-cert.vue', 'src/views/gateway/plugins/index.vue']) {
    const { descriptor, errors } = parse(fs.readFileSync(file, 'utf8'), { filename: file });
    assert.deepEqual(errors, []);
    const script = compileScript(descriptor, { id: file });
    const template = compileTemplate({ source: descriptor.template.content, filename: file, id: file, compilerOptions: { bindingMetadata: script.bindings } });
    assert.deepEqual(template.errors, []);
  }
});
