const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const component = fs.readFileSync(path.join(__dirname, '../src/views/cluster/nodes/oversold.vue'), 'utf8')
const script = component.match(/<script setup>([\s\S]*?)<\/script>/)[1].replace(/^import .*$/gm, '')
const setup = new Function('ref', 'reactive', 'onMounted', 'onUnmounted', 'k8sproxy',
  script + '\nreturn { displayPair, status, original, percent, ratioKey, stateKey, draft, save }')
const noop = () => {}
const client = {}
const { displayPair, status, original, percent, ratioKey, stateKey, draft, save } =
  setup(value => ({ value }), value => value, noop, noop, client)

test('CPU uses cores on both sides and preserves missing values', () => {
  assert.equal(displayPair('cpu', '8000m', '12'), '8 核 → 12 核')
  assert.equal(displayPair('cpu', '250m', '0.25'), '0.25 核 → 0.25 核')
  assert.equal(displayPair('cpu', '1001m', '1.001'), '1.001 核 → 1.001 核')
  assert.equal(displayPair('cpu', undefined, '0'), '— → 0 核')
})

test('memory and ephemeral storage always use Gi across Kubernetes quantity formats', () => {
  assert.equal(displayPair('memory', '8388608Ki', '12Gi'), '8.00 Gi → 12.00 Gi')
  assert.equal(displayPair('ephemeral-storage', '1.5Gi', '1536Mi'), '1.50 Gi → 1.50 Gi')
  assert.equal(displayPair('ephemeral-storage', '512Mi', '536870912'), '0.50 Gi → 0.50 Gi')
  assert.equal(displayPair('memory', '1024Gi', '1Ti'), '1024.00 Gi → 1024.00 Gi')
  assert.equal(displayPair('memory', '536870912e0', '0.5Gi'), '0.50 Gi → 0.50 Gi')
})

test('Gi values round to two places and preserve missing values', () => {
  assert.equal(displayPair('memory', '64980594688', '97470892032'), '60.52 Gi → 90.78 Gi')
  assert.equal(displayPair('ephemeral-storage', '894759185526', '894759185526'), '833.31 Gi → 833.31 Gi')
  assert.equal(displayPair('memory', '1.004Gi', '1.005Gi'), '1.00 Gi → 1.01 Gi')
  assert.equal(displayPair('memory', '1.995Gi', '2Gi'), '2.00 Gi → 2.00 Gi')
  assert.equal(displayPair('ephemeral-storage', '1Ki', '1.5Ki'), '0.00 Gi → 0.00 Gi')
  assert.equal(displayPair('memory', '0E', '0Ki'), '0.00 Gi → 0.00 Gi')
  assert.equal(displayPair('memory', null, '2Gi'), '— → 2.00 Gi')
  assert.equal(displayPair('memory', '', undefined), '— → —')
})

test('hugepages continue to choose a shared binary unit without rounding', () => {
  assert.equal(displayPair('hugepages-2Mi', '2048Ki', '4Mi'), '2 MiB → 4 MiB')
  assert.equal(displayPair('hugepages-2Mi', '5e2', '0.5k'), '500 B → 500 B')
  assert.equal(displayPair('hugepages-2Mi', '999m', '1'), '0.999 B → 1 B')
  assert.equal(displayPair('hugepages-2Mi', '9223372036854775806', '9223372036854775807'),
    '9223372036854775806 B → 9223372036854775807 B')
})

test('pod, GPU and custom counters retain their quantities', () => {
  assert.equal(displayPair('pods', '110', '165'), '110 → 165')
  assert.equal(displayPair('nvidia.com/gpu', '1', '2'), '1 → 2')
  assert.equal(displayPair('vendor.com/devices', '1000m', '2'), '1000m → 2')
})

function nodeWithState(key, current, applied) {
  return {
    metadata: { name: 'node-1', uid: 'uid-1', resourceVersion: '42', annotations: {
      [ratioKey]: JSON.stringify({ [key]: 150 }),
      [stateKey]: JSON.stringify({ ratio: { [key]: 150 }, value: { allocatable: { [key]: applied } } }),
    } },
    status: { allocatable: { [key]: current } },
  }
}

test('applied status compares CPU in millicores and other resources as stored', () => {
  assert.equal(status(nodeWithState('cpu', '12', '12000m')), '已生效')
  assert.equal(status(nodeWithState('cpu', '1.001', '1001m')), '已生效')
  assert.equal(status(nodeWithState('cpu', '12', '11999m')), '待生效')
  assert.equal(status(nodeWithState('cpu', '12', undefined)), '待生效')
  assert.equal(status(nodeWithState('memory', '2Gi', '2Gi')), '已生效')
  assert.equal(status(nodeWithState('memory', '2Gi', '2048Mi')), '待生效')
  assert.equal(status(nodeWithState('memory', '1Gi', '1073741825')), '待生效')
  assert.equal(status(nodeWithState('pods', '30', '30')), '已生效')

  const missing = nodeWithState('cpu', '12', '12000m')
  delete missing.status.allocatable.cpu
  assert.equal(status(missing), '待生效')
})

test('unconfigured resources keep their original defaults', () => {
  const node = { metadata: {}, status: { allocatable: { cpu: '250m' } } }
  assert.equal(status(node), '未启用')
  assert.equal(percent(node, 'cpu'), 100)
  assert.equal(displayPair('cpu', original(node, 'cpu'), node.status.allocatable.cpu), '0.25 核 → 0.25 核')
})

test('save still patches only ratios and resource version', async () => {
  const node = nodeWithState('cpu', '12', '12000m')
  draft['uid-1'] = { values: { cpu: 175 }, originalRatio: node.metadata.annotations[ratioKey] }
  client.get = async url => ({ data: url.endsWith('/node-1') ? node : { items: [node] } })
  const writes = []
  client.patch = async (url, payload) => {
    writes.push([url, payload])
    return { data: node }
  }
  await save(node)
  assert.deepEqual(writes, [['/api/v1/nodes/node-1', {
    metadata: { resourceVersion: '42', annotations: { [ratioKey]: '{"cpu":175}' } },
  }]])
})
