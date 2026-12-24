const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function validHost(host) {
    return host.length <= 253 && host.split('.').every(label => dnsLabel.test(label));
}

// Keep the model as a complete host. Only the part between the literals is editable.
export function domainFragment(template, host) {
    const [prefix, suffix] = template.split('*');
    if (!host || !host.startsWith(prefix) || !host.endsWith(suffix)) return '';
    return host.slice(prefix.length, host.length - suffix.length);
}

export function domainWhiteRule(host, list) {
    return list.reduce((best, rule) =>
        host.endsWith('.' + rule.domain) && (!best || rule.domain.length > best.domain.length) ? rule : best, null);
}

export function domainTemplateError(template, host, whiteList = []) {
    if (!template) return '';
    if (template.split('*').length !== 2 || !validHost(template.replace('*', 'x'))) {
        return '应用组域名模板无效，请联系管理员';
    }
    if (!host) return '请输入域名片段';
    if (!dnsLabel.test(domainFragment(template, host)) || !validHost(host)) {
        return `域名不符合模板 ${template}，请填写一段小写字母、数字或连字符，首尾不能是连字符`;
    }
    const rule = domainWhiteRule(host, whiteList);
    if (whiteList.length && (!rule || (rule.prefixRandom && rule !== domainWhiteRule(template, whiteList)))) {
        return '域名模板与管理员设置的域名白名单不匹配，请联系管理员';
    }
    return '';
}
