<template>
  <div>
    <div class="bg-white padding-20">
      <a-table :data="rows" :loading="loading" row-key="name" :pagination="false" :bordered="false" :scroll="{ x: 1250 }">
        <template #columns>
          <a-table-column title="分组名称" :width="156">
            <template #cell="{record}">
              <a-link @click="$emit('open', record.name)">{{ record.title }}</a-link>
              <div class="hint" v-if="record.title !== record.name">{{ record.name }}</div>
            </template>
          </a-table-column>
          <a-table-column title="周期执行" data-index="cronJobCount" :width="90" />
          <a-table-column title="单次执行" data-index="jobCount" :width="90" />
          <a-table-column title="资源配额">
            <template #cell="{record: {group}}">
              <a-popover v-if="quotaRows(group).length" position="top" @popup-visible-change="showUsage(group, $event)">
                <span class="quota-text">{{ quotaText(group) }}</span>
                <template #content>
                  <div>已分配 / 实际使用 / 总额 / 剩余 / 待准入</div>
                  <div v-for="item in quotaRows(group)" :key="item.name">
                    {{ item.name }}：{{ item.allocated }} / {{ item.used }} / {{ item.limit }} / {{ item.remaining }} / {{ item.pending }}
                  </div>
                  <div v-if="group.spec.scheduling.resourceLimits.coveredResources.includes('ephemeral-storage')" class="hint">{{ systemDiskNote }}</div>
                </template>
              </a-popover>
              <span v-else>未限制</span>
              <a-link v-if="canEditQuota(group)" class="quota-edit" @click="openQuota(group)">修改</a-link>
              <a-tag v-if="group.status?.scheduling?.phase === 'OverQuota'" color="red">已超额</a-tag>
              <a-tag v-else-if="group.status?.scheduling?.phase === 'InvalidResources'" color="red">资源声明无效，暂停新增准入</a-tag>
            </template>
          </a-table-column>
          <a-table-column title="排队策略" :width="110">
            <template #cell="{record}">{{ queueingLabel(record.group.spec?.scheduling) }}</template>
          </a-table-column>
          <a-table-column title="放置策略" :width="110">
            <template #cell="{record}">{{ placementLabel(record.group.spec?.scheduling?.placementStrategy) }}</template>
          </a-table-column>
          <a-table-column title="节点选择 / 容忍污点" :width="164">
            <template #cell="{record: {group}}">
              <div class="node-labels" :title="labelText(group.spec?.scheduling?.nodeLabels)">{{ labelText(group.spec?.scheduling?.nodeLabels) }}</div>
              <div class="hint">容忍污点 {{ group.spec?.scheduling?.tolerations?.length || 0 }} 条</div>
            </template>
          </a-table-column>
          <a-table-column title="操作" fixed="right" :width="248">
            <template #cell="{record: {group}}">
              <a-space class="group-actions" :size="4">
                <a-link @click="$emit('open', group.metadata.name)">查看任务</a-link>
                <a-link v-if="permission.includes('app/jobgroups/edit')" @click="openYaml(group)">YAML</a-link>
                <a-link v-if="canEdit(group)" @click="editGroup(group)">编辑</a-link>
                <a-popconfirm v-if="canDeleteGroup(group)"
                  content="删除分组会清理显式绑定的资源，包括仅在模板中绑定的资源。仅按 Helm 发布名关联的资源会保留，因配额排队的副本和任务将恢复，手动暂停的任务保持暂停。确定继续吗？"
                  @ok="deleteGroup(group)">
                  <a-link status="danger">删除</a-link>
                </a-popconfirm>
              </a-space>
            </template>
          </a-table-column>
        </template>
        <template #empty><a-empty description="暂无任务分组" /></template>
      </a-table>
    </div>
    <resource-quota-modal v-if="editQuota" :title="editQuota.title + ' · 资源配额'" :edit="editQuota"
      :save="saveQuota" @cancel="editQuota = null" />
    <a-drawer
      :visible="form.show" unmount-on-close
      :title="form.exists ? '编辑分组' : '新增分组'"
      width="min(760px, 100vw)"
      @ok="saveGroup"
      @cancel="form.show = false"
    >
      <a-form :model="form" auto-label-width>
        <a-form-item label="分组名称" required>
          <a-input v-model="form.title" placeholder="请输入分组名称" @input="titleInput" />
        </a-form-item>
        <a-form-item label="分组标识" required>
          <div class="field-list">
            <a-input v-model="form.name" :disabled="form.exists" placeholder="例如 batch-cpu" @input="form.manual = true" />
            <div v-if="!form.exists" class="hint">最多 63 个字符，以小写字母开头，可包含小写字母、数字和短横线，不能以短横线结尾。</div>
          </div>
        </a-form-item>
        <div class="df jc-c">
          <a-button type="text" :aria-expanded="showExtra" @click="showExtra = !showExtra">
            <span>高级设置</span>
            <icon-up v-if="showExtra" class="fs-16 ml-4" />
            <icon-down v-else class="fs-16 ml-4" />
          </a-button>
        </div>
        <div v-show="showExtra" class="mt-20">
          <a-form-item label="放置策略" extra="集中放置为同组下所有 POD 调度到同一个节点，打散分布则为自由调度。">
            <a-radio-group v-model="form.placementStrategy">
              <a-radio value="binpack">集中放置</a-radio>
              <a-radio value="spread">打散分布</a-radio>
            </a-radio-group>
          </a-form-item>
          <a-form-item label="排队策略" extra="配额不足时，开启后新任务排队等待，关闭后拒绝本次执行。">
            <a-checkbox v-model="form.queueing">开启排队</a-checkbox>
          </a-form-item>
          <a-form-item label="节点选择">
            <node-select v-if="form.show" class="field-list" :labels="form.nodeLabels" @select="form.nodeLabels = $event" />
          </a-form-item>
          <a-form-item label="容忍污点">
            <a-checkbox v-model="form.tolerateNodes">容忍节点不可连接、不可调度</a-checkbox>
          </a-form-item>
        </div>
      </a-form>
    </a-drawer>
    <yaml-drawer
      :show="yamlData.show"
      :title="yamlData.title"
      :data="yamlData.data"
      :disabled="true"
      :nofooter="true"
      @cancel="yamlData.show = false"
    />
  </div>
</template>

<script>
  import { k8sproxy, panelApi } from '@/utils/api';
  import { IMAGE_BUILD_GROUP, clusterGroupName, getAppGroupTitle, getAppGroupApi, newBatchGroup, isBatchGroup, isSystemBatchGroup, hasAppGroupAttribute } from '@/utils/appgroup';
  import yamlDrawer from '@/components/yaml-drawer.vue';
  import nodeSelect from '@/components/node/node-select.vue';
  import { quotaFields, quantity } from '@/utils/resource-quota.mjs';
  import ResourceQuotaModal from '@/components/resource-quota-modal.vue';
  import { groupQuotaForm, saveGroupQuotas, observeGroupUsage, formatQuotaValue, systemDiskNote } from '@/utils/app-overview.mjs';
  import { useNamespaceStore } from '@/store';
  import { getPermission } from '@/utils/auth';

  const nodeTolerations = [
    { key: 'node.kubernetes.io/unreachable', operator: 'Exists', effect: 'NoExecute' },
    { key: 'node.kubernetes.io/unschedulable', operator: 'Exists', effect: 'NoSchedule' },
  ];

  function matchesToleration(item, rule) {
    return item.key === rule.key && item.operator === rule.operator && item.effect === rule.effect;
  }

  function missingNodeTolerations(items = []) {
    return nodeTolerations.filter((rule) => !items.some((item) => matchesToleration(item, rule)));
  }

  export default {
    props: {
      loading: Boolean,
      rows: { type: Array, required: true },
    },
    emits: ['open', 'refresh', 'saved', 'deleted'],
    components: { yamlDrawer, nodeSelect, ResourceQuotaModal },
    data() {
      return {
        namespaceActive: '',
        liveUsage: {}, usageGroup: '', stopUsage: null, systemDiskNote,
        permission: [],
        editQuota: null,
        showExtra: false,
        yamlData: { show: false, title: '', data: {} },
        form: {
          show: false,
          exists: false,
          name: '',
          queueing: true,
          strategy: 'BestEffortFIFO',
          placementStrategy: 'binpack',
          title: '',
          nodeLabels: {},
          tolerateNodes: false,
        },
      };
    },
    created() {
      this.namespaceActive = useNamespaceStore().namespace;
      this.permission = getPermission() || [];
    },
    deactivated() { this.stopUsage?.(); },
    beforeUnmount() { this.stopUsage?.(); },
    methods: {
      showUsage(group, visible) {
        const key = group.metadata.uid || group.metadata.name;
        if (!visible && key !== this.usageGroup) return;
        this.stopUsage?.();
        this.liveUsage = {};
        this.usageGroup = visible ? key : '';
        if (!visible) return;
        const keys = group.spec.scheduling.resourceLimits.coveredResources;
        const repeat = keys.some(key => ['ingress-bandwidth', 'egress-bandwidth', 'ephemeral-storage'].includes(key));
        if (!repeat && !keys.includes('cpu') && !keys.includes('memory')) return;
        this.stopUsage = observeGroupUsage(panelApi, this.namespaceActive, group.metadata.name, data => { this.liveUsage = data; }, repeat);
      },
      canEdit(group) {
        return this.permission.includes('app/jobgroups/edit') && isBatchGroup(group) && !isSystemBatchGroup(group);
      },
      canEditQuota(group) {
        // 镜像构建允许独立调整配额，普通分组编辑和任务创建仍受系统分组保护。
        return this.canEdit(group) || (this.permission.includes('app/jobgroups/edit') && isSystemBatchGroup(group) &&
          group.metadata.name === clusterGroupName(this.namespaceActive, IMAGE_BUILD_GROUP.name));
      },
      canDeleteFromGroup(group) {
        return this.permission.includes('app/jobgroups/delete') && isBatchGroup(group) &&
          !hasAppGroupAttribute(group, 'deny-delete');
      },
      canDeleteGroup(group) {
        return this.canDeleteFromGroup(group) &&
          !group.spec?.install && !group.spec?.addon && !group.metadata.labels?.['w7panel.com/parent'] &&
          !group.metadata.annotations?.['w7panel.com/uninstall-crds'];
      },
      queueingLabel(policy) {
        if (policy?.queueingStrategy === 'Disabled') return '已关闭';
        return policy?.resourceLimits?.coveredResources?.length ? '已开启' : '未设置配额';
      },
      placementLabel(value) {
        return value === 'spread' ? '打散分布' : '集中放置';
      },
      labelText(labels) {
        return (
          Object.entries(labels || {})
            .map(([key, value]) => key + '=' + value)
            .join('，') || '未指定'
        );
      },
      quotaText(group) {
        const { coveredResources: keys, resources } = group.spec.scheduling.resourceLimits;
        const result = [];
        const order = ['cpu', 'memory', 'egress-bandwidth', 'ingress-bandwidth', 'ephemeral-storage', 'pods'];
        for (const key of new Set([...order, ...keys])) {
          if (!keys.includes(key)) continue;
          const value = resources?.[key];
          if (key === 'egress-bandwidth' || key === 'ingress-bandwidth') {
            const same = ['egress-bandwidth', 'ingress-bandwidth'].every(k => keys.includes(k) && quantity(resources?.[k]) === quantity(value));
            if (same && key === 'ingress-bandwidth') continue;
            const direction = same ? '' : key === 'egress-bandwidth' ? '上行' : '下行';
            result.push(direction + (value == null ? '-' : quantity(value) / 1e6 + 'Mbps'));
          } else if (key === 'cpu') result.push(value == null ? '-' : quantity(value) + '核');
          else if (key === 'pods') result.push(value == null ? '-' : quantity(value) + '个');
          else result.push((order.includes(key) ? '' : key + ' ') + (value ?? '-'));
        }
        return result.join('/');
      },
      quotaRows(group) {
        const limits = group?.spec?.scheduling?.resourceLimits || {};
        const resources = group?.status?.scheduling?.resources;
        const usage = this.usageGroup === (group.metadata.uid || group.metadata.name) ? this.liveUsage : {};
        return (limits.coveredResources || []).map((name) => {
          const bandwidth = name === 'egress-bandwidth' || name === 'ingress-bandwidth';
          const display = value => {
            if (value == null) return '-';
            if (bandwidth || name === 'ephemeral-storage') return formatQuotaValue(name, quantity(value));
            return value;
          };
          return {
            name: bandwidth ? (name === 'egress-bandwidth' ? '上行带宽' : '下行带宽')
              : quotaFields.find((field) => field.key === name)?.label || name,
            limit: display(limits.resources?.[name]),
            allocated: display(resources?.allocated?.[name] ?? '0'),
            used: display(usage[name]),
            remaining: display(resources?.remaining?.[name]),
            pending: display(resources?.pending?.[name] ?? '0'),
          };
        });
      },
      openYaml(group) {
        this.yamlData = { show: true, title: group.metadata.name + ' YAML', data: group };
      },
      openQuota(group) {
        if (!this.canEditQuota(group)) return;
        const { name, uid, resourceVersion } = group.metadata;
        this.editQuota = {
          title: getAppGroupTitle(group),
          record: { kind: 'AppGroup', path: getAppGroupApi(name), uid, resourceVersion, scheduling: group.spec?.scheduling, defaultPlacement: 'binpack' },
          form: groupQuotaForm(group, 'AppGroup'), saving: false, stale: false, error: '',
        };
      },
      async saveQuota() {
        const edit = this.editQuota;
        if (!edit || edit.saving || edit.stale) return false;
        const group = this.rows.find(row => row.group.metadata.uid === edit.record.uid)?.group;
        if (!this.canEditQuota(group)) {
          edit.error = '分组或权限已变化，请刷新后重试';
          return false;
        }
        const pods = edit.form.quotas.pods;
        if (isSystemBatchGroup(group) && (!pods.checked || !(Number(pods.value) >= 1 && Number(pods.value) <= 100))) {
          edit.error = '镜像构建需开启并发数限制，范围为 1 到 100';
          return false;
        }
        edit.saving = true;
        try {
          await saveGroupQuotas(k8sproxy, edit.record, edit.form);
          this.editQuota = null;
          this.$message.success('资源配额已保存');
          this.$emit('refresh');
          return true;
        } catch (err) {
          edit.stale = [404, 409, 422].includes(err.response?.status);
          edit.error = edit.stale ? '分组已变化，请刷新后重试' : err.response?.data?.message || err.message || '配额保存失败';
          return false;
        } finally {
          edit.saving = false;
        }
      },
      async titleInput(title) {
        const form = this.form;
        if (form.exists || form.manual) return;
        const chinese = /[\u4e00-\u9fa5]/g;
        const words = title.match(chinese)?.join('');
        form.name = '';
        if (words) {
          try {
            const { data } = await panelApi.post('/pinyin', { words }, { noAlert: true });
            if (this.form !== form || form.title !== title || form.manual) return;
            let index = 0;
            title = title.replace(chinese, () => data[index++]?.[0]?.[0] || '');
          } catch {
            return; // 转换不可用时仍可手动输入标识。
          }
        }
        const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '');
        form.name = slug.replace(/^(?=\d)/, 'g-').slice(0, 63).replace(/-+$/, '');
      },
      editGroup(group) {
        if (isSystemBatchGroup(group)) return;
        this.showExtra = false;
        this.form = {
          show: true,
          exists: Boolean(group),
          name: group?.metadata?.name || '',
          uid: group?.metadata?.uid,
          generation: group?.metadata?.generation,
          queueing: group?.spec?.scheduling?.queueingStrategy !== 'Disabled',
          strategy: group?.spec?.scheduling?.queueingStrategy || 'BestEffortFIFO',
          placementStrategy: group?.spec?.scheduling?.placementStrategy || 'binpack',
          title: getAppGroupTitle(group),
          manual: false,
          nodeLabels: { ...group?.spec?.scheduling?.nodeLabels },
          tolerateNodes: missingNodeTolerations(group?.spec?.scheduling?.tolerations || []).length === 0,
        };
      },
      async saveGroup() {
        const name = this.form.name;
        const title = this.form.title.trim();
        if (!title) {
          this.$message.error('请填写分组名称');
          return;
        }
        if (!this.form.exists && (!/^[a-z]([-a-z0-9]*[a-z0-9])?$/.test(name) || name.length > 63)) {
          this.$message.error('请填写有效的分组标识');
          return;
        }
        const target = this.form.exists ? name : clusterGroupName(this.namespaceActive, name);
        const old = this.rows.find(row => row.name === target)?.group;
        if (this.form.exists && (!isBatchGroup(old) || old.metadata.name !== name || this.form.uid !== old.metadata.uid ||
            this.form.generation !== old.metadata.generation)) {
          this.$message.error('分组已变化，请刷新后重试');
          return;
        }
        if (!this.form.exists && old) {
          this.$message.error('分组标识已存在，请更换标识');
          return;
        }
        const group = old
          ? JSON.parse(JSON.stringify(old))
          : newBatchGroup(this.namespaceActive, name);
        if (isSystemBatchGroup(group)) {
          this.$message.error('系统分组由对应功能管理，请使用其他分组名称');
          return;
        }
        group.spec.info = { ...group.spec.info, title };
        const path = getAppGroupApi();
        group.spec.scheduling = {
          ...group.spec.scheduling,
          queueingStrategy: this.form.queueing
            ? (this.form.strategy === 'StrictFIFO' ? 'StrictFIFO' : 'BestEffortFIFO')
            : 'Disabled',
          placementStrategy: this.form.placementStrategy,
          nodeLabels: { ...this.form.nodeLabels },
        };
        // 只在切换开关时增删对应规则，保留原有顺序和 tolerationSeconds。
        const tolerations = group.spec.scheduling.tolerations || [];
        const missing = missingNodeTolerations(tolerations);
        if (this.form.tolerateNodes && missing.length) {
          group.spec.scheduling.tolerations = [...tolerations, ...missing];
        } else if (!this.form.tolerateNodes && !missing.length) {
          group.spec.scheduling.tolerations = tolerations.filter((item) =>
            !nodeTolerations.some((rule) => matchesToleration(item, rule))
          );
        }
        await (old
          ? k8sproxy.put(getAppGroupApi(old.metadata.name), group)
          : k8sproxy.post(path, group));
        this.form.show = false;
        this.$emit('saved', group.metadata.name, this.form.exists);
      },
      async deleteGroup(group) {
        if (!this.canDeleteGroup(group)) return;
        const name = group.metadata.name;
        const path = getAppGroupApi(name);
        const { data: current } = await k8sproxy.get(path);
        const meta = current?.metadata;
        if (!this.canDeleteGroup(current) || !meta?.uid || meta.uid !== group.metadata.uid || !meta.resourceVersion ||
            meta.labels?.['w7panel.com/namespace'] !== this.namespaceActive ||
            meta.name !== name || meta.deletionTimestamp) {
          this.$message.error('分组已变化，请刷新后重试');
          return;
        }
        await k8sproxy.delete(path, { data: {
          apiVersion: 'v1', kind: 'DeleteOptions',
          preconditions: { uid: meta.uid, resourceVersion: meta.resourceVersion },
        } });
        this.$emit('deleted');
      },
    },
  };
</script>

<style scoped>
  .node-labels { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .group-actions { white-space: nowrap; }
  .quota-edit { margin-left: 6px; white-space: nowrap; }
  .quota-text { cursor: help; overflow-wrap: anywhere; }
  .hint {
    font-size: 12px;
    color: var(--color-text-3);
  }
  .field-list {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
</style>
