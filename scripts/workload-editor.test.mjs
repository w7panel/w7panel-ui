import test from 'node:test';
import assert from 'node:assert/strict';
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
