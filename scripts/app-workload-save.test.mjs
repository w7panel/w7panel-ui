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
