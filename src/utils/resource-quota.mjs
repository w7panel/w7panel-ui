const MB = 1024 ** 2;

// Keep Kubernetes quantities in base units (bytes, cores, bits/s) until display.
export function quantity(raw) {
  if (raw == null || raw === '') return 0;
  const match = String(raw).trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+))([a-zA-Z]+|[eE][+-]?\d+)?$/);
  if (!match) return NaN;
  const [, number, suffix = ''] = match;
  if (/^[eE][+-]?\d+$/.test(suffix)) return Number(number + suffix);
  const factors = { '': 1, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6,
      G: 1e9, T: 1e12, P: 1e15, E: 1e18, Ki: 1024, Mi: MB, Gi: MB * 1024,
      Ti: 1024 ** 4, Pi: 1024 ** 5, Ei: 1024 ** 6 };
  return Number(number) * factors[suffix];
}

export const rootfsDisk = 'rootfs-disk-size';
export const quotaFields = [
  { key: 'cpu', label: 'CPU', units: ['核', 'm'] },
  { key: 'memory', label: '内存', units: ['Gi', 'Mi', 'G', 'M', 'Ki', 'Ti', 'B'] },
  { key: 'egress-bandwidth', label: '带宽' },
  { key: rootfsDisk, label: '系统盘', units: ['Gi', 'Mi', 'G', 'M', 'Ki', 'Ti', 'B'] },
  { key: 'pods', label: '并发数', unit: '个' },
];
export const quotaKeys = [
  ...quotaFields.map((item) => item.key),
  'ingress-bandwidth',
];
// Keep the Kubernetes quantity intact, including decimal vs binary units.
// A quantity without a suffix is bytes for memory/disk and bits/s for bandwidth.
function quotaInput(key, raw = '', checked = false) {
  // Kubernetes 可能把 1000 个 Pod 规范化为 1k，输入框统一显示实际个数。
  if (key === 'pods' && raw !== '' && Number.isFinite(quantity(raw))) raw = String(quantity(raw));
  const units = quotaFields.find((field) => field.key === key)?.units;
  const match = String(raw).match(/^(\d+(?:\.\d+)?)([a-zA-Z]*)$/);
  const value = match ? match[1] : String(raw);
  let unit = match?.[2] || '';
  if (key.includes('bandwidth') && value === '') unit = 'M';
  if (units && !unit) unit = value === '' ? units[0] : key === 'cpu' ? '核' : 'B';
  return {
    checked, value, unit,
    units: units && !units.includes(unit) ? [...units, unit] : units,
  };
}

export function createQuotaForm(limits = {}) {
  const values = limits.resources || {};
  const covered = limits.coveredResources || [];
  const quotas = {};
  for (const key of quotaKeys) {
    quotas[key] = quotaInput(key, values[key], covered.includes(key));
  }
  const splitBandwidth =
    covered.includes('ingress-bandwidth') !== covered.includes('egress-bandwidth') ||
    values['ingress-bandwidth'] !== values['egress-bandwidth'];
  return { quotas, splitBandwidth };
}

export function buildQuotaLimits(form, limits = {}) {
  const values = { ...limits.resources };
  // Keep the original order and any resource types not exposed in the form.
  const covered = new Set(limits.coveredResources || []);
  for (const key of quotaKeys) {
    const row = form.quotas[key];
    if (key === 'ingress-bandwidth' && !form.splitBandwidth) continue;
    if (row.checked) covered.add(key);
    else covered.delete(key);
    const suffix = ['核', 'B'].includes(row.unit) ? '' : row.unit;
    const input = row.value + suffix;
    const changed = input !== String(values[key] ?? '');
    // 未选中的合法输入也要保存。禁用空输入时不清空已有值。
    if (!row.checked && (!row.value || !changed)) continue;
    if (key === 'pods' && (!/^\d+$/.test(row.value) || Number(row.value) < 1 || !Number.isSafeInteger(Number(row.value)))) {
      if (!row.checked) continue;
      return { error: '并发数必须为正整数' };
    }
    // Preserve the source spelling of an unchanged canonical count, e.g. 1k.
    if (key === 'pods' && Number(row.value) === quantity(values[key])) continue;
    if (!changed && row.value && quantity(input) > 0) continue;
    if (!/^\d+(\.\d+)?$/.test(row.value) || !Number.isFinite(Number(row.value)) || Number(row.value) <= 0) {
      if (!row.checked) continue;
      return { error: '请填写大于 0 的配额值' };
    }
    values[key] = input;
  }
  if (!form.splitBandwidth) {
    if (covered.has('egress-bandwidth')) covered.add('ingress-bandwidth');
    else covered.delete('ingress-bandwidth');
    if (values['egress-bandwidth'] === undefined) delete values['ingress-bandwidth'];
    else values['ingress-bandwidth'] = values['egress-bandwidth'];
  }
  return { coveredResources: [...covered], resources: values };
}
