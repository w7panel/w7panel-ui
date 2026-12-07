import { applyTemplateAppEdit } from './template-app-edit.mjs';

export async function updateAppWorkload(client, path, baseline, edited, validate) {
    for (let attempt = 0; attempt < 3; attempt++) {
        const { data: latest } = await client.get(path);
        const data = applyTemplateAppEdit(latest, baseline, edited);
        data.spec.volumeClaimTemplates = latest.spec.volumeClaimTemplates;
        validate(data);
        try {
            return await client.put(path, data, { loading: false, noAlert: attempt < 2 });
        } catch (error) {
            if (error?.response?.status !== 409 || attempt === 2) throw error;
        }
    }
}
