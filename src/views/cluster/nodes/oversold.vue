<script setup>
import { onMounted, onUnmounted, reactive, ref } from 'vue'
import { k8sproxy } from '@/utils/api'

const ratioKey = 'oversold.w7panel.w7.com/ratio'
const stateKey = 'oversold.w7panel.w7.com/applied'
const defaults = { cpu: 100, memory: 100 }
const resources = [{ key: 'cpu', label: 'CPU' }, { key: 'memory', label: '内存' }]
const nodes = ref([])
const busy = ref(false)
const error = ref('')
const draft = reactive({})
const saving = reactive({})
const errors = reactive({})
let timer

function requestError(failure) {
  const code = failure.response?.status
  if (code === 403) return '权限不足（403）：当前账号没有相应的节点读取或修改权限。'
  if (code === 409) return '节点数据已变更，请刷新后确认配置再保存。'
  return code ? `节点请求失败（${code}）。` : failure.message || '节点请求失败。'
}

function annotation(node, key) {
  try { return JSON.parse(node.metadata.annotations?.[key] || 'null') }
  catch { return null }
}

function wanted(node) { return annotation(node, ratioKey) || defaults }
function applied(node) { return annotation(node, stateKey) }

function status(node) {
  const config = wanted(node)
  const state = applied(node)
  if (config.cpu === 100 && config.memory === 100 && !state) return '未启用'
  if (!state || config.cpu !== state.ratio?.cpu || config.memory !== state.ratio?.memory) return '待生效'
  const matches = resources.every(({ key }) => {
    const appliedValue = state.value?.allocatable?.[key]
    return appliedValue != null && node.status?.allocatable?.[key] === appliedValue
  })
  return matches ? '已生效' : '待生效'
}

function original(node, key) {
  return applied(node)?.raw?.allocatable?.[key] ?? (status(node) === '未启用' ? node.status?.allocatable?.[key] : null) ?? '—'
}

async function load() {
  if (busy.value) return
  busy.value = true
  try {
    const { data: payload } = await k8sproxy.get('/api/v1/nodes', { noAlert: true })
    nodes.value = payload.items.sort((left, right) => left.metadata.name.localeCompare(right.metadata.name))
    for (const node of nodes.value) {
      const id = node.metadata.uid
      if (!draft[id]?.dirty) draft[id] = { ...wanted(node), originalRatio: node.metadata.annotations?.[ratioKey], dirty: false }
    }
    error.value = ''
  } catch (failure) { error.value = requestError(failure) }
  finally { busy.value = false }
}

async function save(node, reset = false) {
  const { name, uid } = node.metadata
  const { cpu, memory } = reset ? defaults : draft[uid]
  errors[uid] = ''
  if (![cpu, memory].every(value => Number.isInteger(value) && value >= 100 && value <= 200)) {
    errors[uid] = 'CPU 和内存比例必须是 100–200 之间的整数。'
    return
  }
  saving[uid] = true
  try {
    const path = `/api/v1/nodes/${encodeURIComponent(name)}`
    const { data: latest } = await k8sproxy.get(path, { noAlert: true })
    const originalRatio = reset ? node.metadata.annotations?.[ratioKey] : draft[uid].originalRatio
    if (latest.metadata.uid !== uid || latest.metadata.annotations?.[ratioKey] !== originalRatio) {
      draft[uid].dirty = false
      errors[uid] = '节点配置已变更，请确认刷新后的比例再保存。'
      return
    }
    const { data: updated } = await k8sproxy.patch(path, {
      metadata: { resourceVersion: latest.metadata.resourceVersion, annotations: { [ratioKey]: JSON.stringify({ cpu, memory }) } },
    }, {
      noAlert: true,
      headers: { 'Content-Type': 'application/merge-patch+json' },
    })
    nodes.value = nodes.value.map(item => item.metadata.uid === uid ? updated : item)
    draft[uid] = { cpu, memory, originalRatio: updated.metadata.annotations?.[ratioKey], dirty: false }
  } catch (failure) {
    if (failure.response?.status === 409) draft[uid].dirty = false
    errors[uid] = requestError(failure)
  } finally { saving[uid] = false; await load() }
}

onMounted(() => { load(); timer = setInterval(load, 10000) })
onUnmounted(() => clearInterval(timer))
</script>

<template>
  <section class="oversold-panel" aria-label="超卖管理">
    <header class="toolbar">
      <h1>节点资源超卖</h1>
      <button type="button" :disabled="busy" @click="load">{{ busy ? '读取中…' : '刷新节点' }}</button>
    </header>
    <section class="workspace" aria-labelledby="node-settings">
      <div class="section-head">
        <h2 id="node-settings">节点配置</h2>
        <p>CPU 和内存可分别设置为 100–200%。保存后需由超卖 Webhook 在 kubelet 下次上报时应用。</p>
      </div>
      <p class="notice"><strong>超卖提示</strong>　只增加可调度额度，不增加物理资源。内存压力过高时仍可能驱逐 Pod 或触发 OOM。</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="!nodes.length && !error" class="empty-state">{{ busy ? '正在读取节点…' : '暂无节点' }}</p>
      <div v-if="nodes.length" class="table-scroll" role="region" aria-label="节点资源配置表" tabindex="0">
        <table class="data-table" aria-labelledby="node-settings">
          <thead><tr><th scope="col">节点</th><th scope="col">状态</th><th scope="col">CPU</th><th scope="col">内存</th><th scope="col">操作</th></tr></thead>
          <tbody>
            <tr v-for="node in nodes" :key="node.metadata.uid">
              <th scope="row">{{ node.metadata.name }}</th>
              <td><span class="state" :data-state="status(node)">{{ status(node) }}</span></td>
              <td v-for="item in resources" :key="item.key">
                <dl>
                  <dt>节点总量</dt><dd>{{ node.status?.capacity?.[item.key] ?? '—' }}</dd>
                  <dt>可分配</dt><dd>{{ original(node, item.key) }} → {{ node.status?.allocatable?.[item.key] ?? '—' }}</dd>
                </dl>
                <div class="ratio">
                  <label>比例
                    <input v-model.number="draft[node.metadata.uid][item.key]" :form="`ratio-${node.metadata.uid}`"
                      :aria-label="`${node.metadata.name} ${item.label} 比例（%）`" type="number" min="100" max="200" step="1" required
                      :disabled="saving[node.metadata.uid]" @input="draft[node.metadata.uid].dirty = true" /> %
                  </label>
                  <small>已保存 {{ wanted(node)[item.key] }}%</small>
                </div>
              </td>
              <td class="actions">
                <form :id="`ratio-${node.metadata.uid}`" @submit.prevent="save(node)">
                  <button type="submit" class="primary" :disabled="busy || saving[node.metadata.uid] || !draft[node.metadata.uid].dirty">{{ saving[node.metadata.uid] ? '保存中…' : '保存比例' }}</button>
                  <button type="button" :disabled="busy || saving[node.metadata.uid] || status(node) === '未启用'" @click="save(node, true)">恢复 100%</button>
                  <p v-if="errors[node.metadata.uid]" class="error" role="alert">{{ errors[node.metadata.uid] }}</p>
                </form>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </section>
</template>

<style scoped>
.oversold-panel {
  --accent: rgb(var(--primary-6, 22, 93, 255));
  --surface: var(--color-bg-2, #fff);
  --fill: var(--color-fill-1, #f7f8fa);
  --border: var(--color-border-2, #e5e6eb);
  --muted: var(--color-text-2, #4e5969);
  padding: 10px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--color-text-1, #1d2129);
  background: var(--surface);
}
* { box-sizing: border-box; }
.toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-bottom: 8px; border-bottom: 1px solid var(--border); }
h1 { margin: 0; color: var(--accent); font-size: 14px; font-weight: 600; }
.workspace { padding-top: 10px; }
.section-head { margin-bottom: 8px; }
.section-head h2 { margin: 0 0 4px; font-size: 16px; }
.section-head p, small, dt { color: var(--muted); }
.section-head p { margin: 0; font-size: 13px; }
.notice, .error, .empty-state { padding: 8px 10px; margin: 0 0 8px; font-size: 13px; }
.notice { background: #fff7e8; color: #754400; }
.error { background: #fff0f1; color: #a12231; }
.empty-state { padding: 16px 10px; border: 1px solid var(--border); color: var(--muted); text-align: center; }
.table-scroll { overflow-x: auto; border: 1px solid var(--border); }
.data-table { width: 100%; min-width: 790px; border-collapse: collapse; font-size: 13px; text-align: left; }
.data-table :is(th, td) { padding: 8px 10px; vertical-align: top; }
.data-table thead { background: var(--fill); color: var(--muted); }
.data-table th { font-weight: 600; }
.data-table tbody tr { border-top: 1px solid var(--border); }
.data-table tbody tr:hover { background: var(--fill); }
.state { display: inline-block; padding: 2px 8px; border-radius: 2px; background: var(--fill); color: var(--muted); white-space: nowrap; }
.state[data-state="已生效"] { background: #e8ffea; color: #176737; }
.state[data-state="待生效"] { background: #fff7e8; color: #754400; }
dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 8px; margin: 0 0 4px; }
dd { margin: 0; font: 12px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; }
.ratio, .ratio label { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.ratio small { white-space: nowrap; }
input, button { min-height: 32px; border: 1px solid var(--border); border-radius: 2px; background: var(--surface); color: inherit; font: inherit; }
input { width: 64px; padding: 3px 6px; }
button { padding: 0 10px; cursor: pointer; white-space: nowrap; }
button:disabled { opacity: .5; cursor: default; }
.primary { border-color: var(--accent); background: var(--accent); color: #fff; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.actions, .data-table thead th:last-child { text-align: right; }
.actions form { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.actions .error { flex-basis: 100%; margin: 0; text-align: left; }
</style>
