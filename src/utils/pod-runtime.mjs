const issueReasons = new Set(['ContainerStatusUnknown', 'CrashLoopBackOff', 'CreateContainerConfigError', 'CreateContainerError', 'ErrImagePull', 'ImagePullBackOff', 'OOMKilled', 'RunContainerError']);

export function podRuntimeRow(pod) {
    const metadata = pod.metadata;
    const status = pod.status || {};
    const readyCondition = status.conditions?.find(condition => condition.type === 'Ready');
    const containers = [...(status.initContainerStatuses || []), ...(status.containerStatuses || [])];
    const waitingError = containers.find(container => issueReasons.has(container.state?.waiting?.reason))?.state.waiting;
    const waiting = containers.find(container => container.state?.waiting)?.state.waiting;
    const terminated = containers.find(container => container.state?.terminated?.exitCode)?.state.terminated;
    const scheduled = status.conditions?.find(condition => condition.type === 'PodScheduled' && condition.status === 'False');

    let health = 'pending';
    if (metadata.deletionTimestamp) health = 'terminating';
    else if (status.phase === 'Succeeded') health = 'completed';
    else if (status.phase === 'Running' && readyCondition?.status === 'True') health = 'ready';
    else if (status.phase === 'Failed' || terminated || waitingError) health = 'failed';

    const reason = health === 'failed' || health === 'pending'
        ? waitingError?.reason || terminated?.reason || scheduled?.reason || status.reason || waiting?.reason || readyCondition?.reason || '等待就绪'
        : '';
    return {
        uid: metadata.uid,
        name: metadata.name,
        node: pod.spec?.nodeName || '',
        health,
        reason,
        changedAt: [readyCondition?.lastTransitionTime, scheduled?.lastTransitionTime, terminated?.finishedAt, metadata.creationTimestamp]
            .reduce((latest, value) => Math.max(latest, Date.parse(value) || 0), 0),
        affected: health === 'failed' || health === 'pending',
        restarts: containers.reduce((total, container) => total + (container.restartCount || 0), 0),
        containers,
    };
}

const healthOrder = { failed: 0, pending: 1, ready: 2, terminating: 3, completed: 4 };

export function workloadRuntime(workload, pods) {
    const rows = pods.filter(pod => pod.metadata?.uid && pod.metadata.name).map(podRuntimeRow)
        .sort((a, b) => healthOrder[a.health] - healthOrder[b.health] || a.name.localeCompare(b.name));
    const desired = workload?.kind === 'DaemonSet'
        ? workload.status?.desiredNumberScheduled ?? null
        : ['Deployment', 'StatefulSet', 'ReplicaSet'].includes(workload?.kind)
            ? workload.spec?.replicas ?? 1
            : null;
    const ready = rows.filter(row => row.health === 'ready').length;
    const affected = rows.filter(row => row.affected);
    const latest = affected.reduce((latest, row) => (!latest || row.changedAt > latest.changedAt ? row : latest), null);
    const pending = desired === null ? 0 : Math.max(0, desired - ready);
    return { rows, ready, desired, affected: affected.length, latest, pending };
}

export function recentPodEvents(items, uid) {
    return items.filter(event => event.involvedObject?.uid === uid)
        .map(event => ({
            id: event.metadata.uid || event.metadata.name,
            reason: event.reason,
            message: event.message,
            type: event.type,
            time: event.series?.lastObservedTime || event.lastTimestamp || event.eventTime || event.metadata.creationTimestamp,
        }))
        .sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0))
        .slice(0, 10);
}

export function podNetworkRateQuery(podSelector, counter) {
    const scale = counter === 'bytes' ? ' * 8' : '';
    const rate = (metric, direction) => `label_replace(max by (pod) (rate(container_network_${metric}_${counter}_total{${podSelector},interface="eth0"}[5m]))${scale}, "direction", "${direction}", "pod", ".+")`;
    return `${rate('receive', 'in')} or ${rate('transmit', 'out')}`;
}

export function podMetricDisplay(key, series = []) {
    if (key === 'cpu') return { scale: 1000, unit: 'm核' };
    if (key === 'packets') {
        const peak = series.reduce((max, item) => item.data.reduce(
            (seriesMax, [, value]) => Math.max(seriesMax, value), max,
        ), 0);
        if (peak > 0 && peak < 1) return { scale: 60, unit: '包/分钟' };
    }
    return { scale: 1 };
}

function formatMetricNumber(number) {
    const formatted = number.toFixed(2);
    return number > 0 && formatted === '0.00' ? '<0.01' : formatted;
}

export function formatPodMetric(value, key, scale = 1) {
    const sample = Array.isArray(value) ? value.at(-1) : value;
    if (sample == null || !Number.isFinite(Number(sample))) return '-';
    const number = Number(sample) * scale;
    if (key !== 'bandwidth') return formatMetricNumber(number);
    if (number >= 1e6) return formatMetricNumber(number / 1e6) + ' Mbps';
    if (number >= 1e3) return formatMetricNumber(number / 1e3) + ' Kbps';
    return formatMetricNumber(number) + ' bps';
}
