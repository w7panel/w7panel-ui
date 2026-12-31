import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, compileScript, compileTemplate } from 'vue/compiler-sfc';
import ts from 'typescript';
import * as Vue from 'vue';
import { Radio, RadioGroup, Tabs, TabPane } from '@arco-design/web-vue';
import * as workloadForm from '../src/utils/workload-form.mjs';
import { applyTemplateAppEdit } from '../src/utils/template-app-edit.mjs';
import { quantity } from '../src/utils/resource-quota.mjs';
import {
    applyPodResources, containerResources, gpuForm, mergeRow, podResourceMinima, resourceError,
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
    assert.equal(resourceSummary(container)[0].text, '预留 250 毫核 / 上限 500 毫核');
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
    assert.match(resourceError(form), /CPU.*预留不能超过上限/);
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

function loadComponent(file, imports = {}) {
    const { descriptor } = parse(readFileSync(new URL('../src/' + file, import.meta.url), 'utf8'));
    const { content } = compileScript(descriptor, { id: file, inlineTemplate: true });
    const code = ts.transpileModule(content, { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
    } }).outputText;
    const exports = {};
    new Function('require', 'exports', code)(name => name === 'vue' ? Vue : imports[name] || {}, exports);
    if (!descriptor.scriptSetup) {
        const template = compileTemplate({ source: descriptor.template.content, filename: file, id: file,
            transformAssetUrls: false, compilerOptions: { mode: 'function' } });
        assert.deepEqual(template.errors, []);
        exports.default.render = new Function('Vue', template.code)(Vue);
    }
    return exports.default;
}

// Mount the actual tab components in memory and exercise their click handlers.
const node = (text = '') => ({ text, children: [], style: {} });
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

function mountWorkloadDrawer(t, component, props) {
    const root = node();
    const app = renderer.createApp(component, props);
    app.config.globalProperties.$route = { params: { kind: 'deployments', id: 'web' } };
    app.component('a-drawer', (attrs, { slots }) => Vue.h('div', attrs, [
        ...slots.default(), Vue.h('footer', { tag: 'footer' }, slots.footer?.()),
    ]));
    for (const tag of ['a-button', 'a-space', 'a-form', 'a-form-item', 'a-radio', 'a-radio-group', 'a-input-number',
        'a-input', 'a-select', 'a-option', 'icon-close', 'a-alert', 'a-spin']) {
        app.component(tag, (attrs, { slots }) => Vue.h('div', { ...attrs, tag }, slots.default?.()));
    }
    app.mount(root);
    t.after(() => app.unmount());
    return { root, find: tag => nodes(root).filter(el => el.tag === tag) };
}

test('YAML drawer footer discards cancelled edits and submits the uploaded configuration once', async t => {
    const { EditorState } = await import('@codemirror/state');
    const yaml = await import('js-yaml');
    class EditorView {
        constructor(config) { this.state = EditorState.create(config); }
        dispatch(update) { this.state = this.state.update(update).state; }
        destroy() {}
    }
    const writes = [];
    const component = loadComponent('views/app/pages/detail-yaml.vue', {
        '@/utils/api': { k8sproxy: { async put(path, data) { writes.push({ path, data }); return {}; } } },
        'js-yaml': yaml, 'highlight.js': await import('highlight.js'),
        codemirror: { ...await import('codemirror'), EditorView },
        '@codemirror/lang-yaml': await import('@codemirror/lang-yaml'), '@codemirror/view': await import('@codemirror/view'),
    });
    const data = { metadata: { name: 'web', namespace: 'shop' }, spec: { replicas: 2 } };
    const { root, find } = mountWorkloadDrawer(t, component, { data });
    const buttons = () => nodes(find('footer')[0]).filter(el => el.tag === 'a-button');
    const preview = () => nodes(root).find(el => el.innerHTML)?.innerHTML;
    const original = preview();
    assert.match(original, /web/);
    const edit = async replicas => {
        assert.deepEqual(buttons().map(textOf), ['编辑']);
        await buttons()[0].onClick();
        assert.deepEqual(buttons().map(textOf), ['取消', '确定']);
        assert.equal(find('a-button').length, 2);
        const file = new Blob([yaml.dump({ ...data, spec: { replicas } })]);
        await nodes(root).find(el => el.type === 'file').onChange({ target: { files: [file] } });
    };
    await edit(3);
    buttons()[0].onClick();
    await Vue.nextTick();
    assert.equal(preview(), original);
    assert.deepEqual(writes, []);
    await edit(4);
    await buttons()[1].onClick();
    assert.deepEqual(writes, [{ path: '/apis/apps/v1/namespaces/shop/deployments/web',
        data: { metadata: data.metadata, spec: { replicas: 4 } } }]);
});

test('manual and automatic scaling use the same replica terminology', async t => {
    const component = loadComponent('views/app/pages/replica-drawer.vue', {
        '@/utils/api': { k8sproxy: { async get() { throw { response: { status: 404 } }; } } },
        '@/utils/appgroup': { getSchedulingGroup: () => 'shop.web' },
    });
    const app = { metadata: { name: 'web', namespace: 'shop' }, spec: { replicas: 2 } };
    const { root, find } = mountWorkloadDrawer(t, component, { app });
    await flush();
    assert.match(root.children[0].title, /副本数量/);
    assert.deepEqual(find('a-form-item').map(el => el.label), ['当前副本数量', '副本数量']);
    assert.match(textOf(root), /直接设定副本数量.*提交当前副本数量/);
    find('a-radio-group')[0]['onUpdate:modelValue'](true);
    await Vue.nextTick();
    assert.match(textOf(root), /自动调节副本数量.*数量范围/);
});

function mountResourceControls(t, component, props) {
    const root = node();
    const app = renderer.createApp(() => Vue.h(component, props()));
    for (const tag of ['a-slider', 'a-checkbox', 'a-input', 'a-select', 'a-option']) {
        app.component(tag, attrs => Vue.h('div', { ...attrs, tag }));
    }
    app.mount(root);
    t.after(() => app.unmount());
    return tag => nodes(root).filter(el => el.tag === tag);
}

test('quota inputs attach fixed units and a single checkbox controls both bandwidth directions', async t => {
    const quota = await import('../src/utils/resource-quota.mjs');
    const component = loadComponent('components/resource-quota-form.vue', {
        './resource-values.vue': { default: loadComponent('components/resource-values.vue') },
        '@/utils/resource-quota.mjs': quota,
    });
    const form = Vue.reactive(quota.createQuotaForm());
    const controls = mountResourceControls(t, component, () => ({
        ...form, 'onUpdate:splitBandwidth': split => form.splitBandwidth = split,
    }));
    const inputs = () => controls('a-input');
    const checkboxes = () => controls('a-checkbox');
    assert.equal(controls('a-select').length, 0);
    assert.deepEqual(inputs().map(el => el.append), ['核', 'Gi', 'Mbps', 'Gi', '个']);
    assert.ok(inputs().every(el => el.disabled));
    checkboxes()[3].onChange(true);
    await Vue.nextTick();
    assert.equal(checkboxes().length, 6);
    assert.equal(checkboxes()[2]['model-value'], true);
    const pair = () => inputs().slice(2, 4);
    assert.deepEqual(pair().map(el => [el['input-attrs']['aria-label'], el.append, el.placeholder, el.disabled]),
        [['带宽 上行', 'Mbps', '0', false], ['带宽 下行', 'Mbps', '0', false]]);
    pair()[1]['onUpdate:modelValue']('25');
    const up = 'egress-bandwidth', down = 'ingress-bandwidth';
    assert.deepEqual(quota.buildQuotaLimits(form), {
        coveredResources: [down], resources: { [up]: '0', [down]: '25M' },
    });
    checkboxes()[2].onChange(false);
    await Vue.nextTick();
    assert.ok(pair().every(el => el.disabled));
    const limits = { coveredResources: [down], resources: { [down]: '2G' } };
    Object.assign(form, quota.createQuotaForm(limits));
    await Vue.nextTick();
    assert.deepEqual(quota.buildQuotaLimits(form, limits), limits);
    assert.ok(pair().every(el => !el.disabled));
    pair()[0]['onUpdate:modelValue']('10');
    assert.deepEqual(quota.buildQuotaLimits(form, limits), {
        coveredResources: [down, up], resources: { [up]: '10M', [down]: '2G' },
    });
    checkboxes()[3].onChange(false);
    await Vue.nextTick();
    assert.equal(inputs().length, 5);
    assert.equal(quota.buildQuotaLimits(form, limits).resources[down], '10M');
});

async function resourceEditor(userInfo = {}) {
    return loadComponent('components/workload-resources.vue', {
        './resource-values.vue': { default: loadComponent('components/resource-values.vue') },
        '@/utils/workload-resources.mjs': await import('../src/utils/workload-resources.mjs'),
        '@/utils/resource-quota.mjs': await import('../src/utils/resource-quota.mjs'),
        '@/utils/auth': { getUserInfo: () => userInfo },
    });
}

test('only the standalone merged editor synchronizes sliders and inputs without overwriting initial values', async t => {
    const component = await resourceEditor();
    const form = Vue.reactive(resourceForm({ limits: { cpu: '250m', memory: '512Mi' } }, { [disk]: '32Gi' }));
    const sliderMax = Vue.ref();
    const controls = mountResourceControls(t, component, () => ({ form, sliderMax: sliderMax.value }));
    const sliders = () => controls('a-slider');
    assert.equal(sliders().length, 0);
    sliderMax.value = { cpu: 1.5, memory: quantity('1Gi'), up: 25e6, disk: quantity('20Gi') };
    await Vue.nextTick();
    assert.deepEqual(sliders().map(el => [el.max, el['model-value']]), [[1500, 250], [1024, 512], [25, 0], [20, 20]]);
    assert.deepEqual([form.cpuRequest, form.up, form.down, form.disk], ['', '', '', '32']);
    sliders()[0]['onUpdate:modelValue'](747); // A slightly off-centre click on the 750m mark
    sliders()[2]['onUpdate:modelValue'](12.5);
    await Vue.nextTick();
    assert.deepEqual([form.cpuRequest, form.cpu, form.up, form.down], ['750', '750', '12.5', '12.5']);
    assert.equal(controls('a-input')[0]['model-value'], '750');
    controls('a-input')[1]['onUpdate:modelValue']('256');
    controls('a-select')[2]['onUpdate:modelValue']('Gbps');
    await Vue.nextTick();
    assert.equal(sliders()[1]['model-value'], 256);
    assert.equal(sliders()[2].max, 0.025);
    sliderMax.value.up = 100;
    await Vue.nextTick();
    sliders()[2]['onUpdate:modelValue'](1e-7);
    assert.equal(form.up, '0.0000001');
    assert.equal(form.down, form.up);
    controls('a-checkbox')[0].onChange(false);
    await Vue.nextTick();
    assert.equal(sliders().length, 0);
    assert.deepEqual(controls('a-input').map(el => el['input-attrs']['aria-label']),
        ['CPU 预留', 'CPU 上限', '内存 预留', '内存 上限', '带宽 上行', '带宽 下行', '系统盘']);
});

test('merged sliders confine the interactive track to the remaining quota and keep out-of-range inputs', async t => {
    const form = Vue.reactive(resourceForm({ limits: { cpu: '1', memory: '512Mi' } }, { [up]: '35M', [down]: '35M' }));
    const sliderMax = { cpu: 4, memory: quantity('2Gi'), up: 100e6 };
    const remaining = Vue.reactive({ cpu: 3, memory: 0, up: 90e6, down: 25e6 });
    const controls = mountResourceControls(t, await resourceEditor(), () => ({
        form, sliderMax, remaining, limitMin: { cpu: 1 },
    }));
    const sliders = () => controls('a-slider');
    assert.deepEqual(sliders().map(el => [el['aria-label'], el.min, el.max, el['model-value']]),
        [['CPU', 1, 3, 1], ['带宽', 0, 25, 25]]);
    assert.deepEqual(sliders()[0].style, { marginLeft: '25%', width: '50%' });
    assert.equal(sliders()[1].style.width, '25%');
    assert.equal(form.memory, '512');
    assert.equal(form.down, '35');
    sliders()[1]['onUpdate:modelValue'](80);
    assert.equal(form.up, '25');
    assert.equal(form.down, '25');
    remaining.cpu = 0.5;
    remaining.memory = quantity('1Gi');
    await Vue.nextTick();
    assert.deepEqual(sliders().map(el => el.max), [1024, 25]);
    assert.equal(form.cpu, '1');
});

async function mountPodModal(t, { pods = '12', apps, clusterPods, nodePods } = {}) {
    const workload = {
        kind: 'Deployment', apiVersion: 'apps/v1',
        metadata: { name: 'web', namespace: 'default', uid: 'workload', resourceVersion: '12' },
        spec: { replicas: 2, template: {
            metadata: { annotations: { [up]: '20M', [down]: '20M' } },
            spec: { containers: [], resources: { limits: { cpu: '0.5', memory: '1Gi' } } },
        } },
    };
    const limits = { cpu: '6', memory: '12Gi', 'egress-bandwidth': '200M', 'ingress-bandwidth': '200M' };
    if (pods) limits.pods = pods;
    const group = {
        metadata: { name: 'default.web', uid: 'group' },
        spec: { scheduling: { resourceLimits: { resources: limits, coveredResources: Object.keys(limits) } } },
        status: { runtime: { items: [{ kind: 'Deployment', name: 'web' }] } },
    };
    const patches = [], reads = [];
    const k8sproxy = {
        async get(path) {
            reads.push(path);
            if (path === '/api/v1/nodes') {
                if (!nodePods) throw new Error('forbidden');
                return { data: { items: nodePods.map(pods => ({ status: { allocatable: { pods } } })) } };
            }
            return { data: path.includes('/appgroups/') ? group : workload };
        },
        async patch(path, patch) { patches.push(patch); return { data: workload }; },
    };
    const modal = loadComponent('views/app/pages/pod-resource-modal.vue', {
        '@/components/workload-resources.vue': { default: await resourceEditor() },
        '@/utils/workload-resources.mjs': await import('../src/utils/workload-resources.mjs'),
        '@/utils/app-overview.mjs': await import('../src/utils/app-overview.mjs'),
        '@/utils/api': { k8sproxy }, '@arco-design/web-vue': { Message: { success() {} } },
    });
    const root = node();
    const app = renderer.createApp(modal, { app: workload, group, apps, clusterPods });
    for (const tag of ['a-modal', 'a-spin', 'a-slider', 'a-checkbox', 'a-input', 'a-input-number', 'a-select', 'a-alert', 'a-tag']) {
        app.component(tag, (attrs, { slots }) => Vue.h('div', { ...attrs, tag }, slots.default?.()));
    }
    app.mount(root);
    t.after(() => app.unmount());
    await flush();
    const find = tag => nodes(root).filter(el => el.tag === tag);
    const toggle = () => find('a-checkbox')[1]['onUpdate:modelValue'](!find('a-checkbox')[1].modelValue);
    const replicaSlider = () => find('a-slider').find(el => el['aria-label'] === '预测副本数');
    return { root, find, toggle, replicaSlider, workload, patches, reads };
}

test('Pod modal predicts up to the Pod quota, restores actual totals and only patches the real template', async t => {
    const { root, find, toggle, replicaSlider, workload, patches } = await mountPodModal(t, { clusterPods: 250 });
    assert.equal(find('a-input-number').length, 0);
    assert.doesNotMatch(textOf(root), /剩余/);
    assert.match(textOf(root), /单副本 0.5 核 × 2 副本/);
    toggle();
    await Vue.nextTick();
    assert.equal(find('a-input-number')[0].max, 12);
    assert.match(textOf(root), /准入通过/);
    assert.equal(textOf(nodes(root).find(el => el.class === 'hint')),
        '准入状态与合计仅用于资源限制预估，副本数修改后实时重算，提交时不会真正修改副本数量。');
    const slider = replicaSlider();
    assert.equal(slider.max, 12);
    slider['onUpdate:modelValue'](12);
    await Vue.nextTick();
    assert.match(textOf(root), /240 Mbps超出/);
    assert.match(textOf(root), /准入拦截：带宽/);
    find('a-input-number')[0]['onUpdate:modelValue'](3);
    await Vue.nextTick();
    assert.match(textOf(root), /60 Mbps正常/);
    toggle();
    await Vue.nextTick();
    assert.match(textOf(root), /40 Mbps正常/);
    toggle();
    find('a-input')[2]['onUpdate:modelValue']('15');
    await Vue.nextTick();
    assert.match(textOf(root), /45 Mbps正常/);
    assert.equal(await find('a-modal')[0]['on-before-ok'](), true);
    assert.deepEqual(patches.map(patch => patch.spec), [{ template: { metadata: { annotations: { [up]: '15M', [down]: '15M' } } } }]);
    assert.equal(workload.spec.replicas, 2);
});

test('unlimited replica slider uses the overview capacity with a separate fixed unit', async t => {
    const { root, find, toggle, replicaSlider, reads } = await mountPodModal(t, { pods: null, apps: [], clusterPods: 250 });
    toggle();
    await flush();
    assert.equal(replicaSlider().max, 250);
    assert.deepEqual(reads, []);
    const unit = find('a-select').find(el => el['aria-label'] === '副本数单位');
    assert.equal(unit['model-value'], '个');
    assert.ok('disabled' in unit);
    assert.equal(find('a-input-number')[0].max, undefined);
    replicaSlider()['onUpdate:modelValue'](250);
    await Vue.nextTick();
    assert.match(textOf(root), /单副本 0.5 核 × 250 副本/);
});

test('detail uses cluster capacity only on first prediction and keeps numeric input if unavailable', async t => {
    for (const nodePods of [['110', '140'], undefined]) {
        const { find, toggle, replicaSlider, reads } = await mountPodModal(t, { pods: null, nodePods });
        assert.deepEqual(reads, []);
        toggle();
        await flush();
        assert.equal(replicaSlider()?.max, nodePods ? 250 : undefined);
        assert.equal(find('a-input-number').length, 1);
        toggle();
        await Vue.nextTick();
        toggle();
        await flush();
        assert.deepEqual(reads, ['/api/v1/nodes']);
    }
});

test('multi-container sliders and separate upper limits respect the same minimum across units', async t => {
    const form = Vue.reactive(resourceForm(undefined, {}));
    const sliderMax = Vue.reactive({ cpu: 2, memory: quantity('2Gi'), up: 500e6 });
    const limitMin = { cpu: 0.75, memory: quantity('1536Mi'), cpuRequest: 0.25, memoryRequest: quantity('256Mi') };
    const controls = mountResourceControls(t, await resourceEditor(), () => ({ form, sliderMax, limitMin }));
    const sliders = () => controls('a-slider');
    const inputs = () => controls('a-input');
    assert.deepEqual(sliders().map(el => [el.min, el['model-value']]), [[0.75, 0.75], [1.5, 1.5], [0, 0]]);
    assert.equal(sliders()[0].marks[0.75], '0.75');
    assert.equal(sliders()[1].marks[1.75], '1.75');
    assert.deepEqual([form.cpu, form.cpuRequest, form.memory, form.memoryRequest], ['', '', '', '']);
    sliders()[0]['onUpdate:modelValue'](0.5);
    assert.deepEqual([form.cpu, form.cpuRequest], ['0.75', '0.75']);
    inputs()[1]['onUpdate:modelValue']('1');
    inputs()[1].onChange();
    assert.deepEqual([form.memory, form.memoryRequest], ['1.5', '1.5']);

    controls('a-checkbox')[0].onChange(false);
    await Vue.nextTick();
    for (const [index, unit] of ['m', 'Mi'].entries()) {
        const select = controls('a-select')[index];
        select['onUpdate:modelValue'](unit);
        select.onChange(unit);
    }
    await Vue.nextTick();
    assert.deepEqual(inputs().map(el => el['input-attrs'].min), [250, 750, 256, 1536, 0, 0]);
    for (const [i, value] of ['100', '700', '128', '512'].entries()) {
        inputs()[i]['onUpdate:modelValue'](value);
        inputs()[i].onChange();
    }
    assert.deepEqual([form.cpuRequest, form.cpu, form.memoryRequest, form.memory], ['250', '750', '256', '1536']);
    controls('a-checkbox')[0].onChange(true);
    await Vue.nextTick();
    assert.deepEqual(sliders().map(el => el.min), [750, 1536, 0]);
    assert.deepEqual([form.cpuRequest, form.memoryRequest], ['750', '1536']);
    sliderMax.cpu = limitMin.cpu;
    sliderMax.memory = quantity('1Gi');
    await Vue.nextTick();
    assert.deepEqual(sliders().map(el => el['aria-label']), ['带宽']);
    assert.deepEqual(inputs().map(el => el['input-attrs'].min), [750, 1536, 0]);
});

test('a single container shows minima without replacing the current Pod values', async t => {
    const current = { cpu: '500m', memory: '500Mi' };
    const form = Vue.reactive(resourceForm({ requests: current, limits: current }, {}));
    const sliderMax = { cpu: 1, memory: quantity('1Gi'), up: 1e6 };
    const spec = Vue.reactive({ containers: [{ resources: { limits: { cpu: '100m', memory: '2Mi' } } }] });
    const controls = mountResourceControls(t, await resourceEditor(), () => ({
        form, sliderMax, limitMin: podResourceMinima(spec),
    }));
    assert.deepEqual(controls('a-slider').map(el => [el.min, el['model-value']]), [[100, 500], [2, 500], [0, 0]]);
    spec.containers[0].resources.requests = { cpu: '50m', memory: '1Mi' };
    controls('a-checkbox')[0].onChange(false);
    await Vue.nextTick();
    assert.deepEqual(controls('a-input').map(el => el['input-attrs'].min), [50, 100, 1, 2, 0, 0]);
    assert.deepEqual([form.cpuRequest, form.cpu, form.memoryRequest, form.memory], ['500', '500', '500', '500']);
    delete spec.containers[0].resources.limits;
    controls('a-checkbox')[0].onChange(true);
    await Vue.nextTick();
    assert.deepEqual(controls('a-slider').map(el => el.min), [50, 1, 0]);
});

test('correcting a small Pod limit cannot raise it above the user quota', async t => {
    const component = await resourceEditor({ 'w7.cc/quota-limit': JSON.stringify({ limit: { cpu: '500m' } }) });
    const form = Vue.reactive(resourceForm(undefined, {}));
    const controls = mountResourceControls(t, component, () => ({ form, limitMin: { cpu: 1 } }));
    const input = controls('a-input')[0];
    input['onUpdate:modelValue']('0.25');
    input.onChange();
    assert.deepEqual([form.cpu, form.cpuRequest], ['0.5', '0.5']);
});

// Exercise the two real editors together, with a single container and no cluster requests.
const containerEditor = loadComponent('components/app-form-container.vue');
containerEditor.created = function () { this.fl = this.data?.entries || [{ keyid: 'web', customName: 'web', name: 'web' }]; };
containerEditor.components.AFormItem = attrs => Vue.h('div', { label: attrs.label });
const empty = () => null;
const editor = loadComponent('components/workload-form.vue', {
    '@/utils/workload-resources.mjs': await import('../src/utils/workload-resources.mjs'),
    '@/utils/workload-form.mjs': workloadForm,
    './app-form-container.vue': { default: containerEditor },
    './app-form-volumes.vue': { default: () => Vue.h('div', { label: '数据卷' }) },
    './cron-job.vue': { default: () => Vue.h('div', { label: '周期表达式' }) },
    './workload-resources.vue': { default: attrs => Vue.h('div', { minima: attrs['limit-min'] }) },
    './node/node-select.vue': { default: empty },
    '@/views/config/sercet/imageform-drawer.vue': { default: empty },
});

function mountEditor(t, apiGroup, props = {}) {
    const model = Vue.reactive({ kind: apiGroup === 'apps' ? 'deployments' : 'cronjobs' });
    const root = node();
    const app = renderer.createApp(editor, { apiGroup, model, settings: workloadForm.podSettings({}, apiGroup), ...props });
    app.config.globalProperties.$popupContainer = 'body';
    app.component('a-radio', Radio).component('a-radio-group', RadioGroup);
    app.component('a-form', { methods: { clearValidate() {} }, render() { return Vue.h('form', this.$slots.default()); } });
    const wrap = (attrs, { slots }) => Vue.h('div', attrs, slots.default?.());
    app.component('a-tabs', wrap).component('a-tab-pane', wrap).component('a-button', wrap).component('a-form-item', wrap);
    for (const tag of ['a-input', 'a-modal', 'a-select', 'a-option', 'a-checkbox', 'a-switch', 'a-tooltip',
        'a-auto-complete', 'a-textarea', 'icon-up', 'icon-down', 'icon-plus', 'icon-close', 'icon-swap',
        'icon-question-circle-fill', 'build-image-drawer', 'select-container', 'health-probe', 'workload-resources']) {
        app.component(tag, empty);
    }
    app.mount(root);
    t.after(() => app.unmount());
    const visible = el => el.style.display !== 'none' && (!el.parent || visible(el.parent));
    const controls = () => nodes(root).filter(visible);
    return {
        model, radios: controls().filter(el => el.type === 'radio'),
        minima: () => controls().find(el => el.minima)?.minima,
        fields: () => controls().filter(el => el.label).map(el => el.label),
        async toggle(index) {
            const buttons = controls().filter(el => el.onClick && textOf(el) === '高级设置');
            assert.equal(buttons.length, 2);
            buttons[index].onClick();
            await Vue.nextTick();
        },
    };
}

test('global app settings follow pending container edits and removal', async t => {
    const entries = Vue.reactive([{ keyid: 'web', name: 'web', ...resourceForm({ limits: { cpu: '100m' } }) }]);
    const { minima } = mountEditor(t, 'apps', { commonGlobal: ['resources'], data: { entries } });
    await Vue.nextTick();
    assert.equal(minima().cpu, 0.1);
    entries[0].cpu = '500';
    entries.push({ keyid: 'init', name: 'init', isInitContainers: true, ...resourceForm({ limits: { cpu: '500m' } }) });
    await Vue.nextTick();
    assert.equal(minima().cpu, 1);
    entries.pop();
    await Vue.nextTick();
    assert.equal(minima().cpu, 0.5);
});

test('application and container advanced settings expand independently', async t => {
    const { radios, fields, toggle } = mountEditor(t, 'apps');
    const defaults = ['应用名称', '应用标识', '应用类型', '数据卷', '容器名称', '应用镜像', '镜像仓库', '镜像拉取策略', '挂载点'];
    assert.deepEqual(fields(), defaults);
    assert.deepEqual(radios.map(el => [el.value, textOf(el.parent)]), [
        ['deployments', '无状态应用'], ['statefulsets', '有状态应用'], ['daemonsets', '守护进程应用'],
    ]);
    await toggle(0);
    assert.deepEqual(fields(), [...defaults.slice(0, 4), '资源限制', '调度节点', '容忍度', ...defaults.slice(4)]);
    await toggle(1);
    assert.equal(fields().filter(label => label === '资源限制').length, 2);
    await toggle(0);
    assert.ok(!fields().includes('调度节点') && fields().includes('初始化容器'));
    await toggle(1);
    assert.deepEqual(fields(), defaults);
});

test('tasks keep command and environment visible and show a schedule only for CronJobs', async t => {
    const { radios, fields, model } = mountEditor(t, 'batch', { commonGlobal: ['volumes', 'resources'] });
    const defaults = ['任务名称', '任务标识', '执行方式', '周期表达式', '数据卷', '资源限制', '容器名称', '环境变量', '运行命令'];
    assert.deepEqual(fields(), defaults);
    assert.deepEqual(radios.map(el => [el.value, textOf(el.parent)]), [['cronjobs', '周期执行'], ['jobs', '单次执行']]);
    radios[1].onChange({});
    await Vue.nextTick();
    assert.equal(model.kind, 'jobs');
    assert.deepEqual(fields(), defaults.filter(label => label !== '周期表达式'));
    radios[0].onChange({});
    await Vue.nextTick();
    assert.deepEqual(fields(), defaults);
});

test('caller-selected global and container fields move to the common section without duplicates', async t => {
    const { fields, toggle } = mountEditor(t, 'apps', { commonGlobal: ['nodes'], commonContainer: ['env', 'command'] });
    assert.deepEqual(fields(), ['应用名称', '应用标识', '应用类型', '调度节点', '环境变量', '运行命令']);
    await toggle(0);
    await toggle(1);
    for (const label of ['调度节点', '数据卷', '环境变量', '运行命令', '应用镜像']) {
        assert.equal(fields().filter(item => item === label).length, 1, label);
    }
});

test('explicitly empty presets collapse both sections and editing locks the resource kind', async t => {
    const { fields, radios, toggle } = mountEditor(t, 'batch', { id: 'backup', commonGlobal: [], commonContainer: [] });
    assert.ok(radios.every(el => el.disabled));
    assert.deepEqual(fields(), ['任务名称', '任务标识', '执行方式', '周期表达式']);
    await toggle(1);
    assert.ok(fields().includes('初始化容器') && !fields().includes('数据卷'));
});

function mountDetail(loadDetailInstallRows) {
    const groupIdentity = { groupName: 'team.shop', namespace: 'team', resource: { metadata: { name: 'team.shop' } } };
    const events = [];
    function page(name) {
        return { __esModule: true, default: {
            props: ['data', 'groupIdentity', 'embedded'],
            emits: ['refresh'],
            mounted() { events.push([name, this.data.metadata.name, this.groupIdentity?.groupName]); },
            unmounted() { events.push(['leave', name]); },
            render() {
                return Vue.h('button', { onClick: () => this.$emit('refresh') }, name + ':' + this.data.metadata.name);
            },
        } };
    }
    const detail = loadComponent('views/app/pages/detail-env.vue', {
        './moniter.vue': page('runtime'), './job.vue': page('job'), './version.vue': page('version'),
        '@/utils/app-overview.mjs': { loadAppInstallation: async () => null, loadDetailInstallRows },
        './config-value.vue': { default: loadComponent('views/app/pages/config-value.vue', { '@vueuse/core': { useClipboard: () => ({}) } }) },
    });
    const data = Vue.shallowRef({ metadata: { name: 'web' } });
    const root = node();
    const app = renderer.createApp(() => Vue.h(detail, {
        data: data.value, groupIdentity, onRefresh: () => events.push(['refresh']),
    }, () => 'Volumes + Containers'));
    app.component('a-tabs', Tabs).component('a-tab-pane', TabPane);
    for (const tag of ['a-spin', 'a-popover', 'icon-question-circle', 'icon-eye', 'icon-eye-invisible', 'a-button',
        'a-textarea', 'a-input-password', 'a-input', 'icon-copy']) {
        app.component(tag, { render: () => Vue.h('button') });
    }
    app.mount(root);
    const activeText = () => textOf(nodes(root).find(el => el.class?.includes('arco-tabs-content-item-active')));
    return { data, app, events, activeText, text: () => textOf(root), click: async title => {
        const el = nodes(root).find(el => el.onClick && (textOf(el) === title || el['aria-label'] === title));
        assert.ok(el, 'Missing control: ' + title);
        el.onClick({});
        await flush();
    } };
}

test('runtime opens first and configuration masks secrets again after leaving the tab', async () => {
    const { app, text, click } = mountDetail(async () => [
        { title: '端口', value: '6379' },
        { title: '密码', value: '••••••', readSecret: () => 'secret' },
    ]);
    await flush();
    assert.equal(text(), '运行状态安装配置容器配置执行脚本历史版本runtime:web');
    await click('安装配置');
    assert.match(text(), /端口\s*6379密码\s*••••••$/);
    await click('显示密码 密码');
    assert.match(text(), /密码\s*secret/);
    await click('容器配置');
    assert.equal(text(), '运行状态安装配置容器配置执行脚本历史版本Volumes + Containers');
    await click('安装配置');
    assert.match(text(), /密码\s*••••••/);
    app.unmount();
});

test('installation settings display inline SSL and grouped storage without exposing a secret', async () => {
    const { app, text, click } = mountDetail(async () => [
        {title:'域名',value:'demo.test',autoSSL:false},
        {title:'接口域名',value:'api.test',autoSSL:true},
        {title:'存储设备',parts:[{title:'存储类',value:'local'},{title:'容量',value:'20Gi'}]},
        {title:'资源配置',parts:[{title:'密钥',value:'••••••',readSecret:()=>'secret'}]},
    ]);
    await flush();
    await click('安装配置');
    assert.match(text(), /域名demo.test自动 SSL 关闭接口域名api.test自动 SSL 开启/);
    assert.match(text(), /存储设备存储类local容量20Gi资源配置密钥••••••/);
    assert.doesNotMatch(text(), /secret/);
    app.unmount();
});

test('refreshing resources keeps the selected tab and switching workloads opens runtime', async () => {
    const { app, activeText, click, data } = mountDetail(async workload => [{ title: '服务名', value: workload.metadata.name }]);
    await flush();
    await click('容器配置');
    data.value = { metadata: { name: 'web', resourceVersion: '2' } };
    await flush();
    assert.equal(activeText(), 'Volumes + Containers');
    data.value = { metadata: { name: 'worker' } };
    await flush();
    assert.equal(activeText(), 'runtime:worker');
    await click('安装配置');
    assert.match(activeText(), /服务名\s*worker$/);
    app.unmount();
});

test('pending or missing installation data never blocks runtime or other tabs, and stale responses are ignored', async () => {
    let resolve;
    const previous = new Promise(done => { resolve = done; });
    const { app, text, data, click } = mountDetail(async workload => workload.metadata.name === 'web' ? previous : []);
    await flush();
    assert.equal(text(), '运行状态容器配置执行脚本历史版本runtime:web');
    data.value = { metadata: { name: 'other' } };
    await flush();
    assert.equal(text(), '运行状态容器配置执行脚本历史版本runtime:other');
    await click('容器配置');
    resolve([{ title: '旧参数', value: '旧值' }]);
    await flush();
    assert.equal(text(), '运行状态容器配置执行脚本历史版本Volumes + Containers');
    app.unmount();
});

test('script and version tabs mount on demand, pass group identity and forward refresh', async t => {
    const { app, events, click } = mountDetail(async () => []);
    t.after(() => app.unmount());
    await flush();
    assert.deepEqual(events, [['runtime', 'web', undefined]]);
    await click('执行脚本');
    assert.deepEqual(events.slice(-2), [['leave', 'runtime'], ['job', 'web', 'team.shop']]);
    await click('历史版本');
    assert.deepEqual(events.slice(-2), [['leave', 'job'], ['version', 'web', undefined]]);
    await click('version:web');
    assert.deepEqual(events.at(-1), ['refresh']);
    await click('运行状态');
    assert.deepEqual(new Set(events.slice(-2)), new Set([['leave', 'version'], ['runtime', 'web', undefined]]));
});

test('refreshing a workload without its previous installation fields falls back to runtime', async t => {
    const { app, text, data, click } = mountDetail(async workload =>
        workload.metadata.resourceVersion ? [] : [{ title: '端口', value: '6379' }]);
    t.after(() => app.unmount());
    await flush();
    await click('安装配置');
    assert.match(text(), /6379$/);
    data.value = { metadata: { name: 'web', resourceVersion: '2' } };
    await flush();
    assert.equal(text(), '运行状态容器配置执行脚本历史版本runtime:web');
});

test('rolling back a version refreshes both the history and the parent workload after success', async () => {
    const calls = [];
    const version = loadComponent('views/app/pages/version.vue', {
        '@/utils/api': { panelApi: { async put(url, body) { calls.push([url, body]); } } },
    });
    version.methods.rollback.call({
        $route: { params: { kind: 'deployments', id: 'web' } }, namespaceActive: 'runtime',
        $message: { success() {} }, getList() { calls.push('history'); }, $emit(event) { calls.push(event); },
    }, { revision: '3' });
    assert.deepEqual(calls, [['/rollback', {
        apiVersion: 'apps/v1', kind: 'Deployment', name: 'web', namespace: 'runtime', toRevision: '3',
    }]]);
    await flush();
    assert.deepEqual(calls.slice(1), ['history', 'refresh']);
});

test('identifiers leave room for the CronJob suffix and reject invalid names', () => {
    const { validIdentifier } = workloadForm;
    assert.equal(validIdentifier('a'.repeat(52), 'cronjobs'), true);
    assert.equal(validIdentifier('a'.repeat(53), 'cronjobs'), false);
    for (const kind of ['jobs', 'deployments', 'daemonsets', 'statefulsets']) {
        assert.equal(validIdentifier('a'.repeat(63), kind), true);
        assert.equal(validIdentifier('a'.repeat(64), kind), false);
        for (const bad of ['', 'root-', '01', '中文', 'A_', 'a:b']) assert.equal(validIdentifier(bad, kind), false);
    }
});

test('shared validation checks ordinary containers, init mounts and persistent volume templates', () => {
    const { workloadReferenceError } = workloadForm;
    const spec = { containers: [], initContainers: [{ name: 'setup', volumeMounts: [{ name: 'cache' }] }] };
    const workload = { template: { spec } };
    assert.match(workloadReferenceError(workload), /普通容器/);
    spec.containers.push({ name: 'web' });
    assert.match(workloadReferenceError(workload), /setup.*cache/);
    workload.volumeClaimTemplates = [{ metadata: { name: 'cache' } }];
    assert.equal(workloadReferenceError(workload), '');
    spec.containers[0].name = 'setup';
    assert.match(workloadReferenceError(workload), /容器名称重复/);
});
