const unschedulable = 'node.kubernetes.io/unschedulable';

export function toleratesCordon(spec) {
    return !!spec?.tolerations?.some(item => item.key === unschedulable);
}

export function setCordonTolerance(spec, enabled) {
    if (enabled === toleratesCordon(spec)) return;
    const rules = spec.tolerations || [];
    spec.tolerations = enabled
        ? [...rules, { key: unschedulable, operator: 'Exists', effect: 'NoSchedule' }]
        : rules.filter(item => item.key !== unschedulable);
}

export function schedulingSummary(spec) {
    const terms = spec?.affinity?.nodeAffinity?.requiredDuringSchedulingIgnoredDuringExecution?.nodeSelectorTerms || [];
    const nodes = terms.map(term => [...(term.matchExpressions || []), ...(term.matchFields || [])].map(rule => {
        const values = rule.values?.join('、') || '';
        if (rule.operator === 'In') return rule.key + '=' + values;
        return [rule.key, rule.operator, values].filter(Boolean).join(' ');
    }).join('、')).filter(Boolean).join(' 或 ');
    const selectors = Object.entries(spec?.nodeSelector || {}).map(([key, value]) => key + '=' + value);
    const target = [spec?.nodeName, ...selectors, nodes].filter(Boolean).join('、');
    return '调度节点：' + (target || '未指定') + ' / ' + (toleratesCordon(spec) ? '容忍节点封锁' : '不容忍节点封锁');
}

// Use a merge patch with a version precondition so clearing the last condition
// removes the required selector without replacing unrelated affinity rules.
export function schedulingPatch(workload, affinity, tolerate) {
    const original = workload.spec.template.spec;
    const spec = {};
    if (tolerate !== toleratesCordon(original)) {
        spec.tolerations = original.tolerations;
        setCordonTolerance(spec, tolerate);
    }
    const required = 'requiredDuringSchedulingIgnoredDuringExecution';
    const previous = original.affinity?.nodeAffinity?.[required];
    const next = affinity?.nodeAffinity?.[required];
    if (JSON.stringify(previous) !== JSON.stringify(next)) {
        spec.affinity = { nodeAffinity: { [required]: next || null } };
    }
    if (!Object.keys(spec).length) return null;
    return { metadata: { resourceVersion: workload.metadata.resourceVersion }, spec: { template: { spec } } };
}
