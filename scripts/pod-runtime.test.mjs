import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPodMetric, podMetricDisplay, podNetworkRateQuery, recentPodEvents, workloadRuntime } from '../src/utils/pod-runtime.mjs';

function pod(name, { phase = 'Running', ready = true, restarts = 0, waiting, init, deleted } = {}) {
    return {
        metadata: { name, uid: name, creationTimestamp: '2026-12-29T00:00:00Z', deletionTimestamp: deleted },
        spec: { nodeName: 'server1' },
        status: {
            phase,
            conditions: [{ type: 'Ready', status: ready ? 'True' : 'False', lastTransitionTime: '2026-12-29T01:00:00Z' }],
            containerStatuses: [{ name: 'web', restartCount: restarts, state: waiting ? { waiting: { reason: waiting } } : { running: {} } }],
            initContainerStatuses: init ? [{ name: 'setup', restartCount: 2, state: { waiting: { reason: init } } }] : [],
        },
    };
}

test('lists current issues first and keeps historical restarts separate from ready status', () => {
    const result = workloadRuntime({ kind: 'Deployment', spec: { replicas: 3 } }, [
        pod('recovered', { restarts: 5 }),
        pod('starting', { phase: 'Pending', ready: false }),
        pod('broken', { phase: 'Pending', ready: false, init: 'ImagePullBackOff' }),
        pod('deleted', { deleted: '2026-12-29T00:00:00Z' }),
        pod('finished', { phase: 'Succeeded', ready: false }),
    ]);
    assert.deepEqual(result.rows.map(row => row.name), ['broken', 'starting', 'recovered', 'deleted', 'finished']);
    assert.equal(result.ready, 1);
    assert.equal(result.affected, 2);
    assert.equal(result.pending, 2);
    assert.equal(result.latest.reason, 'ImagePullBackOff');
    assert.equal(result.rows[0].restarts, 2);
    assert.equal(result.rows[2].restarts, 5);
    assert.equal(result.rows[2].health, 'ready');
    assert.equal(result.rows[2].reason, '');
});

test('uses controller replica targets and keeps zero replicas distinct from unready', () => {
    const scaled = workloadRuntime({ kind: 'Deployment', spec: { replicas: 0 } }, []);
    assert.equal(scaled.desired, 0);
    assert.equal(scaled.pending, 0);
    const daemon = workloadRuntime({ kind: 'DaemonSet', status: { desiredNumberScheduled: 4 } }, [pod('live')]);
    assert.equal(daemon.desired, 4);
    assert.equal(daemon.pending, 3);
    assert.equal(daemon.affected, 0);
});

test('sorts repeated events by their most recent observation, scoped to one Pod UID', () => {
    const event = (name, uid, count) => ({
        metadata: { name, uid: name, creationTimestamp: '2026-12-29T00:00:00Z' },
        involvedObject: { uid },
        series: { lastObservedTime: new Date(count * 1000).toISOString() },
    });
    const items = Array.from({ length: 12 }, (_, i) => event(`event-${i}`, 'selected', i));
    items.push(event('other-pod', 'other', 20));
    const events = recentPodEvents(items, 'selected');
    assert.equal(events.length, 10);
    assert.equal(events[0].id, 'event-11');
    assert.equal(events.at(-1).id, 'event-2');
});

test('reads eth0 receive and transmit counters, converts bytes to bits and formats bandwidth', () => {
    const query = podNetworkRateQuery('namespace="default",pod="nginx"', 'bytes');
    assert.match(query, /container_network_receive_bytes_total\{namespace="default",pod="nginx",interface="eth0"\}\[5m\]/);
    assert.match(query, /container_network_transmit_bytes_total\{namespace="default",pod="nginx",interface="eth0"\}\[5m\]/);
    assert.deepEqual(Array.from(query.matchAll(/\* 8, "direction", "(in|out)"/g), match => match[1]), ['in', 'out']);
    assert.equal(formatPodMetric(0, 'bandwidth'), '0.00 bps');
    assert.equal(formatPodMetric([0, 1600], 'bandwidth'), '1.60 Kbps');
    assert.equal(formatPodMetric(1250000, 'bandwidth'), '1.25 Mbps');
    assert.equal(formatPodMetric(null, 'bandwidth'), '-');
    assert.equal(formatPodMetric(NaN, 'bandwidth'), '-');
});

test('reads receive and transmit packet rates on eth0 without converting packets to bits', () => {
    const query = podNetworkRateQuery('namespace="default",pod=~"nginx-1|nginx-2"', 'packets');
    assert.match(query, /container_network_receive_packets_total\{namespace="default",pod=~"nginx-1\|nginx-2",interface="eth0"\}\[5m\]/);
    assert.match(query, /container_network_transmit_packets_total\{namespace="default",pod=~"nginx-1\|nginx-2",interface="eth0"\}\[5m\]/);
    assert.deepEqual(Array.from(query.matchAll(/, "direction", "(in|out)"/g), match => match[1]), ['in', 'out']);
    assert.doesNotMatch(query, /\* 8/);
});

test('shows small CPU samples in millicores and retains two decimal places', () => {
    const { scale, unit } = podMetricDisplay('cpu');
    assert.equal(unit, 'm核');
    assert.equal(formatPodMetric(0.004496266666666667, 'cpu', scale), '4.50');
    assert.equal(formatPodMetric(0.00000081, 'cpu', scale), '<0.01');
    assert.equal(formatPodMetric(0, 'cpu', scale), '0.00');
    assert.equal(formatPodMetric(156.7, 'memory'), '156.70');
    assert.equal(formatPodMetric([1, null], 'memory'), '-');
});

test('uses packets per minute for low packet rates and keeps packets per second for busier charts', () => {
    const low = podMetricDisplay('packets', [{ data: [[1, 0], [2, 0.0033333333333333335]] }]);
    assert.deepEqual(low, { scale: 60, unit: '包/分钟' });
    assert.equal(formatPodMetric([2, 0.0033333333333333335], 'packets', low.scale), '0.20');
    const mixed = podMetricDisplay('packets', [{ data: [[1, 0.0033333333333333335]] }, { data: [[1, 1.2]] }]);
    assert.equal(mixed.scale, 1);
    assert.equal(formatPodMetric(0.0033333333333333335, 'packets', mixed.scale), '<0.01');
    assert.equal(formatPodMetric(0, 'packets', mixed.scale), '0.00');
    assert.equal(podMetricDisplay('packets', [{ data: [[1, 0]] }]).scale, 1);
    assert.equal(podMetricDisplay('packets').scale, 1);
});
