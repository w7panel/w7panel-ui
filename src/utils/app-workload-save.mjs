import { applyTemplateAppEdit } from './template-app-edit.mjs';
import { getSchedulingGroup, GROUP_NAMESPACE_LABEL, loadAppGroup } from './appgroup.ts';
import { podTemplateChanges } from './workload-resources.mjs';

// The same sparse Pod patch drives both the live edit and future upgrades.
// Merge patches delete null values, so persist explicit clears as empty strings.
function podOverride(template) {
    const changes = {};
    const fields = { ...template.spec?.resources, annotations: template.metadata?.annotations };
    for (const [kind, values] of Object.entries(fields)) {
        if (values) changes[kind] = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v == null ? '' : String(v)]));
    }
    return changes;
}

export async function saveWithPodOverrides({ client, panel, app, template, group, workload }, save) {
    const changes = podOverride(template);
    if (!Object.keys(changes).length) return save();
    // 只有同空间且实际参与本组调度的应用才会经过 Pod 模板准入。
    const { namespace, name, uid, resourceVersion } = app.metadata;
    const owner = getSchedulingGroup(app, namespace);
    if (!owner) return save();
    group ??= await loadAppGroup(client, namespace, owner);
    const install = group?.spec?.install;
    if (!install?.isHelm && !install?.zpkUrl && !['helm', 'zpk'].includes(install?.type)) return save();
    if (!uid || !resourceVersion || !group.metadata.uid || group.metadata.deletionTimestamp || app.metadata.deletionTimestamp
        || owner !== group.metadata.name || group.metadata.labels?.[GROUP_NAMESPACE_LABEL] !== namespace) {
        throw new Error('应用或所属应用组已变化，请刷新后重试');
    }
    const path = '/namespaces/' + encodeURIComponent(namespace) + '/workloads/' + app.kind.toLowerCase() + 's/'
        + encodeURIComponent(name) + '/pod-resources';
    const body = { uid, resourceVersion, groupUID: group.metadata.uid, changes };
    if (workload) body.workload = workload;
    const result = await panel.patch(path, body, { noAlert: true, loading: false });
    if (result?.data?.metadata?.uid !== uid) throw new Error('未确认资源配置保存结果，请刷新后核对');
    return result;
}

export async function updateAppWorkload(client, path, baseline, edited, validate, { uid, panel } = {}) {
    for (let attempt = 0; attempt < 3; attempt++) {
        const { data: latest } = await client.get(path);
        if (uid && latest.metadata.uid !== uid) throw new Error('应用已重新创建，请刷新后重试');
        const data = applyTemplateAppEdit(latest, baseline, edited);
        data.spec.volumeClaimTemplates = latest.spec.volumeClaimTemplates;
        validate(data);
        try {
            const changes = latest.spec.template ? podTemplateChanges(latest.spec.template, data.spec.template) : {};
            return await saveWithPodOverrides({ client, panel, app: latest, template: changes, workload: data },
                () => client.put(path, data, { loading: false, noAlert: attempt < 2 }));
        } catch (error) {
            if (error?.response?.status === 409 && attempt < 2) continue;
            if (error?.config?.noAlert) throw new Error(error.response?.data?.message || error.message || '应用保存失败', { cause: error });
            throw error;
        }
    }
}
