const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(relativePath, imports) {
    const filename = path.resolve(__dirname, '..', relativePath);
    const text = fs.readFileSync(filename, 'utf8');
    const code = ts.transpileModule(filename.endsWith('.vue') ? text.match(/<script>([\s\S]*?)<\/script>/)[1] : text, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const exports = {};
    vm.runInNewContext(code, { exports, require: name => imports[name] || {} }, { filename });
    return exports;
}

function harness({ failFirstPatch = false } = {}) {
    const calls = [];
    const namespace = 'tenant';
    const registry = { name: 'oldname', domain: 'alias.upstream.test', type: 'dns', protocol: 'HTTPS', port: 443,
        sni: 'upstream.test', mcpServerBaseUrl: '/keep' };
    const proxy = { metadata: { name: 'legacy', resourceVersion: '1' }, spec: { registries: [registry] } };
    const ingress = { metadata: { name: 'external', namespace, annotations: { 'higress.io/destination': 'oldname.dns' } } };
    const unrelated = { metadata: { name: 'unrelated', namespace, annotations: { 'higress.io/destination': 'oldname.static' } } };
    const collection = '/apis/w7panel.com/v1alpha1/namespaces/tenant/rvproxies';
    const k8sproxy = Object.fromEntries(['get', 'post', 'put', 'patch', 'delete'].map(method => [method, async (url, payload) => {
        calls.push({method, url, payload});
        if (method === 'patch' && failFirstPatch) {
            failFirstPatch = false;
            throw new Error('interrupted ingress update');
        }
        if (method === 'put') return {data: {...payload, metadata: {...payload.metadata, resourceVersion: '2'}}};
        return { data: { items: url.includes('/ingresses') ? [ingress, unrelated] : [proxy] } };
    }]));
    const imports = {
        '@/utils/api': { k8sproxy },
        '@/store': { useLoadingStore: () => ({}) },
        '@/utils/wildcard-ssl': { isAutoSslIssuer: () => false },
    };
    const api = load('src/api/rvproxy.ts', imports);
    const component = load('src/views/app/rvproxy/rvproxy.vue', { ...imports, '@/api/rvproxy': api }).default;
    const page = Object.assign(component.data(), component.methods, {
        namespaceActive: namespace, data: [proxy], getWhiteList: async () => {}, $message: { success() {}, error() {} },
    });
    return { calls, page, proxy, ingress, unrelated, registry, collection, api };
}

test('edit keeps a migrated identifier and explicit SNI unless changed', async () => {
    const { calls, page, proxy, collection } = harness();
    await page.openForm({ name: proxy.metadata.name, sr: proxy.spec.registries });
    await page.submit();
    const write = calls.find(call => call.method === 'put');
    assert.equal(write.url, `${collection}/legacy`);
    assert.equal(write.payload.spec.registries[0].name, 'oldname');
    assert.equal(write.payload.spec.registries[0].sni, 'upstream.test');
    assert(!calls.some(call => call.method === 'patch'));
});

test('creation sends a RvProxy with an optional SNI override', async () => {
    const { calls, page, collection } = harness();
    await page.openForm();
    Object.assign(page.form.form[0], { protocol: 'HTTPS', sni: ' upstream.test ', domains: [{value: 'alias.upstream.test'}] });
    await page.submit();
    const write = calls.find(call => call.method === 'post');
    assert.equal(write.url, collection);
    assert.equal(write.payload.kind, 'RvProxy');
    assert.equal(write.payload.spec.registries[0].sni, 'upstream.test');
});

test('retry keeps the old route association and the new resource version', async () => {
    const { calls, page, proxy } = harness({ failFirstPatch: true });
    await page.openForm({ name: proxy.metadata.name, sr: proxy.spec.registries });
    page.form.form[0].beforename = 'renamed';
    await assert.rejects(page.submit(), /interrupted ingress update/);
    await page.submit();
    const writes = calls.filter(call => call.method === 'put' || call.method === 'patch');
    assert.deepEqual(writes.map(call => call.method), ['put', 'patch', 'put', 'patch']);
    assert.equal(writes[2].payload.metadata.resourceVersion, '2');
    assert.equal(writes[2].payload.spec.registries[0].mcpServerBaseUrl, '/keep');
    assert.equal(writes[3].payload.metadata.annotations['higress.io/destination'], 'renamed.dns');
});

test('delete leaves differently typed and shared associations intact', async () => {
    const { calls, page, proxy, collection } = harness();
    page.data.push({ metadata: {name: 'shared'}, spec: proxy.spec });
    await page.toDelete({ name: proxy.metadata.name, sr: proxy.spec.registries });
    assert.deepEqual(calls.filter(call => call.method === 'delete').map(call => call.url), [`${collection}/legacy`]);
    calls.length = 0;
    page.data = [proxy];
    await page.toDelete({ name: proxy.metadata.name, sr: proxy.spec.registries });
    assert.deepEqual(calls.filter(call => call.method === 'delete').map(call => call.url), [
        '/apis/networking.k8s.io/v1/namespaces/tenant/ingresses/external', `${collection}/legacy`,
    ]);
});
