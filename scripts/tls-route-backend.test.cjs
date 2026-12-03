const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const source = readFileSync(require.resolve('../src/utils/tls-route.js'), 'utf8')
  .replace("import { k8sproxy } from '@/utils/api';", '')
  .replaceAll('export ', '');
const services = {
  backend: { spec: { ports: [{ name: 'https', port: 8443, protocol: 'TCP' }] } },
  other: { spec: { ports: [{ name: 'https', port: 8443, protocol: 'TCP' }] } },
};
const context = { module: { exports: {} }, k8sproxy: { get: async url => ({ data: services[url.split('/').at(-1)] }) } };
vm.runInNewContext(`${source}\nmodule.exports = { ingressTLSBackend };`, context);
const { ingressTLSBackend } = context.module.exports;
const path = name => ({ backend: { service: { name, port: { name: 'https' } } } });
const ingress = { metadata: { namespace: 'test' }, spec: { rules: [{ http: { paths: [path('backend')] } }] } };

(async () => {
  assert.deepEqual(JSON.parse(JSON.stringify(await ingressTLSBackend(ingress))), { name: 'backend', port: 8443 });
  ingress.spec.rules[0].http.paths.push(path('other'));
  await assert.rejects(ingressTLSBackend(ingress), /所有路径使用同一个后端/);
})().catch(error => { console.error(error); process.exitCode = 1; });
