import { applyPodResources, resourceForm } from './workload-resources.mjs';
import { setCordonTolerance, toleratesCordon } from './workload-scheduling.mjs';

export const workloadKinds = {
    apps: [
        { value: 'deployments', label: '无状态应用' },
        { value: 'statefulsets', label: '有状态应用' },
        { value: 'daemonsets', label: '守护进程应用' },
    ],
    batch: [
        { value: 'cronjobs', label: '周期执行' },
        { value: 'jobs', label: '单次执行' },
    ],
};

export function identifierLimit(kind) {
    // CronJob 控制器需要预留 11 个字符作为生成的 Job 名称后缀。
    return kind === 'cronjobs' ? 52 : 63;
}

export function validIdentifier(name, kind) {
    return !!name && name.length <= identifierLimit(kind) && /^[a-z](?:[a-z0-9-]*[a-z0-9])?$/.test(name);
}

export function podSettings(template, apiGroup) {
    const spec = template?.spec;
    const resources = resourceForm(spec?.resources, template?.metadata?.annotations || {}, apiGroup === 'batch');
    return {
        resources,
        affinity: spec?.affinity,
        tolerateCordon: toleratesCordon(spec),
    };
}

export function applyPodSettings(template, settings) {
    const spec = template.spec;
    applyPodResources(template, settings.resources);
    if (settings.affinity && Object.keys(settings.affinity).length) {
        spec.affinity = JSON.parse(JSON.stringify(settings.affinity));
    } else if (settings.affinity) {
        delete spec.affinity;
    }
    setCordonTolerance(spec, settings.tolerateCordon);
}

export function workloadReferenceError(workload, previous) {
    const spec = workload.template.spec;
    if (!spec.containers?.length) return '至少保留一个普通容器';
    const volumes = spec.volumes || [];
    const names = new Set(volumes.map(volume => volume.name));
    if (names.size !== volumes.length) return '数据卷名称重复';
    for (const claim of workload.volumeClaimTemplates || []) names.add(claim.metadata?.name);
    const containers = [...spec.containers, ...(spec.initContainers || [])];
    const current = new Set(containers.map(container => container.name));
    if (current.size !== containers.length) return '容器名称重复';
    const old = previous?.template?.spec || {};
    const before = new Set([...(old.containers || []), ...(old.initContainers || [])].map(container => container.name));
    for (const container of containers) {
        for (const mount of [...(container.volumeMounts || []), ...(container.volumeDevices || [])]) {
            if (!names.has(mount.name)) return `容器 ${container.name} 引用了不存在的数据卷 ${mount.name}`;
        }
        for (const env of container.env || []) {
            const target = env.valueFrom?.resourceFieldRef?.containerName;
            if (target && before.has(target) && !current.has(target)) return `容器 ${container.name} 的变量 ${env.name} 引用了已删除的容器 ${target}`;
        }
    }
    return '';
}

export async function workloadMirrors(client, namespace) {
    const { data } = await client.get('/api/v1/namespaces/' + namespace + '/secrets?fieldSelector=type=kubernetes.io/dockerconfigjson')
        .catch(() => ({}));
    const options = (data?.items || []).map(item => {
        const value = item.metadata.name;
        let label = value;
        let namespace = '';
        try {
            const config = JSON.parse(atob(item.data?.['.dockerconfigjson'] || ''));
            label = Object.keys(config.auths || {})[0] || value;
            namespace = atob(item.data?.namespace || '');
        } catch {
            // 无法解析仓库地址时仍允许按 Secret 名称选择。
        }
        return { value, label, namespace };
    });
    return [{ value: '', label: '无', namespace: '' }, ...options];
}
