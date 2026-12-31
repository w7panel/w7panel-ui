import test from 'node:test';
import assert from 'node:assert/strict';
import { updateAppWorkload } from '../src/utils/app-workload-save.mjs';

test('retries a conflicted app edit against the latest workload without losing other changes', async () => {
    const baseline = { metadata: { annotations: { title: 'Old' } }, spec: { volumeClaimTemplates: [] } };
    const edited = structuredClone(baseline);
    edited.metadata.annotations.title = 'New';
    const versions = ['2', '3'];
    const saved = [];
    const client = {
        get: async () => ({ data: { metadata: { resourceVersion: versions.shift(), annotations: { title: 'Old', controller: 'kept' } }, spec: { volumeClaimTemplates: [{ metadata: { name: 'data' } }] } } }),
        put: async (_path, data, config) => {
            saved.push({ data, config });
            if (saved.length === 1) throw { response: { status: 409 } };
            return { data };
        },
    };
    const result = await updateAppWorkload(client, '/deployment/demo', baseline, edited, () => {});
    assert.equal(saved.length, 2);
    assert.equal(saved[0].config.noAlert, true);
    assert.equal(saved[1].data.metadata.resourceVersion, '3');
    assert.equal(saved[1].data.metadata.annotations.title, 'New');
    assert.equal(saved[1].data.metadata.annotations.controller, 'kept');
    assert.deepEqual(saved[1].data.spec.volumeClaimTemplates, [{ metadata: { name: 'data' } }]);
    assert.deepEqual(result.data, saved[1].data);
});

test('does not retry a non-conflict error', async () => {
    let reads = 0;
    const client = {
        get: async () => { reads++; return { data: { metadata: {}, spec: {} } }; },
        put: async () => { throw { response: { status: 403 } }; },
    };
    await assert.rejects(updateAppWorkload(client, '/deployment/demo', { spec: {} }, { spec: {} }, () => {}), error => error.response.status === 403);
    assert.equal(reads, 1);
});

function groupedApp() {
    const baseline = {
        apiVersion: 'apps/v1', kind: 'StatefulSet',
        metadata: { namespace: 'team', name: 'web', labels: { 'w7panel.com/group-name': 'team.store' } },
        spec: { template: { metadata: { annotations: { 'kubernetes.io/ingress-bandwidth': '50M', other: 'kept' } },
            spec: { resources: { limits: { cpu: '1', memory: '1Gi' } }, containers: [{ name: 'main', image: 'web:v1' }] } } },
    };
    const group = { metadata: { name: 'team.store', uid: 'gid', labels: { 'w7panel.com/namespace': 'team' } },
        spec: { install: { type: 'zpk' } } };
    const app = structuredClone(baseline);
    Object.assign(app.metadata, { uid: 'web-uid', resourceVersion: '7' });
    const calls = [];
    const client = {
        async get(path) {
            if (path === '/workload') return { data: structuredClone(app) };
            assert.equal(path, '/apis/w7panel.com/v1alpha1/appgroups/team.store');
            return { data: group };
        },
    };
    const panel = { async patch(path, body) { calls.push({ path, body }); return { data: body.workload }; } };
    return { client, group, app, baseline, edited: structuredClone(baseline), panel, calls };
}

test('app editor submits the full edit and only the changed Pod fields together', async () => {
    const { client, app, baseline, edited, panel, calls } = groupedApp();
    const pod = edited.spec.template;
    pod.spec.resources.limits = { memory: '1024Mi' };
    pod.spec.resources.requests = { cpu: '250m' };
    pod.spec.containers[0].image = 'web:v2';
    pod.metadata.annotations['kubernetes.io/ingress-bandwidth'] = '100M';
    pod.metadata.annotations['sysrunc.io/rootfs-disk-size'] = '5Gi';
    pod.metadata.annotations.other = 'changed';
    const result = await updateAppWorkload(client, '/workload', baseline, edited, () => {}, { uid: app.metadata.uid, panel });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, '/namespaces/team/workloads/statefulsets/web/pod-resources');
    assert.deepEqual(calls[0].body, {
        uid: 'web-uid', resourceVersion: '7', groupUID: 'gid', workload: result.data,
        changes: { limits: { cpu: '' }, requests: { cpu: '250m' },
            annotations: { 'kubernetes.io/ingress-bandwidth': '100M', 'sysrunc.io/rootfs-disk-size': '5Gi' } },
    });
    assert.equal(result.data.spec.template.spec.containers[0].image, 'web:v2');
    assert.equal(result.data.spec.template.metadata.annotations.other, 'changed');
});

test('image-only edit does not load the group or write an override', async () => {
    const { client, app, baseline, edited, panel, calls } = groupedApp();
    edited.spec.template.spec.containers[0].image = 'web:v2';
    client.get = async path => { assert.equal(path, '/workload'); return { data: app }; };
    client.put = async (_, data) => ({ data });
    const result = await updateAppWorkload(client, '/workload', baseline, edited, () => {}, { uid: app.metadata.uid, panel });
    assert.equal(result.data.spec.template.spec.containers[0].image, 'web:v2');
    assert.equal(calls.length, 0);
});

test('conflicted grouped edits retry with a fresh version and never follow a replacement UID', async () => {
    const { client, app, baseline, edited, panel } = groupedApp();
    edited.spec.template.spec.resources.limits.cpu = '2';
    const versions = [];
    panel.patch = async (_, body) => {
        versions.push(body.resourceVersion);
        if (versions.length === 1) {
            app.metadata.resourceVersion = '8';
            throw { response: { status: 409 } };
        }
        return { data: body.workload };
    };
    const options = { uid: app.metadata.uid, panel };
    await updateAppWorkload(client, '/workload', baseline, edited, () => {}, options);
    app.metadata.uid = 'other';
    await assert.rejects(updateAppWorkload(client, '/workload', baseline, edited, () => {}, options), /重新创建/);
    assert.deepEqual(versions, ['7','8']);
});
