const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
function load(name) {
  const filename = path.resolve(__dirname, '../src/utils', name);
  const source = fs.readFileSync(filename, 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, URLSearchParams, window: { location: { origin: 'https://panel.test' } }, require(name) { return load(name + '.js'); } });
  return exports;
}
const { normalizeWujieSystemProps: normalize, MICROAPP_OIDC_ENDPOINT, loadWujieSystemProps, createWujieProps } = load('wujie-system-props.js');
const { appendWujieProxyRequestQuery: appendQuery } = load('wujie-proxy-request.ts');
const copy = value => JSON.parse(JSON.stringify(value));
test('old response adds grouped cloud information while keeping every legacy field', () => {
  const old = { group: 'child', appgroup: 'child', cloud_uid: '12', openid: 'cloud-id', nickname: '云端用户', access_token: 'test-token', cloud_accesstoken: 'test-cloud-token' };
  const snapshot = copy(old);
  const props = normalize(old, 'parent');
  assert.deepEqual(copy(props.cloud_userinfo), { uid: '12', openid: 'cloud-id', nickname: '云端用户' });
  for (const name of ['cloud_uid', 'openid', 'nickname', 'access_token', 'cloud_accesstoken']) assert.equal(props[name], old[name]);
  assert.equal(props.group, 'parent');
  assert.equal(props.appgroup, 'parent');
  assert.deepEqual(old, snapshot);
  assert.equal(props.oidc_endpoint, MICROAPP_OIDC_ENDPOINT);
});
test('new cloud information keeps its types and explicit empty values', () => {
  const props = normalize({ cloud_uid: 'old', openid: 'old', nickname: 'old', cloud_userinfo: { uid: 0, openid: '', nickname: '新用户' }, oidc_endpoint: 'https://untrusted.test' });
  assert.deepEqual(copy(props.cloud_userinfo), { uid: 0, openid: '', nickname: '新用户' });
  assert.equal(props.cloud_uid, 'old');
  assert.equal(props.oidc_endpoint, 'http://w7panel-offline.default.svc.cluster.local:8000/panel-api/v1/oidc/.well-known/openid-configuration');
  assert.deepEqual(copy(normalize(null).cloud_userinfo), { uid: '', openid: '', nickname: '' });
});
test('iframe query resolves new and legacy variables and encodes cloud information as JSON', () => {
  const url = appendQuery('https://app.test/start?keep=yes#/home', {
    group: 'parent',
    frontProps: { cloud_uid: 'u&1', openid: 'o#1', nickname: '用户 & 名称' },
    query: { group: '${system.group}', appgroup: '${system.appgroup}', openid: '${system.openid}', cloud_uid: '${system.cloud_uid}', user: '${system.cloud_userinfo}', oidc: '${system.oidc_endpoint}' },
  });
  const parsed = new URL(url);
  assert.equal(parsed.hash, '#/home');
  assert.equal(parsed.searchParams.get('keep'), 'yes');
  assert.equal(parsed.searchParams.get('group'), 'parent');
  assert.equal(parsed.searchParams.get('appgroup'), 'parent');
  assert.equal(parsed.searchParams.get('openid'), 'o#1');
  assert.equal(parsed.searchParams.get('cloud_uid'), 'u&1');
  assert.deepEqual(JSON.parse(parsed.searchParams.get('user')), { uid: 'u&1', openid: 'o#1', nickname: '用户 & 名称' });
  assert.equal(parsed.searchParams.get('oidc'), MICROAPP_OIDC_ENDPOINT);
});

test('legacy group remains unchanged when no runtime group override is provided', () => {
  const props = normalize({ appgroup: 'parent', group: 'legacy-group' });
  assert.equal(props.appgroup, 'parent');
  assert.equal(props.group, 'legacy-group');
});

test('shared loader selects scoped or global frontprops and preserves failure policies', async () => {
  const calls = [];
  const api = { async get(...args) { calls.push(args); return { data: { cloud_uid: '12', openid: 'id' } }; } };
  const system = await loadWujieSystemProps(api, { name: 'child', namespace: 'tenant', appgroup: 'parent' });
  assert.equal(calls[0][0], '/microapp/child/frontprops');
  assert.deepEqual(copy(calls[0][1]), { noAlert: true, params: { namespace: 'tenant' } });
  assert.equal(system.group, 'parent');
  await loadWujieSystemProps(api);
  assert.equal(calls[1][0], '/microapp/global-frontprops');
  assert.deepEqual(copy(calls[1][1]), { noAlert: true });
  const failure = new Error('offline');
  const failedApi = { async get() { throw failure; } };
  assert.equal((await loadWujieSystemProps(failedApi, { appgroup: 'parent' })).appgroup, 'parent');
  await assert.rejects(loadWujieSystemProps(failedApi, { ignoreError: false }), error => error === failure);
});
test('shared initialization resolves aliases, preserves custom props and does not mutate configuration', () => {
  const system = normalize({ cloud_uid: '12', openid: 'id', nickname: '昵称', is_sub_cluster: true }, 'parent');
  const custom = {
    namespace: 'tenant',
    releaseName: 'legacy-release',
    access_token: 'configured-value',
    frontend_props: { user: '${system.cloud_userinfo}', oldUser: '${system.openid}', groupAlias: '${system.appgroup}', missing: '${system.unknown}', custom: 'keep' },
    handles: { ready() {} },
  };
  const snapshot = JSON.stringify(custom);
  const props = createWujieProps(system, custom);
  assert.equal(props.namespace, 'tenant');
  assert.equal(props.groupName, 'parent');
  assert.equal(props.releaseName, undefined);
  assert.equal(props.handles, custom.handles);
  assert.equal(props.frontend_props.custom, 'keep');
  assert.equal(props.frontend_props.oldUser, 'id');
  assert.equal(props.frontend_props.groupAlias, 'parent');
  assert.equal(props.frontend_props.missing, '${system.unknown}');
  assert.deepEqual(copy(props.frontend_props.user), { uid: '12', openid: 'id', nickname: '昵称' });
  assert.equal(props.frontend_props.cloud_userinfo, props.cloud_userinfo);
  assert.equal(props.is_sub_cluster, true);
  assert.equal(JSON.stringify(custom), snapshot);
});
test('market keeps system credentials in frontend_props', () => {
  const props = createWujieProps({ access_token: 'token', openid: 'id' }, { frontend_props: { cloud_account_bound: true } }, { frontendOnly: true });
  assert.equal(props.access_token, undefined);
  assert.equal(props.openid, undefined);
  assert.equal(props.frontend_props.access_token, 'token');
  assert.equal(props.frontend_props.openid, 'id');
  assert.equal(props.frontend_props.cloud_account_bound, true);
});

test('explicit runtime context retains priority while normalized aliases remain consistent', () => {
  const props = createWujieProps(normalize({ namespace: 'server', cloud_uid: '12' }, 'parent'), {
    namespace: 'config', frontend_props: { alias: '${system.appgroup}', keep: 'config' },
  }, { overrides: { namespace: 'runtime', group: 'wrong', oidc_endpoint: 'wrong', frontend_props: { keep: 'runtime' } } });
  assert.equal(props.namespace, 'runtime');
  assert.equal(props.group, 'parent');
  assert.equal(props.oidc_endpoint, MICROAPP_OIDC_ENDPOINT);
  assert.equal(props.frontend_props.keep, 'runtime');
  assert.equal(props.frontend_props.alias, 'parent');
});
