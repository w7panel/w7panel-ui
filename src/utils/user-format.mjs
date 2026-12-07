import SHA256 from 'crypto-js/sha256.js';

// Presence of base wins, including explicitly cleared login identifiers.
export function readUserBase(user) {
    const spec = user?.spec || {};
    if (Object.prototype.hasOwnProperty.call(spec, 'base')) return spec.base || {};
    return {
        login: { nickname: spec.cloudNickname || spec.consoleNickname || user?.metadata?.name || '', phone: '' },
        info: { avatar: '' },
    };
}

// Credentials stay outside login and are never copied to labels.
export function buildUserBasePatch(form, passwordHash) {
    const base = { login: { nickname: form.nickname || '', phone: form.phone || '' } };
    if (passwordHash !== undefined) base.passwordHash = passwordHash;
    return base;
}

export function loginLabelValue(value) {
    return value === '' || value.length <= 63 && /^[A-Za-z0-9]([A-Za-z0-9_.-]*[A-Za-z0-9])?$/.test(value)
        ? value : 'sha256-' + SHA256(value).toString().slice(0, 48);
}

// null removes old labels in a merge-patch when an identifier is cleared.
export function buildUserLoginLabels(login, patch = false) {
    const labels = { 'w7panel.com/login-index': '1' };
    for (const key of ['nickname', 'phone']) {
        const value = login[key] || '';
        if (value) labels['w7panel.com/' + key] = loginLabelValue(value);
        else if (patch) labels['w7panel.com/' + key] = null;
    }
    return labels;
}

export function readUserNamespace(user) {
    return user?.metadata?.annotations?.['w7panel.com/namespace'] || user?.metadata?.annotations?.['w7.cc/k3k-namespace'] || user?.metadata?.labels?.['w7.cc/k3k-namespace'] || (user?.metadata?.annotations?.['w7panel.com/user-format'] === '2' ? user?.metadata?.name : ('k3k-' + user?.metadata?.name));
}
