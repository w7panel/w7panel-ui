<template>
  <div>
    <div v-if="currentGroup" class="bg-white padding-20">
      <div class="heading">
        <strong>系统配置</strong>
        <a-space wrap>
          <a-link v-if="permission.includes('app/jobgroups')" @click="resourcesVisible = true">关联资源（{{ resources.length }}）</a-link>
          <a-link v-if="permission.includes('app/jobgroups/edit')" @click="openYaml()">查看 YAML</a-link>
          <a-link v-if="canEditScheduling()" @click="openSchedulingYaml()">编辑调度 YAML</a-link>
          <a-link v-if="selectedName !== 'image-build' && permission.includes('app/jobgroups/edit')" @click="editGroup(currentGroup)">编辑分组</a-link>
          <a-popconfirm
            v-if="canDeleteGroup(currentGroup)"
            content="删除分组会清理显式绑定的资源，包括仅在模板中绑定的资源。仅按 Helm 发布名关联的资源会保留，因配额排队的副本和任务将恢复，手动暂停的任务保持暂停。确定继续吗？"
            @ok="deleteGroup(currentGroup)"
          >
            <a-link status="danger">删除分组</a-link>
          </a-popconfirm>
          <a-link @click="$emit('refresh')">刷新</a-link>
        </a-space>
      </div>
      <div class="summary">
        <div
          ><small>排队</small
          >{{
            queueingLabel(currentGroup.spec?.scheduling)
          }}</div
        >
        <div
          ><small>Job 放置策略</small
          >{{ placementLabel(currentGroup.spec?.scheduling?.placementStrategy) }}</div
        >
        <div
          ><small>资源配额（已分配 / 实际使用 / 总额 / 剩余 / 待准入）<a-tag v-if="currentGroup.status?.scheduling?.phase === 'OverQuota'" color="red">已超额</a-tag>
          <a-tag v-else-if="currentGroup.status?.scheduling?.phase === 'InvalidResources'" color="red">资源声明无效，暂停新增准入</a-tag></small
          ><p v-for="(item, index) in quotaRows(currentGroup)" :key="index"
            >{{ item.name }}：{{ item.allocated }} / {{ item.used }} / {{ item.limit }} / {{ item.remaining }} / {{ item.pending }}</p
          ><span v-if="!quotaRows(currentGroup).length">未限制</span></div
        >
        <div
          ><small>节点标签</small
          >{{ labelText(currentGroup.spec?.scheduling?.nodeLabels) }}</div
        >
        <div
          ><small>容忍污点</small
          >{{ currentGroup.spec?.scheduling?.tolerations?.length || 0 }} 条</div
        >
      </div>
    </div>
    <a-drawer
      v-if="currentGroup && permission.includes('app/jobgroups')"
      :visible="resourcesVisible"
      :title="selectedName + ' · 关联资源'"
      width="min(1100px, 100vw)"
      :footer="false"
      @cancel="resourcesVisible = false"
    >
      <div class="heading">
        <a-link @click="openResourceBrowser()">资源对象浏览器</a-link>
        <a-link @click="$emit('refresh')">刷新</a-link>
      </div>
      <a-table
        :data="resources"
        :pagination="false"
        :bordered="false"
        :table-layout-fixed="true"
        :scroll="{ x: 1050 }"
        row-key="key"
      >
        <template #columns>
          <a-table-column title="资源名称" :width="360" :ellipsis="true"
            ><template #cell="{ record }"
              ><a-link class="resource-name" :title="record.name" @click="record.task ? $emit('log', record.task) : openResourceYaml(record)">{{
                record.name
              }}</a-link></template
            ></a-table-column
          >
          <a-table-column title="类型" data-index="kind" :width="120" />
          <a-table-column title="准入状态" :width="120"
            ><template #cell="{ record }"
              >{{ phaseLabel(record.phase) }}</template
            ></a-table-column
          >
          <a-table-column title="副本（准入 / 期望）" :width="170"
            ><template #cell="{ record }"
              >{{ ['Job', 'Deployment', 'StatefulSet', 'DaemonSet'].includes(record.kind) ? (record.admittedReplicas ?? 0) + ' / ' + (record.desiredReplicas ?? 0) : '—' }}</template
            ></a-table-column
          >
          <a-table-column title="操作" :width="260"
            ><template #cell="{ record }"
              ><span class="resource-actions">
                <a-link v-if="record.task" @click="$emit('log', record.task)">日志</a-link>
                <template v-if="isBatchGroup(currentGroup) && !['Job', 'CronJob', 'Pod'].includes(record.kind)">
                  <a-link v-if="permission.includes('app/jobgroups/edit')" @click="openResourceYaml(record, true)">编辑</a-link>
                  <a-popconfirm v-if="permission.includes('app/jobgroups/delete')" content="确定删除该关联资源吗？" @ok="deleteResource(record)">
                    <a-link class="ml-10" status="danger">删除</a-link>
                  </a-popconfirm>
                </template>
                <a-link class="ml-10" @click="openResourceYaml(record)">YAML</a-link>
                <a-link class="ml-10" @click="openResourceBrowser(record)">管理</a-link>
              </span></template>
          </a-table-column>
        </template>
      </a-table>
    </a-drawer>
    <a-drawer
      :visible="form.show"
      :title="form.exists ? '编辑分组' : '新增分组'"
      width="min(760px, 100vw)"
      @ok="saveGroup"
      @cancel="form.show = false"
    >
      <a-form :model="form" auto-label-width>
        <a-form-item label="分组名称"
          ><a-input
            v-model="form.name"
            :disabled="form.exists"
            placeholder="例如 batch-cpu"
        /></a-form-item>
        <a-form-item label="是否排队"
          ><div
            ><a-switch v-model="form.queueing" /><div class="hint"
              >配额不足时，开启后新任务排队等待，关闭后拒绝本次执行。已排队的任务继续等待。未设置配额时无需排队。</div
            ></div
          ></a-form-item
        >
        <a-form-item label="Job 放置策略">
          <div>
            <a-select v-model="form.placementStrategy">
              <a-option value="binpack">集中放置（同组 Pod 在同一节点）</a-option>
              <a-option value="spread">打散分布（不添加亲和性）</a-option>
            </a-select>
            <div class="hint">仅用于在此分组新增的任务。已有任务和制品任务保留原配置。</div>
          </div>
        </a-form-item>
        <a-form-item label="配额限制"
          ><div class="field-list">
            <template v-for="field in quotaFields" :key="field.key">
              <div class="quota-row">
                <a-checkbox v-model="form.quotas[field.key].checked">{{
                  field.key === 'egress-bandwidth' && form.splitBandwidth ? '上行带宽' : field.label
                }}</a-checkbox>
                <a-input
                  v-model="form.quotas[field.key].value"
                  :disabled="!form.quotas[field.key].checked"
                  :placeholder="field.key === 'pods' ? '正整数' : '数量'"
                />
                <a-select
                  v-if="field.units"
                  v-model="form.quotas[field.key].unit"
                  :disabled="!form.quotas[field.key].checked"
                >
                  <a-option v-for="unit in form.quotas[field.key].units" :key="unit" :value="unit">{{ unit }}</a-option>
                </a-select>
                <template v-else-if="field.key === 'egress-bandwidth'">
                  <span>{{ form.quotas[field.key].unit }}bps</span>
                  <a-checkbox v-model="form.splitBandwidth">上下行</a-checkbox>
                </template>
                <span v-else>{{ field.unit }}</span>
              </div>
              <div v-if="field.key === 'egress-bandwidth' && form.splitBandwidth" class="quota-row">
                <a-checkbox v-model="form.quotas['ingress-bandwidth'].checked">下行带宽</a-checkbox>
                <a-input
                  v-model="form.quotas['ingress-bandwidth'].value"
                  :disabled="!form.quotas['ingress-bandwidth'].checked"
                  placeholder="数量"
                />
                <span>{{ form.quotas['ingress-bandwidth'].unit }}bps</span>
              </div>
            </template>
            <span class="hint">仅勾选的资源参与配额限制，取消勾选会保留数值。取消区分上下行时，两个方向均使用上行配置。</span>
          </div></a-form-item
        >
        <a-form-item label="节点标签">
          <node-select v-if="form.show" class="field-list" :labels="form.nodeLabels" @select="form.nodeLabels = $event" />
        </a-form-item>
        <a-form-item label="容忍污点"
          ><a-checkbox v-model="form.tolerateNodes"
            >容忍节点不可达与不可调度</a-checkbox
          ></a-form-item
        >
      </a-form>
    </a-drawer>
    <yaml-drawer
      :show="yamlData.show"
      :title="yamlData.title"
      :data="yamlData.data"
      :disabled="!yamlData.editable"
      :nofooter="!yamlData.editable"
      :return-yaml="!!yamlData.group"
      @submit="yamlData.group ? saveSchedulingYaml($event) : saveResourceYaml($event)"
      @cancel="yamlData.show = false"
    />
  </div>
</template>

<script>
  import { k8sproxy } from '@/utils/api';
  import { clusterGroupName, getAppGroupApi, getSchedulingGroup, groupPath, logicalGroupName, newBatchGroup, isBatchGroup, GROUP_NAMESPACE_LABEL } from '@/utils/appgroup';
  import yamlDrawer from '@/components/yaml-drawer.vue';
  import nodeSelect from '@/components/node/node-select.vue';
  import jsyaml from 'js-yaml';
  import { quantity } from '@/utils/app-overview.mjs';
  import { useNamespaceStore } from '@/store';
  import { getPermission } from '@/utils/auth';

  const quotaFields = [
    { key: 'cpu', label: 'CPU', units: ['核', 'm'] },
    { key: 'memory', label: '内存', units: ['Gi', 'Mi', 'G', 'M', 'Ki', 'Ti', 'B'] },
    { key: 'egress-bandwidth', label: '带宽' },
    { key: 'ephemeral-storage', label: '系统盘', units: ['Gi', 'Mi', 'G', 'M', 'Ki', 'Ti', 'B'] },
    { key: 'pods', label: '并发数', unit: '个' },
  ];
  const quotaKeys = [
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

  const resourcePaths = {
    Pod: '/api/v1',
    Job: '/apis/batch/v1',
    CronJob: '/apis/batch/v1',
    Deployment: '/apis/apps/v1',
    StatefulSet: '/apis/apps/v1',
    DaemonSet: '/apis/apps/v1',
    Service: '/api/v1',
    Ingress: '/apis/networking.k8s.io/v1',
    ConfigMap: '/api/v1',
    Secret: '/api/v1',
    PersistentVolumeClaim: '/api/v1',
  };
  const resourcePlural = {
    Ingress: 'ingresses',
    PersistentVolumeClaim: 'persistentvolumeclaims',
  };

  export default {
    props: {
      currentGroup: Object,
      tasks: { type: Array, default: () => [] },
    },
    emits: ['refresh', 'saved', 'deleted', 'log'],
    components: { yamlDrawer, nodeSelect },
    data() {
      return {
        namespaceActive: '',
        permission: [],
        resourcesVisible: false,
        quotaFields,
        yamlData: { show: false, title: '', data: {}, editable: false },
        form: {
          show: false,
          exists: false,
          name: '',
          queueing: true,
          strategy: 'BestEffortFIFO',
          placementStrategy: 'binpack',
          quotas: Object.fromEntries(
            quotaKeys.map((key) => [key, quotaInput(key)])
          ),
          splitBandwidth: false,
          nodeLabels: {},
          tolerateNodes: false,
        },
      };
    },
    computed: {
      selectedName() {
        return logicalGroupName(this.currentGroup);
      },
      resources() {
        const items = new Map((this.currentGroup?.status?.scheduling?.items || []).map(
          (item) => [item.kind + '/' + item.name, { ...item, key: item.kind + '/' + item.name }]
        ));
        // 创建和重建任务后，调度状态可能比 Job 列表晚一轮。
        for (const task of this.tasks) {
          const { dataItem: raw, type } = task;
          if (raw.metadata.namespace && raw.metadata.namespace !== this.namespaceActive) continue;
          const kind = type === 'jobs' ? 'Job' : 'CronJob';
          if (getSchedulingGroup(raw, this.namespaceActive, kind) !== this.selectedName) continue;
          const { name, uid } = raw.metadata;
          const key = kind + '/' + name;
          const item = items.get(key);
          items.set(key, {
            ...(item?.uid === uid ? item : {}),
            key, kind, name, uid, apiVersion: 'batch/v1', task,
          });
        }
        return [...items.values()];
      },
    },
    created() {
      this.namespaceActive = useNamespaceStore().namespace;
      this.permission = getPermission() || [];
    },
    methods: {
      isBatchGroup,
      canDeleteGroup(group) {
        return this.permission.includes('app/jobgroups/delete') && isBatchGroup(group) &&
          logicalGroupName(group) !== 'image-build' &&
          !group.spec?.install && !group.spec?.addon && !group.metadata.labels?.['w7panel.com/parent'] &&
          !group.metadata.annotations?.['w7.cc/uninstall-crds'];
      },
      queueingLabel(policy) {
        if (policy?.queueingStrategy === 'Disabled') return '已关闭';
        return policy?.resourceLimits?.coveredResources?.length ? '已开启' : '未设置配额';
      },
      phaseLabel(phase) {
        return ({ Queued: '排队中', Admitted: '已准入', Suspended: '已暂停', Finished: '已完成', Associated: '已关联' })[phase] || '待同步';
      },
      openResourceBrowser(record) {
        const query = { namespace: this.namespaceActive };
        if (record) {
          const [name, version] = record.apiVersion === 'v1' ? ['core', 'v1'] : record.apiVersion.split('/');
          const plural = resourcePlural[record.kind] || record.kind.toLowerCase() + 's';
          query.target = encodeURIComponent(JSON.stringify({
            id: name + '-' + version + '-' + plural,
            label: plural,
            name,
            version,
            scope: 'Namespaced',
          }));
        }
        this.$router.push({ name: 'cluster-resource', query });
      },
      resourcePath(record) {
        const base = resourcePaths[record.kind];
        if (!base) return '';
        const plural = resourcePlural[record.kind] || record.kind.toLowerCase() + 's';
        return base + '/namespaces/' + this.namespaceActive + '/' + plural + '/' + record.name;
      },
      async openResourceYaml(record, editable = false) {
        const path = this.resourcePath(record);
        if (!path || (editable && (!isBatchGroup(this.currentGroup) || !this.permission.includes('app/jobgroups/edit')))) return;
        const res = await k8sproxy.get(path);
        if (!record.uid || res.data?.metadata?.uid !== record.uid ||
            (editable && getSchedulingGroup(res.data, this.namespaceActive) !== this.selectedName)) {
          this.$message.error('关联资源已变化，请刷新后重试');
          return;
        }
        this.yamlData = { show: true, title: record.kind + '/' + record.name + ' YAML', data: res.data, editable, path };
      },
      async saveResourceYaml(data) {
        const original = this.yamlData.data;
        if (!this.yamlData.editable || data?.kind !== original.kind || data?.apiVersion !== original.apiVersion ||
            data?.metadata?.name !== original.metadata.name || data?.metadata?.namespace !== original.metadata.namespace ||
            getSchedulingGroup(data, this.namespaceActive) !== this.selectedName) {
          this.$message.error('不能修改资源身份或所属分组');
          return;
        }
        data.metadata.uid = original.metadata.uid;
        data.metadata.resourceVersion = original.metadata.resourceVersion;
        await k8sproxy.put(this.yamlData.path, data);
        this.yamlData.show = false;
        this.$emit('refresh');
      },
      async deleteResource(record) {
        const path = this.resourcePath(record);
        if (!path || !record.uid || !isBatchGroup(this.currentGroup) || !this.permission.includes('app/jobgroups/delete')) return;
        const current = (await k8sproxy.get(path)).data;
        if (current.metadata?.uid !== record.uid || getSchedulingGroup(current, this.namespaceActive) !== this.selectedName) {
          this.$message.error('关联资源已变化，请刷新后重试');
          return;
        }
        await k8sproxy.delete(path, { data: { apiVersion: 'v1', kind: 'DeleteOptions', preconditions: { uid: record.uid } } });
        this.$emit('refresh');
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
      quotaRows(group) {
        const limits = group?.spec?.scheduling?.resourceLimits || {};
        return (limits.coveredResources || []).map((name) => ({
          name:
            name === 'egress-bandwidth' ? '上行带宽' : quotaFields.find((field) => field.key === name)?.label ||
            (name === 'ingress-bandwidth' ? '下行带宽' : name),
          limit: limits.resources?.[name] ?? '—',
          allocated: group?.status?.scheduling?.resources?.allocated?.[name] ?? '0',
          used: group?.status?.scheduling?.resources?.used?.[name] ?? '—',
          remaining: group?.status?.scheduling?.resources?.remaining?.[name] ?? '—',
          pending: group?.status?.scheduling?.resources?.pending?.[name] ?? '0',
        }));
      },
      openYaml() {
        this.yamlData = { show: true, title: this.selectedName + ' YAML', data: this.currentGroup, editable: false };
      },
      canEditScheduling() {
        const group = this.currentGroup;
        return this.permission.includes('app/jobgroups/edit') && isBatchGroup(group) &&
          group.metadata.labels[GROUP_NAMESPACE_LABEL] === this.namespaceActive &&
          group.metadata.name === clusterGroupName(this.namespaceActive, this.selectedName) &&
          this.selectedName !== 'image-build' && !group.metadata.deletionTimestamp;
      },
      openSchedulingYaml() {
        if (!this.canEditScheduling()) return;
        this.yamlData = {
          show: true, editable: true, group: this.currentGroup,
          title: this.selectedName + ' 调度配置（spec.scheduling）',
          data: this.currentGroup.spec?.scheduling || {},
        };
      },
      async saveSchedulingYaml(text) {
        const { group, editable } = this.yamlData;
        if (!editable || !this.canEditScheduling() || !group?.metadata.uid || !group.metadata.resourceVersion ||
            this.currentGroup.metadata.uid !== group.metadata.uid || group.metadata.name !== this.currentGroup.metadata.name) {
          this.$message.error('分组已变化，请刷新后重试');
          return;
        }
        let scheduling;
        try {
          scheduling = jsyaml.load(text, { schema: jsyaml.JSON_SCHEMA });
          const keys = new Set(['resourceLimits', 'queueingStrategy', 'placementStrategy', 'nodeLabels', 'tolerations', ...Object.keys(this.yamlData.data)]);
          if (!scheduling || typeof scheduling !== 'object' || Array.isArray(scheduling) ||
              Object.keys(scheduling).some(key => !keys.has(key))) {
            throw new Error('请仅填写 spec.scheduling 下的配置项');
          }
        } catch (error) {
          this.$message.error(error.message);
          return;
        }
        await k8sproxy.put(groupPath(this.namespaceActive, this.selectedName), {
          ...group, spec: { ...group.spec, scheduling },
        });
        this.yamlData.show = false;
        this.$emit('refresh');
      },
      editGroup(group) {
        const limits = group?.spec?.scheduling?.resourceLimits || {};
        const values = { ...(limits.resources || {}) };
        const covered = limits.coveredResources || [];
        const quotas = {};
        for (const key of quotaKeys) {
          quotas[key] = quotaInput(key, values[key], covered.includes(key));
        }
        const splitBandwidth =
          covered.includes('ingress-bandwidth') !== covered.includes('egress-bandwidth') ||
          values['ingress-bandwidth'] !== values['egress-bandwidth'];
        this.form = {
          show: true,
          exists: Boolean(group),
          name: logicalGroupName(group),
          uid: group?.metadata?.uid,
          queueing: group?.spec?.scheduling?.queueingStrategy !== 'Disabled',
          strategy: group?.spec?.scheduling?.queueingStrategy || 'BestEffortFIFO',
          placementStrategy: group?.spec?.scheduling?.placementStrategy || 'binpack',
          quotas,
          splitBandwidth,
          nodeLabels: { ...group?.spec?.scheduling?.nodeLabels },
          tolerateNodes: missingNodeTolerations(group?.spec?.scheduling?.tolerations || []).length === 0,
        };
      },
      async saveGroup() {
        const name = this.form.name;
        if (!this.form.exists && (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name) || name.length > 63)) {
          this.$message.error('请填写有效的分组名称');
          return;
        }
        if (name === 'image-build') {
          this.$message.error('请在镜像管理的镜像构建中配置此分组');
          return;
        }
        const old = this.currentGroup;
        if (this.form.exists && (!isBatchGroup(old) || this.selectedName !== name || this.form.uid !== old.metadata.uid)) {
          this.$message.error('分组已变化，请刷新后重试');
          return;
        }
        if (!this.form.exists && old) {
          this.$message.error('请返回计划任务首页新增分组');
          return;
        }
        const limits = old?.spec?.scheduling?.resourceLimits;
        const values = { ...limits?.resources };
        // Keep the original order and any resource types not exposed in the form.
        const covered = new Set(limits?.coveredResources || []);
        for (const key of quotaKeys) {
          const row = this.form.quotas[key];
          if (key === 'ingress-bandwidth' && !this.form.splitBandwidth)
            continue;
          if (row.checked) covered.add(key);
          else covered.delete(key);
          const suffix = ['核', 'B'].includes(row.unit) ? '' : row.unit;
          const input = row.value + suffix;
          const changed = input !== String(values[key] ?? '');
          // 未选中的合法输入也要保存。禁用空输入时不清空已有值。
          if (!row.checked && (!row.value || !changed)) continue;
          if (key === 'pods' && (!/^\d+$/.test(row.value) || Number(row.value) < 1 || !Number.isSafeInteger(Number(row.value)))) {
            if (!row.checked) continue;
            this.$message.error('并发数必须为正整数');
            return;
          }
          if (!changed && row.value && quantity(input) > 0) continue;
          if (!/^\d+(\.\d+)?$/.test(row.value) || !Number.isFinite(Number(row.value)) || Number(row.value) <= 0) {
            if (!row.checked) continue;
            this.$message.error('请填写大于 0 的配额值');
            return;
          }
          values[key] = input;
        }
        if (!this.form.splitBandwidth) {
          if (covered.has('egress-bandwidth')) covered.add('ingress-bandwidth');
          else covered.delete('ingress-bandwidth');
          if (values['egress-bandwidth'] === undefined) delete values['ingress-bandwidth'];
          else values['ingress-bandwidth'] = values['egress-bandwidth'];
        }
        const path = getAppGroupApi();
        const group = old
          ? JSON.parse(JSON.stringify(old))
          : newBatchGroup(this.namespaceActive, name);
        group.metadata.name = clusterGroupName(this.namespaceActive, name);
        group.spec.scheduling = {
          ...group.spec.scheduling,
          queueingStrategy: this.form.queueing
            ? (this.form.strategy === 'StrictFIFO' ? 'StrictFIFO' : 'BestEffortFIFO')
            : 'Disabled',
          placementStrategy: this.form.placementStrategy,
          resourceLimits: { coveredResources: [...covered], resources: values },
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
          ? k8sproxy.put(groupPath(this.namespaceActive, name), group)
          : k8sproxy.post(path, group));
        this.form.show = false;
        this.$emit('saved', name);
      },
      async deleteGroup(group) {
        if (!this.canDeleteGroup(group)) return;
        const name = logicalGroupName(group);
        const path = groupPath(this.namespaceActive, name);
        const { data: current } = await k8sproxy.get(path);
        const meta = current?.metadata;
        if (!this.canDeleteGroup(current) || !meta?.uid || meta.uid !== group.metadata.uid || !meta.resourceVersion ||
            meta.labels?.['w7panel.com/namespace'] !== this.namespaceActive ||
            logicalGroupName(current) !== name || meta.deletionTimestamp) {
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
  .heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
    font-size: 16px;
  }
  .summary {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
  .summary > div {
    padding: 14px;
    background: var(--color-fill-2);
    border-radius: 6px;
    line-height: 1.8;
    overflow-wrap: anywhere;
  }
  .summary small {
    display: block;
    color: var(--color-text-3);
  }
  .summary p {
    margin: 0;
  }
  .resource-name {
    display: inline-block;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    vertical-align: middle;
  }
  .resource-actions {
    display: inline-flex;
    align-items: center;
    white-space: nowrap;
  }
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
  .quota-row {
    display: grid;
    grid-template-columns: 110px minmax(0, 1fr) 90px 96px;
    align-items: center;
    gap: 8px;
    width: 100%;
  }
  @media (max-width: 600px) {
    .quota-row {
      grid-template-columns: 100px minmax(0, 1fr) 76px;
    }
    .quota-row > :nth-child(4) {
      grid-column: 2 / -1;
    }
  }
  @media (max-width: 800px) {
    .summary {
      grid-template-columns: 1fr;
    }
  }
</style>
