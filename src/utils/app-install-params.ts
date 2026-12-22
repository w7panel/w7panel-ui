// Both the installer and the Install diff need the same initial value for
// older packages which encode a single-choice list in values_text.
export function installParamDefaults(param: { type?: string; options?: string[]; values_text?: string }) {
    const value = param.values_text || '';
    if (!Array.isArray(param.options) && (!param.type || ['text', 'select'].includes(param.type))
        && /^([^|]+\|)+[^|]+$/.test(value)) {
        const options = value.split('|');
        return { type: 'select', options, value: options[0] };
    }
    return { type: param.type || 'text', options: Array.isArray(param.options) ? param.options : [], value };
}
