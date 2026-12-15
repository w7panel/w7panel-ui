const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function responseErrorHandler(getResult) {
    const calls = { gets: [], retries: [], notices: [] };
    const axios = config => {
        calls.retries.push(config);
        return Promise.resolve({ data: { ok: true } });
    };
    axios.defaults = {};
    axios.get = (url, config) => {
        calls.gets.push({ url, config });
        return typeof getResult === 'function' ? getResult() : Promise.resolve(getResult);
    };
    axios.interceptors = {
        request: { use() {} },
        response: { use(_success, failure) { calls.onError = failure; } },
    };
    const source = fs.readFileSync(path.join(__dirname, '../src/api/interceptor.ts'), 'utf8');
    const compiled = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText;
    const imports = {
        axios,
        '@arco-design/web-vue': { Notification: { error: value => calls.notices.push(value) } },
        '@/store': { useLoadingStore: () => ({ loading: false }) },
        '@/utils/auth': { getToken: () => 'panel-token' },
        '@/router': { currentRoute: { value: {} } },
        '@/utils/app-install-notice': { showRepoHtmlNotice: () => false },
    };
    vm.runInNewContext(compiled, {
        require: id => imports[id],
        module: { exports: {} },
        exports: {},
        window: { location: { origin: 'http://panel.test' } },
        console,
    });
    return calls;
}

function conflict(overrides = {}) {
    return {
        response: { status: 409 },
        config: {
            method: 'put',
            url: '/k8s-proxy/api/v1/namespaces/default/configmaps/demo',
            data: JSON.stringify({ metadata: { name: 'demo', resourceVersion: 'old' }, data: { key: 'value' } }),
            params: { local: 1 },
            customToken: 'cluster-token',
            headers: { Authorization: 'Bearer panel-token' },
            noAlert: true,
            ...overrides,
        },
    };
}

test('409 PUT fetches the current version and retries once with the original data', async () => {
    const calls = responseErrorHandler({ data: { metadata: { resourceVersion: 'new' } } });
    const result = await calls.onError(conflict());
    assert.equal(result.data.ok, true);
    assert.equal(calls.gets.length, 1);
    assert.equal(calls.gets[0].url, '/k8s-proxy/api/v1/namespaces/default/configmaps/demo');
    assert.deepEqual({ ...calls.gets[0].config.params }, { local: 1 });
    assert.equal(calls.gets[0].config.customToken, 'cluster-token');
    assert.equal(calls.gets[0].config.noAlert, true);
    assert.equal(calls.retries.length, 1);
    assert.equal(calls.retries[0]._conflictRetried, true);
    assert.deepEqual(JSON.parse(calls.retries[0].data), {
        metadata: { name: 'demo', resourceVersion: 'new' },
        data: { key: 'value' },
    });
});

test('GET failure keeps the original 409', async () => {
    const calls = responseErrorHandler(() => Promise.reject(new Error('GET failed')));
    const original = conflict();
    await assert.rejects(calls.onError(original), error => error === original);
    assert.equal(calls.retries.length, 0);
});

test('missing current version keeps the original 409', async () => {
    const calls = responseErrorHandler({ data: { metadata: {} } });
    const original = conflict();
    await assert.rejects(calls.onError(original), error => error === original);
    assert.equal(calls.retries.length, 0);
});

test('skips a second conflict, PATCH, and PUT without a version', async () => {
    for (const overrides of [
        { _conflictRetried: true },
        { method: 'patch' },
        { data: JSON.stringify({ metadata: { name: 'demo' } }) },
        { url: '/panel-api/v1/settings' },
    ]) {
        const calls = responseErrorHandler({ data: { metadata: { resourceVersion: 'new' } } });
        const original = conflict(overrides);
        await assert.rejects(calls.onError(original), error => error === original);
        assert.equal(calls.gets.length, 0);
        assert.equal(calls.retries.length, 0);
    }
});
