const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const filename = path.resolve(__dirname, '../src/views/storage/disk.vue');
const source = fs.readFileSync(filename, 'utf8');
const script = source.match(/<script>([\s\S]*?)<\/script>/)[1];
const code = ts.transpileModule(script, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

for (const mode of ['cluster', 'tenant']) {
    test(`${mode} storage rows wait for both class and processed data`, async () => {
        const exports = {};
        vm.runInNewContext(code, {
            exports,
            require(name) {
                if (name === '@/utils/auth') return { getUserInfo: () => ({ 'w7.cc/user-mode': mode }), getPermission: () => [] };
                if (name === '@/store') return { useNamespaceStore: () => ({ namespace: 'tenant' }) };
                return {};
            },
        }, { filename });
        const component = exports.default;
        let finishClasses, finishData, dataStarted = false;
        const classes = new Promise(resolve => { finishClasses = resolve; });
        const data = new Promise(resolve => { finishData = resolve; });
        const state = Object.assign(component.data(), {
            testLonghornSystem() {},
            getStorageClasses() { return classes; },
            getResource() { dataStarted = true; return data; },
            getList() { dataStarted = true; return data; },
        });

        component.created.call(state);
        assert.equal(state.storageLoading, true);
        assert.equal(dataStarted, false);
        finishClasses();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(dataStarted, true);
        assert.equal(state.storageLoading, true);
        finishData();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(state.storageLoading, false);
    });
}

const overview = fs.readFileSync(path.resolve(__dirname, '../src/views/cluster/overview/panel.vue'), 'utf8');
const overviewCode = ts.transpileModule(overview.match(/<script>([\s\S]*?)<\/script>/)[1], {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

function overviewFixture(get) {
    const exports = {};
    const timers = new Set();
    vm.runInNewContext(overviewCode, {
        exports, AbortController,
        setTimeout(callback, delay) { timers.add(delay); return delay; },
        clearTimeout(timer) { timers.delete(timer); },
        require: name => name === '@/utils/api' ? { panelApi: { get } } : {},
    });
    return { chartInstances: {}, timers, unmount: exports.default.beforeUnmount, load: exports.default.methods.loadPVCUsage, createChart(chart) { this.chart = chart; } };
}

test('cluster overview requests PVC statistics and uses bytes for its ratio', async () => {
    const Mi = 1024 ** 2;
    let disk = { claimCount: 2, measuredCount: 2, total: 3 * Mi, usage: Mi };
    const vm = overviewFixture(async (url, config) => {
        assert.equal(url, '/metrics/usage/disk');
        assert.equal(config.params.scope, 'pvc');
        assert.equal(config.noAlert, true);
        return { data: { disk } };
    });
    assert.match(overview, /this\.loadPVCUsage\(\)/);
    assert.match(overview, /存储卷使用率/);
    assert.doesNotMatch(overview, /个已绑定 PVC|个估算卷|个 PVC/);
    assert.match(overview, /<tr v-if="pvcUsage\.note">/);
    assert.doesNotMatch(overview, /硬盘分配率/);
    assert.match(source, /panelApi\.get\('\/metrics\/usage\/disk'\)/, '设备管理保留旧接口');
    await vm.load();
    assert.equal(vm.pvcUsage.total, '3 Mi');
    assert.equal(vm.pvcUsage.used, '1 Mi');
    assert.equal(vm.pvcUsage.percent, 33.33);
    assert.equal(vm.pvcUsage.note, '');
    assert.equal(vm.chart.dom, 'panelchart3');
    disk.usage = 0;
    await vm.load();
    assert.equal(vm.pvcUsage.percent, 0);
    disk.usage = 4 * Mi;
    await vm.load();
    assert.equal(vm.pvcUsage.percent, 133.33);
    assert.deepEqual(Array.from(vm.chart.list, item => item.value), [100, 0]);
    disk = { claimCount: 0, measuredCount: 0, total: 0, usage: 0 };
    await vm.load();
    assert.equal(vm.pvcUsage.percent, null);
    assert.equal(vm.pvcUsage.note, '暂无已绑定 PVC');
});

test('missing PVC measurements, physical disk responses and access errors cannot produce a percentage', async () => {
    let disk = { claimCount: 3, measuredCount: 1, total: 2 ** 30, measuredUsage: 512 * 2 ** 20, usage: null };
    const vm = overviewFixture(async () => {
        if (!disk) throw new Error('forbidden');
        return { data: { disk } };
    });
    await vm.load();
    assert.equal(vm.pvcUsage.note, '');
    assert.equal(vm.pvcUsage.used, '512 Mi');
    assert.equal(vm.pvcUsage.total, '1 Gi');
    assert.equal(vm.pvcUsage.percent, null);
    disk = { claimCount: 1, measuredCount: 0, total: 2 ** 30, usage: null };
    await vm.load();
    assert.equal(vm.pvcUsage.used, '—');
    assert.equal(vm.pvcUsage.total, '1 Gi');
    for (disk of [{ total: 20, usage: 1 }, null]) {
        await vm.load();
        assert.equal(vm.pvcUsage.used, '—');
        assert.equal(vm.pvcUsage.total, '—');
        assert.equal(vm.pvcUsage.percent, null);
    }
});

test('a late overview response cannot replace the current PVC reading', async () => {
    let finish;
    const vm = overviewFixture(async () => {
        if (!finish) return new Promise(resolve => { finish = resolve; });
        return { data: { disk: { claimCount: 1, measuredCount: 1, total: 100, usage: 20 } } };
    });
    const old = vm.load();
    await vm.load();
    finish({ data: { disk: { total: 100, usage: 80, claimCount: 1, measuredCount: 1 } } });
    await old;
    assert.equal(vm.pvcUsage.percent, 20);
});

test('PVC overview refreshes a pending scan and separates measured bytes from Longhorn estimates', async () => {
    const Gi = 1024 ** 3;
    const disk = { claimCount: 3, measuredCount: 0, total: 20 * Gi, refreshing: true };
    const vm = overviewFixture(async () => ({ data: { disk } }));
    await vm.load();
    assert.equal(vm.pvcUsage.used, '—');
    assert.equal(vm.pvcUsage.note, '正在采集 PVC 用量');
    assert.deepEqual([...vm.timers], [2000]);
    Object.assign(disk, { measuredCount: 1, measuredUsage: Gi, estimatedCount: 2, estimatedUsage: 4 * Gi, refreshing: false });
    await vm.load();
    assert.equal(vm.pvcUsage.used, '5 Gi');
    assert.equal(vm.pvcUsage.percent, 25);
    assert.equal(vm.pvcUsage.estimated, 2);
    assert.equal(vm.pvcUsage.note, '');
    assert.match(vm.pvcUsage.detail, /实测 1 Gi，Longhorn 估算 4 Gi/);
    assert.match(vm.pvcUsage.detail, /快照/);
    assert.equal(vm.pvcUsage.partial, false);
    assert.deepEqual([...vm.timers], [60000]);
    vm.unmount();
    assert.equal(vm.timers.size, 0);
    assert.equal(vm.pvcRequest.signal.aborted, true);
});

test('partial PVC percentage uses only the matching covered capacity and never counts missing bytes as zero', async () => {
    const Gi = 1024 ** 3;
    const disk = { claimCount: 3, measuredCount: 1, total: 10 * Gi, measuredUsage: Gi, coveredCapacity: 4 * Gi };
    const vm = overviewFixture(async () => ({ data: { disk } }));
    await vm.load();
    assert.equal(vm.pvcUsage.percent, 25);
    assert.equal(vm.pvcUsage.covered, '4 Gi');
    assert.equal(vm.pvcUsage.total, '10 Gi');
    assert.equal(vm.pvcUsage.note, '');
    disk.refreshing = true;
    await vm.load();
    assert.equal(vm.pvcUsage.note, '更新中');
    disk.refreshing = false;
    assert.match(overview, /已采集卷使用率/);
    disk.estimatedCount = 1;
    await vm.load();
    assert.equal(vm.pvcUsage.percent, null);
    disk.estimatedUsage = 0;
    await vm.load();
    assert.equal(vm.pvcUsage.percent, 25);
    disk.coveredCapacity = 12 * Gi;
    await vm.load();
    assert.equal(vm.pvcUsage.percent, null);
    Object.assign(disk, { measuredCount: 0, estimatedCount: 3, estimatedUsage: 0 });
    await vm.load();
    assert.equal(vm.pvcUsage.percent, 0);
    assert.equal(vm.pvcUsage.used, '0 Gi');
});
