const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { parse } = require('vue/compiler-sfc');
const { TLS_ROUTE } = require('../src/utils/tls-route.js');

// 端口解析和多后端校验由后端 ingressTLSBackend 执行，前端只提交选中域名的模式。
function certificateDrawer() {
  const { descriptor } = parse(readFileSync('src/components/domain-cert.vue', 'utf8'));
  const writes = [];
  const context = {
    module: { exports: {} }, TLS_ROUTE, wildcardAutoSsl: {},
    k8sproxy: { patch: async (url, data) => { writes.push({url, data}); return {data}; } },
  };
  const script = descriptor.script.content.replace(/^import .*$/gm, '').replace('export default', 'module.exports =');
  vm.runInNewContext(script, context);
  return {
    ...context.module.exports.methods, namespaceActive: 'test', writes,
    tlsForm: { passthrough: true }, $emit() {}, $message: { success() {}, error: assert.fail },
    updateLocalChildren() {},
  };
}

test('TLS mode does not replace path matching, backend or sibling bindings', async () => {
  const drawer = certificateDrawer();
  const aliases = [{name:'a',host:'a.example.com'}, {name:'b',host:'b.example.com',autoSsl:true}];
  const root = {metadata: {name:'root',uid:'1',annotations:{
    'higress.io/use-regex':'true', 'w7.cc/child-hosts':JSON.stringify(aliases),
  }}};
  drawer.fetchIngress = async () => root;
  await drawer.submitPassthrough({name:'root'}, root);
  await drawer.submitPassthrough({name:'root-a',parent:'root'}, {
    metadata:{uid:'2'}, spec:{rules:[{host:'a.example.com'}]},
  });
  assert.equal(drawer.writes.length, 2);
  for (const {url} of drawer.writes) assert.match(url, /\/namespaces\/test\/ingresses\/root$/);
  const [main, child] = JSON.parse(JSON.stringify(drawer.writes));
  assert.deepEqual(main.data, {metadata:{annotations:{[TLS_ROUTE]:'passthrough'}}});
  aliases[0].tlsRoute = 'passthrough';
  assert.deepEqual(child.data, {metadata:{annotations:{'w7.cc/child-hosts':JSON.stringify(aliases)}}});
});
