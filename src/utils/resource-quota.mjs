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
  { key: 'cpu', label: 'CPU', unit: '核' },
  { key: 'memory', label: '内存', unit: 'Gi' },
  { key: 'egress-bandwidth', label: '带宽', unit: 'Mbps' },
  { key: rootfsDisk, label: '系统盘', unit: 'Gi' },
  { key: 'pods', label: '并发数', unit: '个' },
];
export const quotaKeys = [
  ...quotaFields.map((item) => item.key),
  'ingress-bandwidth',
];

function quotaSuffix(key) {
  if (key === 'memory' || key === rootfsDisk) return 'Gi';
  if (key.endsWith('-bandwidth')) return 'M';
  return '';
}

// 输入框只显示固定单位。无后缀的容量、带宽仍按字节、bit/s 换算。
const decimal = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 20 });
function quotaValue(key, raw) {
  if (raw == null || raw === '') return '';
  const value = quantity(raw) / quantity('1' + quotaSuffix(key));
  if (!Number.isFinite(value)) return String(raw);
  return decimal.format(key === 'cpu' ? Number(value.toPrecision(15)) : value);
}

export function createQuotaForm(limits = {}) {
  const values = limits.resources || {};
  const covered = limits.coveredResources || [];
  const quotas = {};
  for (const key of quotaKeys) {
    quotas[key] = { checked: covered.includes(key), value: quotaValue(key, values[key]) };
  }
  const up = quotas['egress-bandwidth'], down = quotas['ingress-bandwidth'];
  const splitBandwidth = up.checked !== down.checked || values['ingress-bandwidth'] !== values['egress-bandwidth'];
  // YAML 中未启用方向的历史值不应被误作当前限额，原值留在 limits，未编辑时不更新。
  if (up.checked !== down.checked) {
    const inactive = up.checked ? down : up;
    inactive.value = '';
  }
  return { quotas, splitBandwidth };
}

export function buildQuotaLimits(form, limits = {}) {
  const values = { ...limits.resources };
  // Keep the original order and any resource types not exposed in the form.
  const covered = new Set(limits.coveredResources || []);
  for (const key of quotaKeys) {
    const row = form.quotas[key];
    if (key === 'ingress-bandwidth' && !form.splitBandwidth) continue;
    const split = form.splitBandwidth && key.endsWith('-bandwidth');
    const value = split && row.checked && row.value === '' ? '0' : row.value;
    // AppGroup 仅允许正数加入 coveredResources。空方向保留 0，不限制该方向。
    if (row.checked && Number(value) > 0) covered.add(key);
    else covered.delete(key);
    if (key === 'pods' && (!/^\d+$/.test(value) || Number(value) < 1 || !Number.isSafeInteger(Number(value)))) {
      if (!row.checked) continue;
      return { error: '并发数必须为正整数' };
    }
    if (!/^\d+(\.\d+)?$/.test(value) || !Number.isFinite(Number(value)) || (!split && Number(value) === 0)) {
      if (!row.checked) continue;
      return { error: split ? '上下行带宽必须为非负数' : '请填写大于 0 的配额值' };
    }
    // 回显未改动时保留 YAML 原始值及精度，禁用的有效输入仍可单独保存。
    if (value !== quotaValue(key, values[key])) {
      values[key] = Number(value) === 0 ? '0' : value + quotaSuffix(key);
    }
  }
  if (!form.splitBandwidth) {
    if (covered.has('egress-bandwidth')) covered.add('ingress-bandwidth');
    else covered.delete('ingress-bandwidth');
    if (values['egress-bandwidth'] === undefined) delete values['ingress-bandwidth'];
    else values['ingress-bandwidth'] = values['egress-bandwidth'];
  }
  return { coveredResources: [...covered], resources: values };
}
