import { createDomainGroups, domainBindings, domainHost } from './app-install-domain-group-values.js';

const storageNames = new Set(['PVC_NAME', 'STORAGE_CLASS_NAME', 'STORAGE_SIZE', 'STORAGE_RW_MODE']);
const domainTemplate = /^%DOMAIN_(HOST|URL|SSL_URL)%$/;

export function storageTemplate(param, name) {
    const key = param.values_text?.match?.(/^%([A-Z_]+)%$/)?.[1];
    if (storageNames.has(key)) return param.values_text;
    return storageNames.has(name) ? '%' + name + '%' : undefined;
}

// Keep native Install fields separate from generic startup parameters. The installer
// also accepts older releases with only an ingressHost or PVC_NAME.
export function installedModule(schema, spec, option, isRoot, definitions, entries, indices) {
    const skipNativeInput = name => {
        const param = definitions.get(name);
        return param?.hidden || param?.module_name || name?.endsWith('_RELEASE_NAME');
    };
    const value = name => option.helmValues?.[name] ?? entries[indices.get(name)]?.value;
    const saved = option.domainGroups || [];
    const templates = [...definitions.values()].filter(p => domainTemplate.test(p.values_text));
    const legacy = templates.find(p => !skipNativeInput(p.name));
    const rules = Array.isArray(schema.ingress) ? schema.ingress : [];
    const ingress = rules.filter(g => !g.hidden && !skipNativeInput(g.domainParam));
    const named = ingress.filter(g => g.domainParam && g.routes?.length);
    const legacyHost = option.ingressHost || (isRoot ? spec.ingressHost : '');
    const legacyName = ['DOMAIN_URL', 'DOMAIN_SSL_URL', 'DOMAIN_HOST'].find(key => !skipNativeInput(key) && value(key));
    const consoleDomain = isRoot && schema.isConsole && schema.deployItems?.some(item => item.siteUrl);
    const requireDomain = (!rules.length || ingress.length > 0) && (!templates.length || !!legacy)
        && !!(schema.requireDomain || consoleDomain || legacy || legacyName || saved.some(g => g.param === 'default') || legacyHost);
    const requirePvc = !skipNativeInput('PVC_NAME') && !!(schema.requirePvc || option.pvcname);
    const pvcname = option.pvcname || value('PVC_NAME') || '';
    const mounts = option.volumesMounts?.length ? option.volumesMounts : schema.volumesMounts || [];
    const volumesMounts = mounts.map(m => ({
        ...m, subPath: option.volumesMounts?.length ? m.subPath ?? '' : option.preSubPath?.[m.mountPath] ?? m.subPath ?? '',
    }));
    const module = {
        isRoot, ingress, requireDomain, requirePvc, requireDomainForce: schema.requireDomainForce,
        requireDomainHttps: schema.requireDomainHttps, volumes: option.volumes || schema.volumes || [], volumesMounts,
    };
    const values = Object.fromEntries([...definitions.keys(), ...indices.keys(), ...Object.keys(option.helmValues || {})]
        .map(key => [key, value(key)]));
    const legacyParam = legacy || (legacyName && { name: legacyName, values_text: '%' + legacyName + '%' });
    const groups = createDomainGroups(ingress, values, saved, [], { ...module, startParams: legacyParam ? [legacyParam] : [] });
    // Older packages may only declare named bindings on the Install.
    if (!named.length && !schema.ingress?.length && saved.some(g => g.param !== 'default')) {
        groups.length = 0;
        for (const group of saved) {
            if (!skipNativeInput(group.param)) groups.push({ ...group, valueParam: group.param, title: group.param, host: group.host || '' });
        }
    }
    const inherited = !isRoot && groups[0]?.param === 'default' && !groups[0].host && !legacyHost;
    const host = inherited ? spec.ingressHost : legacyHost;
    if (!saved.length && groups.length === 1 && host) {
        Object.assign(groups[0], {
            host: domainHost(host),
            autoSSL: !!(groups[0].forceSSL || option.ingressForceHttps || /^https:\/\//i.test(host) || ((isRoot || inherited) && spec.ingressForceHttps)),
            dnsProfileId: isRoot || inherited ? spec.dnsProfileId || '' : '',
        });
    }
    const bindings = domainBindings(groups);
    const primary = bindings.find(g => g.host);
    const domainGroups = bindings.map(g => ({...g, autoResolve: !!(isRoot && g === primary && spec.autoResolve)}));
    if (!rules.length && groups.some(g => g.param !== 'default')) {
        module.ingress = groups.map(g => ({ domainParam: g.param, name: g.title, required: !!g.required, routes: [{}] }));
    }
    const selector = isRoot ? spec.ingressSeletorName || ingress[0]?.name || '' : '';
    const managed = new Set(groups.map(g => g.valueParam));
    if (requirePvc) managed.add('PVC_NAME');
    const env = new Map();
    for (const name of managed) {
        if (skipNativeInput(name)) continue;
        const index = indices.get(name);
        const override = Object.hasOwn(option.helmValues || {}, name);
        if (index != null || override || named.some(g => g.domainParam === name)) {
            env.set(name, { name, index, override, initial: String(value(name) ?? '') });
        }
    }
    return {
        module, managed, env, saved, bindings, groups, selector, hasMounts: !!option.volumesMounts?.length,
        hasOptionHost: !!option.ingressHost,
        input: { pvcname, domainGroups },
    };
}

export function nativeChanges(config, option, spec) {
    const data = config.capture;
    if (!data) return [];
    const { module, input, bindings, saved, selector } = data;
    const fields = [];
    const write = (path, initial, value) => {
        if (value !== initial) fields.push({ name: path, nativePath: path, initial, value });
    };
    const syncEnv = (name, value) => {
        const field = data.env.get(name);
        if (field && field.initial !== value) fields.push({ ...field, value });
    };
    const base = config.optionPath;
    if (module.requirePvc && option.pvcname != null) {
        write(base + '/pvcname', input.pvcname, option.pvcname);
        if (option.pvcname !== input.pvcname) syncEnv('PVC_NAME', option.pvcname);
        const mounts = module.volumesMounts.map((mount, index) => {
            const subPath = option.volumesMounts?.[index]?.subPath ?? mount.subPath;
            if (subPath === mount.subPath) return mount;
            if (data.hasMounts) write(base + '/volumesMounts/' + index + '/subPath', mount.subPath, subPath);
            return { ...mount, subPath };
        });
        if (!data.hasMounts && mounts.some((m, i) => m !== module.volumesMounts[i])) {
            write(base + '/volumesMounts', undefined, mounts);
        }
    }
    if (!bindings.length || !option.domainGroups) return fields;
    const changed = new Map();
    const next = bindings.map((prior, index) => {
        const group = option.domainGroups.find(g => g.param === prior.param);
        if (!group) return prior;
        const binding = { param: prior.param, host: group.host || '', autoSSL: !!group.autoSSL, dnsProfileId: group.dnsProfileId || '' };
        if (binding.host === prior.host && binding.autoSSL === prior.autoSSL && binding.dnsProfileId === prior.dnsProfileId) return prior;
        changed.set(binding.param, binding);
        const key = data.groups[index].valueParam;
        const value = data.env.get(key)?.initial || '';
        const hasScheme = prior.param === 'default' && /^https?:\/\//i.test(value);
        if (!domainTemplate.test(value) && (binding.host !== prior.host || hasScheme && binding.autoSSL !== prior.autoSSL)) {
            const scheme = hasScheme ? (binding.autoSSL ? 'https://' : 'http://') : '';
            syncEnv(key, binding.host ? scheme + binding.host : '');
        }
        return binding;
    });
    if (changed.size) {
        // Retain any bindings the active schema does not expose, including extra attributes.
        const merged = saved.map(g => changed.has(g.param) ? { ...g, ...changed.get(g.param) } : g);
        for (const g of next) if (!saved.some(old => old.param === g.param)) merged.push(g);
        write(base + '/domainGroups', saved, merged);
    }
    const before = bindings.find(g => g.host);
    const after = next.find(g => g.host);
    if (data.hasOptionHost) {
        write(base + '/ingressHost', before?.host || '', after?.host || '');
        write(base + '/ingressForceHttps', !!before?.autoSSL, !!after?.autoSSL);
    }
    if (module.isRoot) {
        write('/spec/ingressHost', before?.host || '', after?.host || '');
        write('/spec/ingressForceHttps', !!before?.autoSSL, !!after?.autoSSL);
        write('/spec/dnsProfileId', before?.dnsProfileId || '', after?.dnsProfileId || '');
        if (spec.autoResolve != null) write('/spec/autoResolve', !!input.domainGroups.find(g => g.host)?.autoResolve, spec.autoResolve);
        if (spec.ingressSeletorName != null && module.ingress.length > 1 && bindings[0].param === 'default') {
            write('/spec/ingressSeletorName', selector, spec.ingressSeletorName);
        }
    }
    return fields;
}
