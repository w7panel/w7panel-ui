const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parse, compileScript, compileTemplate } = require('vue/compiler-sfc');

const resource = require('../src/utils/w7panel-resource.ts');
const { DENY_DELETE_ANNOTATION, REQUIRE_HTTPS_ANNOTATION } = resource;
const tls = require('../src/utils/tls-route.js');
const templates = require('../src/utils/domain-template.js');

function component(file, overrides = {}) {
  const { descriptor, errors } = parse(fs.readFileSync(file, 'utf8'), { filename: file });
  assert.deepEqual(errors, []);
  const context = { module: { exports: {} }, ...resource, ...tls, ...templates };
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
    get domainFormFullHost() { return options.computed.domainFormFullHost.call(this); },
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
  for (const file of ['src/views/app/pages/domain.vue', 'src/components/domain-template-input.vue', 'src/components/domain-gray-release.vue', 'src/components/domain-cert.vue', 'src/components/wildcard-auto-ssl.vue', 'src/views/topapp/domain-cert.vue', 'src/views/gateway/plugins/index.vue']) {
    const { descriptor, errors } = parse(fs.readFileSync(file, 'utf8'), { filename: file });
    assert.deepEqual(errors, []);
    const script = compileScript(descriptor, { id: file });
    const template = compileTemplate({ source: descriptor.template.content, filename: file, id: file, compilerOptions: { bindingMetadata: script.bindings } });
    assert.deepEqual(template.errors, []);
  }
});

function drawerView(loadDomainWhiteList = async () => []) {
  const writes = [], warnings = [];
  const save = async (...args) => { writes.push(args); };
  const options = component('src/views/app/pages/domain.vue', {
    loadDomainWhiteList, k8sproxy: {post:save, put:save, patch:save},
  });
  return {
    ...options.data(), ...options.methods, writes, warnings, $refs:{},
    groupData:{spec:{}}, currentDirectApp:{name:'shop'}, appDefaultDomain:'',
    $message:{error:message => warnings.push(message)},
    get domainFormFullHost() { return options.computed.domainFormFullHost.call(this); },
  };
}

test('placeholder drawer opens immediately and waits for both policies before allowing edits', async () => {
  const rules = Promise.withResolvers(), group = Promise.withResolvers();
  let requested = false;
  const view = drawerView(() => { requested = true; return rules.promise; });
  const root = ingress('root', {[REQUIRE_HTTPS_ANNOTATION]:'true'});
  view.dataList = [root];
  view.groupData = null;
  view.refreshGroup = async () => { view.groupData = await group.promise; };
  const host = root.spec.rules[0].host;
  const opening = view.domainFormShow({name:'root',host,domain:host,whiteDomain:-1});
  assert.equal(view.domainForm.show, true);
  assert.equal(view.domainForm.title, '修改域名');
  assert.equal(view.domainForm.initializing, true);
  assert.equal(requested, true);
  rules.resolve([]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(view.domainForm.initializing, true);
  await assert.rejects(view.submitDomainForm({}), /尚未加载/);
  assert.equal(view.writes.length, 0);
  group.resolve({spec:{}});
  await opening;
  assert.equal(view.domainForm.initializing, false);
  assert.equal(view.domainFormFullHost, host);
  assert.equal(view.domainForm.auto_ssl, true);
});

test('cancelled edits cannot reopen the drawer or replace a newer whitelist', async () => {
  const first = Promise.withResolvers();
  let calls = 0;
  const view = drawerView(async () => ++calls === 1 ? first.promise : [{domain:'example.com'}]);
  const opening = view.domainFormShow({name:'root',host:'pending.invalid'});
  view.domainForm.show = false;
  await view.domainFormShow({name:'second',host:'shop.example.com',domain:'shop.example.com',whiteDomain:-1});
  first.resolve([{domain:'old.test'}]);
  await opening;
  assert.equal(view.domainForm.name, 'second');
  assert.equal(view.domainForm.domain, 'shop');
  assert.equal(view.domainFormFullHost, 'shop.example.com');
  assert.equal(view.whiteList[0].domain, 'example.com');
  assert.equal(view.warnings.length, 0);
});

test('failed whitelist closes the drawer without permitting a save', async () => {
  const view = drawerView(async () => { throw new Error('denied'); });
  await view.domainFormShow({name:'root',host:'pending.invalid'});
  assert.equal(view.domainForm.show, false);
  assert.equal(view.whiteListReady, false);
  assert.match(view.warnings[0], /白名单加载失败/);
  assert.equal(view.writes.length, 0);
});

test('closing during initialization ignores late errors and allows a fresh add', async () => {
  const rules = Promise.withResolvers();
  let calls = 0;
  const view = drawerView(() => ++calls === 1 ? rules.promise : []);
  const opening = view.domainFormShow({name:'root',host:'pending.invalid'});
  view.domainForm.show = false;
  rules.reject(new Error('late response'));
  await opening;
  assert.equal(view.domainForm.show, false);
  assert.equal(view.warnings.length, 0);
  await view.domainFormShow({});
  assert.equal(view.domainForm.title, '添加域名');
  assert.equal(view.domainForm.show, true);
  assert.equal(view.domainForm.initializing, false);
  assert.equal(view.domainForm.domain, '');
});

test('missing group information blocks editing even when the whitelist succeeds', async () => {
  const view = drawerView();
  view.groupData = null;
  view.refreshGroup = async () => { throw new Error('unavailable'); };
  await view.domainFormShow({name:'root',host:'pending.invalid'});
  assert.equal(view.domainForm.show, false);
  assert.match(view.warnings[0], /应用组信息加载失败/);
  await assert.rejects(view.submitDomainForm({}), /尚未加载/);
  assert.equal(view.writes.length, 0);
});

test('a single fragment is bounded by literal labels, including partial labels', () => {
  for (const [pattern, host, fragment] of [
    ['*.sss.w7.com', 'app-1.sss.w7.com', 'app-1'],
    ['abc.*.w7.com', 'abc.web.w7.com', 'web'],
    ['app-*.w7.com', 'app-v2.w7.com', 'v2'],
    ['abc.*', 'abc.net', 'net'],
  ]) {
    assert.equal(templates.domainFragment(pattern,host), fragment);
    assert.equal(templates.domainTemplateError(pattern,host), '');
  }
  for (const host of ['', 'abc..w7.com', 'abc.a.b.w7.com', 'abc.*.w7.com', 'abc.-foo.w7.com',
    'abc.foo-.w7.com', 'abc.a.w7.com:80', 'abc.a.w7.com/path', 'abc.a.w7.com.evil', 'abc.'+'a'.repeat(64)+'.w7.com']) {
    assert.ok(templates.domainTemplateError('abc.*.w7.com',host), host);
  }
  assert.ok(templates.domainTemplateError('*.*.w7.com','abc.foo.w7.com'));
  assert.ok(templates.domainTemplateError('abc.w7.com','abc.w7.com'));
  assert.equal(templates.domainTemplateError('','*.example.com'), '');
  const rules = [{domain:'com'}, {domain:'w7.com', prefixRandom:true}];
  assert.equal(templates.domainWhiteRule('abc.*.w7.com', rules),rules[1]);
  assert.match(templates.domainTemplateError('*.w7.com','abc.w7.com',[{domain:'other.com'}]), /白名单/);
});

function domainView() {
  const writes = [], warnings = [];
  const save = async (url,data) => {
    writes.push({url,data});
    return {data};
  };
  const options = component('src/views/app/pages/domain.vue',{
    k8sproxy: { post:save, put:save, patch:save }, applyWildcardSsl:async()=>{},
    ensureWildcardResolution:async()=>true, getAppGroupApi:()=>'/group', loadDomainWhiteList:async()=>[{domain:'w7.com'}],
  });
  const view = {
    ...options.data(), ...options.methods, writes, warnings, $refs:{}, $route:{params:{}},
    groupIdentity:{groupName:'shop'}, namespaceActive:'default', groupData:{spec:{network:{domainTemplate:'abc.*.w7.com'}}},
    whiteListReady:true, whiteList:[{domain:'w7.com'}], currentDirectApp:{name:'shop'}, appDefaultDomain:'',
    $message:{ warning:s=>warnings.push(s), success:()=>{}, error:s=>warnings.push(s) }, $emit(){},
    createName:()=> 'test', domainToname:host=>host.replaceAll('.','-'), getList(){}, refreshGroup(){},
  };
  for(const key of ['groupTemplate','formTemplate','domainFormFullHost','formCardFullHost']) {
    Object.defineProperty(view,key,{get:()=>options.computed[key].call(view)});
  }
  return view;
}

test('all group services use a single template and submit the full host exactly once for HTTP and TLS', async () => {
  const view = domainView();
  for(const app of ['web','api']){
    view.domainForm = {originType:2,app,port:'80',domain:'abc.demo.w7.com',auto_ssl:true,whiteDomain:0};
    assert.equal(view.formTemplate, 'abc.*.w7.com');
    await view.submitDomainForm({noMessage:true});
    const data = view.writes.at(-1).data;
    assert.equal(data.spec.rules[0].host,'abc.demo.w7.com');
    assert.deepEqual([...data.spec.tls[0].hosts],['abc.demo.w7.com']);
  }
  view.domainForm.domain = 'abc.a.b.w7.com';
  await view.submitDomainForm({noMessage:true});
  assert.equal(view.writes.length,2);
  assert.equal(view.warnings.length,1);
  view.groupData.spec = {};
  view.domainForm.domain = 'free';
  assert.equal(view.domainFormFullHost,'free.w7.com');
});

test('editing restores the original host and aliases cannot bypass templates', async () => {
  const view = domainView();
  const host = 'abc.old.w7.com';
  const root = ingress('root',{});
  root.spec.rules[0].host = host;
  view.dataList = [root];
  await view.domainFormShow({name:'root',host,domain:'abc.old',whiteDomain:0,app:'app',originType:2});
  assert.equal(view.domainForm.domain,host);
  assert.equal(view.domainFormFullHost,host);
  await view.openBind({name:'root',children:[{name:'legacy',host:'old.example.net'}]});
  view.bindDomain.list.push({name:'new',host:'other.w7.com'});
  await view.bindSubmit();
  assert.equal(view.writes.length,0);
  view.bindDomain.list[1].host = 'abc.new.w7.com';
  await view.bindSubmit();
  assert.deepEqual(JSON.parse(view.writes[0].data[0].value).map(row=>row.host),['old.example.net','abc.new.w7.com']);
});

test('proxy switching and inherited paths check actual service groups', () => {
  const view = domainView();
  view.inRvproxy = true;
  view.allGroup = [{name:'free'},{name:'shop',domainTemplate:'abc.*.w7.com'}];
  view.allAppList = {free:[{name:'api',namespace:'other'}],shop:[{name:'api',namespace:'default'}]};
  view.domainForm = {originType:2,appgroup:'shop',app:'api',domain:'abc.demo.w7.com'};
  assert.equal(view.formTemplate,'abc.*.w7.com');
  view.domainForm.appgroup = 'free';
  view.resetDomainInput();
  assert.equal(view.domainForm.domain,'');
  assert.equal(view.formTemplate,'');
  view.domainForm.originType = 1;
  assert.equal(view.formTemplate,'');
  const source = ingress('root',{});
  source.spec.rules[0].http.paths[0].backend.service.name = 'api';
  view.dataList = [source];
  view.domainForm.name = 'root';
  assert.equal(view.formTemplate,'abc.*.w7.com');
  assert.equal(view.validateRouteService(source,'api','shop'),false);
  source.spec.rules[0].host = 'abc.valid.w7.com';
  assert.equal(view.validateRouteService(source,'api','shop'),true);
});

test('card routes share the submitted host and ignore the previous whitelist suffix', async () => {
  const view = domainView();
  view.domainCard = [{name:'card',routes:[
    {path:'/',backend:{svc_name:'web',port:80}},
    {path:'/api',backend:{svc_name:'api',port:8080}},
  ]}];
  view.formcard = {name:'card',domain:'abc.demo.w7.com',whiteDomain:0};
  await view.formCardSubmit();
  assert.equal(view.writes.length,3);
  for(const row of view.writes.slice(0,2)) assert.equal(row.data.spec.rules[0].host,'abc.demo.w7.com');
});

test('switching a path or copying a canary checks all hosts before writing', async () => {
  const view = domainView();
  const root = ingress('root',{});
  root.spec.rules[0].host = 'abc.ok.w7.com';
  view.dataList = [root];
  view.list = [{name:'root',children:[{host:'alias.example.com'}]}];
  view.domain = {originType:2,app:'new-api',port:'80',parent:'root',index:0,is_create:true};
  await assert.rejects(view.submitForm({}));
  assert.equal(view.writes.length,0);
  assert.match(view.warnings[0],/模板/);
  const gray = component('src/components/domain-gray-release.vue', {
    k8sproxy:{patch:()=>assert.fail('must check all targets before changing any Ingress')},
  });
  const second = ingress('second',{});
  const instance = {
    ...gray.methods, multiple:true, checkList:['root','second'], dataList:[root,second],
    form:{type:'weight',list:[{}, {type:2,app:'api',port:'80'}]},
    validateService:view.validateRouteService.bind(view), $message:view.$message,
  };
  view.list = [];
  await instance.submit();
  assert.equal(view.warnings.length,2);
});
