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
    const canvas = {};
    vm.runInNewContext(overviewCode, {
        exports, AbortController,
        document: { getElementById: () => canvas },
        setTimeout(callback, delay) { timers.add(delay); return delay; },
        clearTimeout(timer) { timers.delete(timer); },
        require(name) {
            if (name === '@/utils/api') return { panelApi: { get } };
            if (name === 'vue') return { markRaw: value => value };
            if (name === 'echarts') return {
                init(dom) {
                    const chart = {
                        dispose() { delete dom.chart; },
                        setOption(option) { this.option = option; },
                    };
                    dom.chart = chart;
                    return chart;
                },
            };
            return {};
        },
    });
    return {
        chartInstances: {}, chartData: {}, dark: { isDark: false }, timers, canvas,
        ...exports.default.methods, unmount: exports.default.beforeUnmount, load: exports.default.methods.loadPVCUsage,
    };
}

test('PVC card shows usage above total capacity like the CPU and memory cards', () => {
    const card = overview.slice(overview.indexOf('id="panelchart3"'), overview.indexOf('<div v-if="gpuIsOpen"'));
    assert.match(card, />存储卷使用率<\/div>/);
    assert.doesNotMatch(card, /<a-button|<button|icon-refresh|@click|刷新/);
    const rows = [...card.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)];
    assert.equal(rows.length, 2);
    assert.match(rows[0][1], />已分配<\/td>\s*<td>{{pvcUsage\.used}}/);
    assert.match(rows[0][0], /:title="pvcUsage\.detail"/);
    assert.match(rows[1][1], />总量<\/td>\s*<td>{{pvcUsage\.total}}/);
    assert.doesNotMatch(card, /估算|已采集容量|已统计卷容量|个 PVC/);
    assert.doesNotMatch(overview, /coveredCapacity|pvcTimer|硬盘分配率/);
});

test('cluster overview requests PVC statistics and uses bytes for its ratio', async () => {
    const Mi = 1024 ** 2;
    let disk = { claimCount: 2, measuredCount: 2, total: 3 * Mi, usage: Mi };
    const vm = overviewFixture(async (url, config) => {
        assert.equal(url, '/metrics/usage/disk');
        assert.equal(config.params.scope, 'pvc');
        assert.equal(config.noAlert, true);
        assert.equal(config.timeout, 10000);
        return { data: { disk } };
    });
    assert.match(overview, /mounted\(\)\s*{[^}]*this\.loadPVCUsage\(\)/);
    assert.equal(overview.match(/this\.loadPVCUsage\(\)/g).length, 1);
    assert.match(source, /panelApi\.get\('\/metrics\/usage\/disk'\)/, '设备管理保留旧接口');
    await vm.load();
    assert.equal(vm.pvcUsage.total, '3 Mi');
    assert.equal(vm.pvcUsage.used, '1 Mi');
    assert.equal(vm.pvcUsage.percent, 33.33);
    assert.equal(vm.pvcUsage.detail, '');
    assert.equal(vm.canvas.chart, vm.chartInstances.panelchart3);
    disk.usage = 0;
    await vm.load();
    assert.equal(vm.pvcUsage.percent, 0);
    disk.usage = 4 * Mi;
    await vm.load();
    assert.equal(vm.pvcUsage.percent, 133.33);
    assert.deepEqual(Array.from(vm.canvas.chart.option.series, item => item.data[0]), [100, 0]);
    disk = { claimCount: 0, measuredCount: 0, total: 0, usage: 0 };
    await vm.load();
    assert.equal(vm.pvcUsage.percent, null);
    assert.equal(vm.pvcUsage.detail, '暂无已绑定 PVC');
});

test('missing PVC measurements, physical disk responses and access errors cannot produce a percentage', async () => {
    let disk = { claimCount: 3, measuredCount: 1, total: 2 ** 30, measuredUsage: 512 * 2 ** 20, usage: null };
    const vm = overviewFixture(async () => {
        if (!disk) throw new Error('forbidden');
        return { data: { disk } };
    });
    await vm.load();
    assert.match(vm.pvcUsage.detail, /用量仅包含有数据的卷/);
    assert.equal(vm.pvcUsage.used, '512 Mi');
    assert.equal(vm.pvcUsage.total, '1 Gi');
    assert.equal(vm.pvcUsage.percent, null);
    disk = { claimCount: 1, measuredCount: 0, total: 2 ** 30, usage: null };
    await vm.load();
    assert.equal(vm.pvcUsage.used, '—');
    assert.equal(vm.pvcUsage.total, '1 Gi');
    assert.equal(vm.pvcUsage.detail, '暂无用量数据');
    disk = { claimCount: 1, measuredCount: 1, total: null, usage: 0 };
    await vm.load();
    assert.equal(vm.pvcUsage.total, '—');
    assert.equal(vm.pvcUsage.used, '0 Gi');
    assert.equal(vm.pvcUsage.percent, null);
    for (disk of [{ total: 20, usage: 1 }, null]) {
        await vm.load();
        assert.equal(vm.pvcUsage.used, '—');
        assert.equal(vm.pvcUsage.total, '—');
        assert.equal(vm.pvcUsage.percent, null);
        assert.equal(vm.timers.size, 0);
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

test('PVC overview only shows completed results and never polls while pending or after completion', async () => {
    const Gi = 1024 ** 3;
    const disk = { claimCount: 3, measuredCount: 0, total: 20 * Gi, refreshing: true };
    let calls = 0;
    const vm = overviewFixture(async () => {
        calls++;
        return { data: { disk } };
    });
    await vm.load();
    assert.equal(vm.pvcUsage.used, '—');
    assert.equal(vm.pvcUsage.detail, '统计未完成，请稍后重新进入概览');
    assert.equal(vm.timers.size, 0);
    assert.equal(calls, 1);
    assert.equal(vm.pvcRequest, null);
    Object.assign(disk, { measuredCount: 1, measuredUsage: Gi, estimatedCount: 2, estimatedUsage: 4 * Gi, refreshing: false });
    await vm.load();
    assert.equal(calls, 2);
    assert.equal(vm.pvcUsage.used, '5 Gi');
    assert.equal(vm.pvcUsage.percent, 25);
    assert.equal(vm.canvas.chart, vm.chartInstances.panelchart3);
    assert.equal(vm.canvas.chart.option.series[0].data[0], 25);
    assert.match(vm.pvcUsage.detail, /实测 1 Gi，Longhorn 估算 4 Gi/);
    assert.match(vm.pvcUsage.detail, /快照/);
    assert.equal(vm.timers.size, 0);
});

test('leaving the overview cancels a pending request without rendering its late result', async () => {
    let finish;
    const vm = overviewFixture(() => new Promise(resolve => { finish = resolve; }));
    const pending = vm.load();
    const { signal } = vm.pvcRequest;
    vm.unmount();
    assert.equal(signal.aborted, true);
    finish({ data: { disk: { claimCount: 1, measuredCount: 1, total: 10, usage: 3 } } });
    await pending;
    assert.equal(vm.canvas.chart, undefined);
    assert.equal(vm.timers.size, 0);
});

test('partial PVC readings show known usage but only complete readings get a percentage', async () => {
    const Gi = 1024 ** 3;
    const disk = { claimCount: 3, measuredCount: 1, total: 10 * Gi, measuredUsage: Gi, coveredCapacity: 4 * Gi };
    const vm = overviewFixture(async () => ({ data: { disk } }));
    await vm.load();
    assert.equal(vm.pvcUsage.percent, null);
    assert.equal(vm.pvcUsage.used, '1 Gi');
    assert.equal(vm.pvcUsage.total, '10 Gi');
    assert.match(vm.pvcUsage.detail, /用量仅包含有数据的卷/);
    disk.refreshing = true;
    await vm.load();
    assert.equal(vm.pvcUsage.percent, null);
    assert.equal(vm.pvcUsage.used, '—');
    assert.equal(vm.pvcUsage.total, '10 Gi');
    assert.equal(vm.timers.size, 0);
    disk.stale = true;
    await vm.load();
    assert.match(vm.pvcUsage.detail, /上次统计结果/);
    assert.equal(vm.pvcUsage.used, '1 Gi');
    assert.equal(vm.pvcUsage.percent, null);
    assert.equal(vm.timers.size, 0);
    disk.stale = false;
    disk.refreshing = false;
    disk.estimatedCount = 1;
    await vm.load();
    assert.equal(vm.pvcUsage.used, '—');
    assert.equal(vm.pvcUsage.percent, null);
    disk.estimatedUsage = 0;
    await vm.load();
    assert.equal(vm.pvcUsage.used, '1 Gi');
    assert.equal(vm.pvcUsage.percent, null);
    Object.assign(disk, { estimatedCount: 2, estimatedUsage: 2 * Gi });
    await vm.load();
    assert.equal(vm.pvcUsage.used, '3 Gi');
    assert.equal(vm.pvcUsage.percent, 30);
    assert.doesNotMatch(vm.pvcUsage.detail, /仅包含/);
    Object.assign(disk, { measuredCount: 0, estimatedCount: 3, estimatedUsage: 0 });
    await vm.load();
    assert.equal(vm.pvcUsage.percent, 0);
    assert.equal(vm.pvcUsage.used, '0 Gi');
});
