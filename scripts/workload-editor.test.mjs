import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, compileScript } from 'vue/compiler-sfc';
import ts from 'typescript';
import * as Vue from 'vue';
import { Tabs, TabPane } from '@arco-design/web-vue';
import { applyTemplateAppEdit } from '../src/utils/template-app-edit.mjs';
import { quantity } from '../src/utils/resource-quota.mjs';
import {
    applyPodResources, containerResources, gpuForm, mergeRow, resourceError,
    resourceForm, resourceRows, resourceSummary, resourceUnitLabel,
} from '../src/utils/workload-resources.mjs';
import { schedulingPatch, schedulingSummary, toleratesCordon } from '../src/utils/workload-scheduling.mjs';

const up = 'kubernetes.io/egress-bandwidth';
const down = 'kubernetes.io/ingress-bandwidth';
const disk = 'sysrunc.io/rootfs-disk-size';
const required = 'requiredDuringSchedulingIgnoredDuringExecution';

test('CPU units use Chinese labels in the selector and summary while YAML retains Kubernetes quantities', () => {
    const container = resourceForm({ requests: { cpu: '250m' }, limits: { cpu: '500m' } });
    const [cpu] = resourceRows(container);
    assert.deepEqual(cpu.units.map(resourceUnitLabel), ['核', '毫核']);
    assert.equal(resourceSummary(container)[0].text, 'requests 250 毫核 / limits 500 毫核');
    assert.equal(containerResources(container).limits.cpu, '500m');
    const pod = resourceForm(null, { [disk]: '10Gi' });
    assert.deepEqual(resourceRows(pod).map(row => row.placeholder || row.label), ['CPU核数', '内存大小', '带宽', '系统盘大小']);
    mergeRow(pod, cpu, '1');
    assert.equal(resourceSummary(pod)[0].text, '1 核');
    pod.cpuDw = 'm';
    mergeRow(pod, cpu, '750');
    assert.equal(resourceSummary(pod)[0].text, '750 毫核');
    const template = { spec: {} };
    applyPodResources(template, pod);
    assert.deepEqual(template.spec.resources, { requests: { cpu: '750m' }, limits: { cpu: '750m' } });
    assert.equal(resourceSummary(pod)[3].text, '10 Gi');
});

test('container and Pod capacity selectors offer only Gi and Mi and retain legacy quantities', () => {
    for (const raw of ['1G', '512M', '1024Ki', '1Ti', '536870912']) {
        const resources = { requests: { memory: raw }, limits: { memory: '2Ti' } };
        const container = resourceForm(resources);
        const pod = resourceForm(resources, { [disk]: raw });
        for (const form of [container, pod]) {
            assert.deepEqual(resourceRows(form).find(row => row.key === 'memory').units, ['Gi', 'Mi']);
            const saved = containerResources(form);
            assert.equal(quantity(saved.requests.memory), quantity(raw));
            assert.equal(quantity(saved.limits.memory), quantity('2Ti'));
        }
        assert.deepEqual(resourceRows(pod).find(row => row.key === 'disk').units, ['Gi', 'Mi']);
        const template = { spec: {}, metadata: { annotations: {} } };
        applyPodResources(template, pod);
        assert.equal(quantity(template.metadata.annotations[disk]), quantity(raw));
    }
});

test('new Pod limits start merged and omit undeclared resources and disk', () => {
    const template = { spec: {} };
    const form = resourceForm(null, {});
    assert.equal(form.merged, true);
    assert.deepEqual(resourceRows(form).map(row => row.label), ['CPU', '内存', '带宽']);
    applyPodResources(template, form);
    assert.deepEqual(template, { spec: {} });
    resourceRows(form).forEach((row, i) => mergeRow(form, row, ['1', '2', '30'][i]));
    applyPodResources(template, form);
    assert.deepEqual(template.spec.resources.requests, { cpu: '1', memory: '2Gi' });
    assert.deepEqual(template.spec.resources.limits, template.spec.resources.requests);
    assert.deepEqual(template.metadata.annotations, { [up]: '30M', [down]: '30M' });
});

test('different CPU and memory units are converted for editing while untouched YAML survives a save', () => {
    const original = {
        spec: { resources: { limits: { cpu: '2', memory: '1Gi', custom: '8' }, requests: { cpu: '250m', memory: '128Mi' } } },
        metadata: { annotations: { [up]: '1G', [down]: '20M', [disk]: '4Gi', custom: 'keep' } },
    };
    const form = resourceForm(original.spec.resources, original.metadata.annotations);
    assert.equal(form.merged, false);
    assert.deepEqual([form.cpuRequest, form.cpu, form.cpuDw], ['250', '2000', 'm']);
    assert.deepEqual([form.memoryRequest, form.memory, form.memoryDw], ['128', '1024', 'Mi']);
    assert.deepEqual([form.up, form.down, form.upDw], ['1000', '20', 'Mbps']);
    const baseline = structuredClone(original);
    applyPodResources(baseline, form);
    form.cpuRequest = '500';
    form.down = '';
    form.disk = '10';
    const edited = structuredClone(original);
    applyPodResources(edited, form);
    const result = applyTemplateAppEdit(original, baseline, edited);
    assert.deepEqual(result.spec.resources.limits, original.spec.resources.limits);
    assert.deepEqual(result.spec.resources.requests, { cpu: '500m', memory: '128Mi' });
    assert.deepEqual(result.metadata.annotations, { [up]: '1G', [disk]: '10Gi', custom: 'keep' });
});

test('bandwidth alone can split the Pod editor and re-merging uses upload and compute limits', () => {
    const form = resourceForm({ limits: { cpu: '2' } }, { [up]: '8M', [down]: '4M' });
    assert.equal(form.merged, false);
    assert.match(resourceSummary(form)[2].text, /上行 8 Mbps \/ 下行 4 Mbps/);
    for (const row of resourceRows(form)) mergeRow(form, row);
    assert.equal(form.cpuRequest, '2');
    assert.equal(form.down, '8');
    assert.equal(resourceForm({ requests: { cpu: '1000m' }, limits: { cpu: '1' } }, { [up]: '2M', [down]: '2M' }).merged, true);
});

test('container requests, GPU and limits coexist without Pod annotations or implicit zeroes', () => {
    const form = {
        ...resourceForm({ requests: { memory: '256Mi' }, limits: { 'nvidia.com/gpu': '1' } }),
        ...gpuForm({ limits: { 'nvidia.com/gpu': '1', 'nvidia.com/gpumem': '2k' } }),
    };
    assert.deepEqual(resourceRows(form).map(row => row.label), ['CPU', '内存']);
    assert.equal(form.gpuEnabled, true);
    assert.equal(form.gpuVm, '2000');
    mergeRow(form, resourceRows(form)[0], '0.5');
    const { requests, limits } = containerResources(form);
    assert.equal(limits.memory, undefined);
    assert.equal(requests.memory, '256Mi');
    assert.equal(requests.cpu, '0.5');
    assert.deepEqual(requests, { ...limits, memory: '256Mi' });
    assert.equal(limits['nvidia.com/gpu'], '1');
    form.gpuEnabled = false;
    assert.deepEqual(containerResources(form, true), { limits: { cpu: '0.5' }, requests: {} });
});

test('resource validation accepts zero and rejects negative or inverted pairs', () => {
    const form = resourceForm({ requests: { cpu: '0' }, limits: { cpu: '1' } }, {});
    assert.equal(resourceError(form), '');
    form.cpuRequest = '2';
    assert.match(resourceError(form), /CPU.*requests/);
    form.cpu = '';
    form.down = '-2';
    assert.match(resourceError(form), /带宽/);
});

test('scheduling patch clears the last expression and preserves unrelated rules', () => {
    const other = { key: 'team', value: 'x', operator: 'Equal' };
    const spec = {
        tolerations: [other], affinity: { podAffinity: {}, nodeAffinity: {
            [required]: { nodeSelectorTerms: [{ matchExpressions: [{ key: 'pool', operator: 'In', values: ['a','b'] }] }] },
        } },
    };
    const data = { metadata: { resourceVersion: '42' }, spec: { template: { spec } } };
    assert.match(schedulingSummary(spec), /pool=a、b/);
    assert.equal(schedulingPatch(data, spec.affinity, false), null);
    const patch = schedulingPatch(data, {}, true);
    assert.deepEqual(patch.metadata, data.metadata);
    assert.deepEqual(patch.spec.template.spec.affinity, { nodeAffinity: { [required]: null } });
    assert.equal(toleratesCordon(patch.spec.template.spec), true);
    assert.deepEqual(patch.spec.template.spec.tolerations[0], other);
    assert.deepEqual(spec.tolerations, [other]);
    spec.tolerations = patch.spec.template.spec.tolerations;
    assert.deepEqual(schedulingPatch(data, spec.affinity, false).spec.template.spec, { tolerations: [other] });
});

test('a GPU runtime does not enable unrelated containers when only the init container uses GPU', () => {
    const resources = { limits: { 'nvidia.com/gpu': '1' } };
    const pod = { runtimeClassName: 'nvidia', containers: [{}], initContainers: [{ resources }] };
    assert.equal(gpuForm(undefined, pod).gpuEnabled, false);
    assert.equal(gpuForm(resources, pod).gpuEnabled, true);
    assert.equal(gpuForm(undefined, { runtimeClassName: 'nvidia' }).gpuEnabled, true);
});

function detailPage(file, imports) {
    const { descriptor } = parse(readFileSync(new URL('../src/views/app/pages/' + file, import.meta.url), 'utf8'));
    const { content } = compileScript(descriptor, { id: file, inlineTemplate: true });
    const code = ts.transpileModule(content, { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
    } }).outputText;
    const exports = {};
    new Function('require', 'exports', code)(name => name === 'vue' ? Vue : imports[name] || {}, exports);
    return exports.default;
}

// Mount the actual tab components in memory and exercise their click handlers.
const node = (text = '') => ({ text, children: [] });
const renderer = Vue.createRenderer({
    createElement: () => node(), createText: node, createComment: () => node(),
    patchProp(el, prop, prev, value) { el[prop] = value; },
    setText(el, text) { el.text = text; }, setElementText(el, text) { el.text = text; },
    insert(el, parent, anchor) {
        el.parent = parent;
        parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, el);
    },
    remove(el) { el.parent.children.splice(el.parent.children.indexOf(el), 1); },
    parentNode: el => el.parent,
    nextSibling: el => el.parent.children[el.parent.children.indexOf(el) + 1],
});
const textOf = el => el.text + el.children.map(textOf).join('');
const nodes = el => [el, ...el.children.flatMap(nodes)];
const flush = () => new Promise(resolve => setImmediate(resolve));

function mountDetail(loadDetailInstallRows) {
    const detail = detailPage('detail-env.vue', {
        '@/utils/app-overview.mjs': { loadAppInstallation: async () => null, loadDetailInstallRows },
        './config-value.vue': { default: detailPage('config-value.vue', { '@vueuse/core': { useClipboard: () => ({}) } }) },
    });
    const data = Vue.shallowRef({ metadata: { name: 'web' } });
    const root = node();
    const app = renderer.createApp(() => Vue.h(detail, { data: data.value }, () => 'Volumes + Containers'));
    app.component('a-tabs', Tabs).component('a-tab-pane', TabPane);
    for (const tag of ['a-spin', 'a-popover', 'icon-question-circle', 'icon-eye', 'icon-eye-invisible', 'a-button',
        'a-textarea', 'a-input-password', 'a-input', 'icon-copy']) {
        app.component(tag, { render: () => Vue.h('button') });
    }
    app.mount(root);
    return { data, app, text: () => textOf(root), click: async title => {
        const el = nodes(root).find(el => el.onClick && (textOf(el) === title || el['aria-label'] === title));
        assert.ok(el, 'Missing control: ' + title);
        el.onClick({});
        await Vue.nextTick();
    } };
}

test('workload configuration opens first, masks secrets on tab changes and leaves volumes accessible', async () => {
    const { app, text, click } = mountDetail(async () => [
        { title: '端口', value: '6379' },
        { title: '密码', value: '••••••', readSecret: () => 'secret' },
    ]);
    await flush();
    assert.match(text(), /安装配置容器配置端口\s*6379密码\s*••••••$/);
    await click('显示密码 密码');
    assert.match(text(), /密码\s*secret/);
    await click('容器配置');
    assert.equal(text(), '安装配置容器配置Volumes + Containers');
    await click('安装配置');
    assert.match(text(), /密码\s*••••••/);
    app.unmount();
});

test('installation settings display inline SSL and grouped storage without exposing a secret', async () => {
    const { app, text } = mountDetail(async () => [
        {title:'域名',value:'demo.test',autoSSL:false},
        {title:'接口域名',value:'api.test',autoSSL:true},
        {title:'存储设备',parts:[{title:'存储类',value:'local'},{title:'容量',value:'20Gi'}]},
        {title:'资源配置',parts:[{title:'密钥',value:'••••••',readSecret:()=>'secret'}]},
    ]);
    await flush();
    assert.match(text(), /域名demo.test自动 SSL 关闭接口域名api.test自动 SSL 开启/);
    assert.match(text(), /存储设备存储类local容量20Gi资源配置密钥••••••/);
    assert.doesNotMatch(text(), /secret/);
    app.unmount();
});

test('refreshing resources keeps the selected tab, switching workloads opens installation settings', async () => {
    const { app, text, click, data } = mountDetail(async workload => [{ title: '服务名', value: workload.metadata.name }]);
    await flush();
    await click('容器配置');
    data.value = { metadata: { name: 'web', resourceVersion: '2' } };
    await flush();
    assert.equal(text(), '安装配置容器配置Volumes + Containers');
    data.value = { metadata: { name: 'worker' } };
    await flush();
    assert.match(text(), /服务名\s*worker$/);
    app.unmount();
});

test('missing configuration renders resources directly and ignores stale responses', async () => {
    let resolve;
    const previous = new Promise(done => { resolve = done; });
    const { app, text, data } = mountDetail(async workload => workload.metadata.name === 'web' ? previous : []);
    await flush();
    data.value = { metadata: { name: 'other' } };
    await flush();
    assert.equal(text(), 'Volumes + Containers');
    resolve([{ title: '旧参数', value: '旧值' }]);
    await flush();
    assert.equal(text(), 'Volumes + Containers');
    app.unmount();
});
