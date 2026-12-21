<template>
  <div class="padding-20">
    <route-breadcrumb />
    <div class="layout bg-white">
      <aside>
        <div class="heading"
            ><strong>资源分组</strong
          ><a-button
            v-if="permission.includes('app/jobgroups/add')"
            size="small"
            type="primary"
            @click="editGroup()"
            >新增</a-button
          ></div
        >
        <a-spin :loading="loading">
          <div
            v-for="group in groups"
            :key="group.metadata.name"
            class="group"
            :class="{ active: selectedName === group.metadata.name }"
          >
            <button type="button" class="group-name" @click="openGroup(group.metadata.name)">{{ group.metadata.name }}</button>
            <span v-if="group.metadata.name !== 'image-build'" class="actions">
              <a-link
                v-if="permission.includes('app/jobgroups/edit')"
                @click.stop="editGroup(group)"
                ><icon-edit
              /></a-link>
              <a-popconfirm
                v-if="permission.includes('app/jobgroups/delete')"
                content="删除分组会清理显式绑定的资源，包括仅在模板中绑定的资源。仅按 Helm 发布名关联的资源会保留，因配额排队的副本和任务将恢复，手动暂停的任务保持暂停。确定继续吗？"
                @ok="deleteGroup(group)"
                ><a-link status="danger" @click.stop><icon-delete /></a-link
              ></a-popconfirm>
            </span>
          </div>
          <a-empty
            v-if="!groups.length && !loading"
            description="暂无资源分组"
          />
        </a-spin>
      </aside>
      <main>
        <template v-if="currentGroup">
          <div class="heading"
            ><strong>{{ selectedName }}</strong
            ><div
              ><a-link @click="openYaml(selectedName)">查看 YAML</a-link
              ><a-link class="ml-10" @click="getGroups">刷新</a-link></div
            ></div
          >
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
          <div class="heading task-heading"
            ><strong>关联资源（{{ resources.length }}）</strong
            ><div
              ><a-link @click="openResourceBrowser()">资源对象浏览器</a-link
              ><a-button
                class="ml-10"
                v-if="selectedName !== 'image-build' && permission.includes('app/cronjob/add')"
                size="small"
                type="primary"
                @click="editTask()"
                >新增任务</a-button
              ><a-link class="ml-10" @click="getGroups">刷新</a-link></div
            ></div
          >
          <a-table
            :data="resources"
            :loading="tasksLoading"
            :pagination="false"
            :bordered="false"
            :table-layout-fixed="true"
            :scroll="{ x: 1050 }"
            row-key="key"
          >
            <template #columns>
              <a-table-column title="资源名称" :width="360" :ellipsis="true"
                ><template #cell="{ record }"
                  ><a-link class="resource-name" :title="record.name" @click="record.raw && (record.kind === 'Job' || record.kind === 'CronJob') ? showLog(record) : openResourceYaml(record)">{{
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
                  ><span class="resource-actions"><a-link
                    v-if="record.raw && permission.includes('app/cronjob/edit')"
                    @click="editTask(record)"
                    >编辑</a-link
                  ><a-popconfirm
                    v-if="record.raw && permission.includes('app/cronjob/delete')"
                    content="确定删除任务吗？"
                    @ok="deleteTask(record)"
                    ><a-link class="ml-10" status="danger"
                      >删除</a-link
                    ></a-popconfirm
                  ><a-link
                    v-if="!['Job', 'CronJob', 'Pod'].includes(record.kind) && permission.includes('app/jobgroups/edit')"
                    @click="openResourceYaml(record, true)"
                    >编辑</a-link
                  ><a-popconfirm
                    v-if="!['Job', 'CronJob', 'Pod'].includes(record.kind) && permission.includes('app/jobgroups/delete')"
                    content="确定删除该关联资源吗？"
                    @ok="deleteResource(record)"
                    ><a-link class="ml-10" status="danger">删除</a-link></a-popconfirm
                  ><a-link class="ml-10" @click="openResourceYaml(record)">YAML</a-link
                  ><a-link class="ml-10" @click="openResourceBrowser(record)">管理</a-link
                  ></span></template
                ></a-table-column
              >
            </template>
          </a-table>
        </template>
        <a-empty v-else description="请选择左侧资源分组" />
      </main>
    </div>
    <a-drawer
      :visible="form.show"
      :title="form.exists ? '编辑分组' : '新增分组'"
      :width="680"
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
              >开启后根据配额限制放行；不限配额时排队不生效。</div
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
            <div
              v-for="field in quotaFields"
              :key="field.key"
              class="quota-row"
            >
              <a-checkbox v-model="form.quotas[field.key].checked">{{
                field.key === 'egress-bandwidth' && form.splitBandwidth ? '上行带宽' : field.label
              }}</a-checkbox>
              <a-input
                v-model="form.quotas[field.key].value"
                :disabled="!form.quotas[field.key].checked"
                placeholder="数量"
              />
              <a-select
                v-if="field.units"
                v-model="form.quotas[field.key].unit"
                :disabled="!form.quotas[field.key].checked"
                ><a-option
                  v-for="unit in form.quotas[field.key].units"
                  :key="unit"
                  :value="unit"
                  >{{ unit }}</a-option
                ></a-select
              >
              <span v-else-if="field.key === 'egress-bandwidth'">{{ form.quotas[field.key].unit }}bps</span>
              <span v-else>{{ field.unit }}</span>
            </div>
            <a-checkbox v-model="form.splitBandwidth"
              >区分上下行带宽</a-checkbox
            >
            <div v-if="form.splitBandwidth" class="quota-row"
              ><a-checkbox v-model="form.quotas['ingress-bandwidth'].checked"
                >下行带宽</a-checkbox
              ><a-input
                v-model="form.quotas['ingress-bandwidth'].value"
                :disabled="!form.quotas['ingress-bandwidth'].checked"
                placeholder="数量"
              /><span>{{ form.quotas['ingress-bandwidth'].unit }}bps</span></div
            >
            <span class="hint">仅勾选的资源参与配额限制；未勾选的已有配额值会保留。</span>
          </div></a-form-item
        >
        <a-form-item label="节点标签"
          ><div class="field-list"
            ><div
              v-for="(label, index) in form.nodeLabels"
              :key="index"
              class="label-row"
              ><a-input v-model="label.key" placeholder="标签键" /><a-input
                v-model="label.value"
                placeholder="标签值"
              /><a-link
                status="danger"
                @click="form.nodeLabels.splice(index, 1)"
                >删除</a-link
              ></div
            ><a-button @click="form.nodeLabels.push({ key: '', value: '' })"
              >＋ 添加节点标签</a-button
            ><span class="hint">任务仅调度到同时匹配所有标签的节点。</span></div
          ></a-form-item
        >
        <a-form-item label="容忍污点"
          ><a-checkbox v-model="form.tolerateNodes"
            >容忍节点不可达与不可调度</a-checkbox
          ></a-form-item
        >
      </a-form>
    </a-drawer>
    <cronjob-drawer
      :show="taskForm.show"
      :id="taskForm.id"
      :type="taskForm.type"
      :group="selectedName"
      :placement-strategy="currentGroup?.spec?.scheduling?.placementStrategy || 'binpack'"
      @close="closeTaskForm"
    />
    <job-log
      :show="log.show"
      mode="modal"
      title="执行记录"
      :job-list="log.jobs"
      :job-name="log.name"
      :show-tabs="log.tabs"
      :namespace="namespaceActive"
      :tail-lines="100"
      @close="log.show = false"
    />
    <yaml-drawer
      :show="yamlData.show"
      :title="yamlData.title"
      :data="yamlData.data"
      :disabled="!yamlData.editable"
      :nofooter="!yamlData.editable"
      @submit="saveResourceYaml"
      @cancel="yamlData.show = false"
    />
  </div>
</template>

<script>
  import { k8sproxy } from '@/utils/api';
  import { clusterGroupName, getAppGroupApi, getSchedulingGroup, groupPath, logicalGroupName, newBatchGroup, jobResult } from '@/utils/appgroup';
  import yamlDrawer from '@/components/yaml-drawer.vue';
  import cronjobDrawer from './cronjob-drawer.vue';
  import jobLog from '@/components/job-log.vue';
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
    components: { yamlDrawer, cronjobDrawer, jobLog },
    data() {
      return {
        namespaceActive: '',
        permission: [],
        groups: [],
        selectedName: '',
        tasks: [],
        loading: false,
        tasksLoading: false,
        quotaFields,
        yamlData: { show: false, title: '', data: {}, editable: false },
        taskForm: { show: false, id: '', type: 'cronjob' },
        log: { show: false, jobs: [], name: '', tabs: false },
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
          nodeLabels: [],
          tolerateNodes: false,
        },
      };
    },
    computed: {
      currentGroup() {
        return this.groups.find(
          (item) => item.metadata.name === this.selectedName
        );
      },
      resources() {
        const items = new Map((this.currentGroup?.status?.scheduling?.items || []).map(
          (item) => [item.kind + '/' + item.name, { ...item, key: item.kind + '/' + item.name }]
        ));
        // 创建和重建任务后，调度状态可能比 Job 列表晚一轮。
        for (const { raw, type } of this.tasks) {
          const kind = type === 'jobs' ? 'Job' : 'CronJob';
          if (getSchedulingGroup(raw, this.namespaceActive, kind) !== this.selectedName) continue;
          const { name, uid } = raw.metadata;
          const key = kind + '/' + name;
          const item = items.get(key);
          items.set(key, {
            ...(item?.uid === uid ? item : {}),
            key, kind, name, uid, apiVersion: 'batch/v1', raw, type,
          });
        }
        return [...items.values()];
      },
    },
    created() {
      this.namespaceActive = useNamespaceStore().namespace;
      this.permission = getPermission() || [];
      this.getGroups();
    },
    methods: {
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
        if (!path) return;
        const res = await k8sproxy.get(path);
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
        data.metadata.resourceVersion = original.metadata.resourceVersion;
        await k8sproxy.put(this.yamlData.path, data);
        this.yamlData.show = false;
        await this.getGroups();
      },
      async deleteResource(record) {
        const path = this.resourcePath(record);
        if (!path) return;
        const current = (await k8sproxy.get(path)).data;
        if (current.metadata?.uid !== record.uid || getSchedulingGroup(current, this.namespaceActive) !== this.selectedName) {
          this.$message.error('关联资源已变化，请刷新后重试');
          return;
        }
        await k8sproxy.delete(path, { data: { apiVersion: 'v1', kind: 'DeleteOptions', preconditions: { uid: record.uid } } });
        await this.getGroups();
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
            quotaFields.find((field) => field.key === name)?.label ||
            (name === 'ingress-bandwidth' ? '下行带宽' : name),
          limit: limits.resources?.[name] ?? '—',
          allocated: group?.status?.scheduling?.resources?.allocated?.[name] ?? '0',
          used: group?.status?.scheduling?.resources?.used?.[name] ?? '—',
          remaining: group?.status?.scheduling?.resources?.remaining?.[name] ?? '—',
          pending: group?.status?.scheduling?.resources?.pending?.[name] ?? '0',
        }));
      },
      async getGroups() {
        this.loading = true;
        try {
          const res = await k8sproxy.get(
            getAppGroupApi(),
            { params: { labelSelector: 'w7panel.com/namespace=' + this.namespaceActive + ',w7panel.com/resource-type=batch' } }
          );
          // 任务注解使用空间内名称，只有请求 AppGroup 才使用集群名称。
          this.groups = (res?.data?.items || [])
            .filter(({ metadata }) => metadata?.labels?.['w7panel.com/resource-type'] === 'batch' &&
              metadata.labels['w7panel.com/namespace'] === this.namespaceActive)
            .map(item => ({ ...item, metadata: { ...item.metadata, name: logicalGroupName(item) } }));
          if (
            !this.selectedName ||
            !this.groups.some(
              (item) => item.metadata.name === this.selectedName
            )
          )
            this.selectedName = this.groups[0]?.metadata.name || '';
          if (this.selectedName) await this.loadTasks();
        } finally {
          this.loading = false;
        }
      },
      async openGroup(name) {
        this.selectedName = name;
        this.tasks = [];
        await this.loadTasks();
      },
      async openYaml(name) {
        const res = await k8sproxy.get(
          groupPath(this.namespaceActive, name)
        );
        this.yamlData = { show: true, title: name + ' YAML', data: res.data };
      },
      async loadTasks() {
        this.tasksLoading = true;
        try {
          const selectedName = this.selectedName;
          const base = '/apis/batch/v1/namespaces/' + this.namespaceActive;
          const [jobs, crons] = await Promise.all([
            k8sproxy.get(base + '/jobs'),
            k8sproxy.get(base + '/cronjobs'),
          ]);
          if (this.selectedName !== selectedName) return;
          this.tasks = [
            ...this.taskRows(jobs?.data?.items || [], 'jobs'),
            ...this.taskRows(crons?.data?.items || [], 'cronjobs'),
          ];
        } finally {
          this.tasksLoading = false;
        }
      },
      taskRows(items, type) {
        const kind = type === 'jobs' ? 'Job' : 'CronJob';
        return items
          .filter(
            (item) =>
              getSchedulingGroup(item, this.namespaceActive, kind) === this.selectedName &&
              (type !== 'jobs' || (
                item.metadata?.labels?.['w7.cc/job-source'] !== 'cronjob' &&
                !item.metadata?.ownerReferences?.some((ref) => ref.kind === 'CronJob')
              ))
          )
          .map((item) => ({
            key: type + '/' + item.metadata.name,
            name: item.metadata.annotations?.title || item.metadata.name,
            type,
            kind: type === 'jobs' ? '单次执行' : '周期执行',
            created: window.formatDate(item.metadata.creationTimestamp || ''),
            raw: item,
          }));
      },
      editTask(record) {
        this.taskForm = {
          show: true,
          id: record?.raw?.metadata?.name || '',
          type: record?.type === 'jobs' ? 'job' : 'cronjob',
        };
      },
      closeTaskForm(saved) {
        this.taskForm.show = false;
        if (saved) this.getGroups();
      },
      async toggleCron(record, enabled) {
        const path =
          '/apis/batch/v1/namespaces/' +
          this.namespaceActive +
          '/cronjobs/' +
          record.raw.metadata.name;
        const data = JSON.parse(JSON.stringify(record.raw));
        data.spec.suspend = !enabled;
        await k8sproxy.put(path, data);
        this.getGroups();
      },
      async deleteTask(record) {
        await k8sproxy.delete(
          '/apis/batch/v1/namespaces/' +
            this.namespaceActive +
            '/' +
            record.type +
            '/' +
            record.raw.metadata.name,
          { data: { apiVersion: 'v1', kind: 'DeleteOptions', preconditions: { uid: record.raw.metadata.uid } } }
        );
        this.getGroups();
      },
      async showLog(record) {
        if (record.type === 'jobs') {
          this.log = {
            show: true,
            jobs: [],
            name: record.raw.metadata.name,
            tabs: false,
          };
          return;
        }
        const res = await k8sproxy.get(
          '/apis/batch/v1/namespaces/' + this.namespaceActive + '/jobs'
        );
        const jobs = (res?.data?.items || [])
          .filter((job) =>
            job.metadata?.ownerReferences?.some(
              (ref) =>
                ref.kind === 'CronJob' && ref.name === record.raw.metadata.name
            )
          )
          .map((job) => ({
            name: job.metadata.name,
            title: job.metadata.annotations?.title || job.metadata.name,
            startTime: window.formatDate(job.status?.startTime || ''),
            stimes: job.status?.startTime ? new Date(job.status.startTime).getTime() : 0,
            duration: job.status?.completionTime && job.status?.startTime
              ? Math.floor((new Date(job.status.completionTime) - new Date(job.status.startTime)) / 1000) + '秒'
              : '',
            ...jobResult(job),
            dataItem: job,
            type: 'jobs',
          })).sort((a,b)=>b.stimes-a.stimes);
        this.log = { show: true, jobs, name: '', tabs: true };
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
          (values['ingress-bandwidth'] !== undefined &&
            values['ingress-bandwidth'] !== values['egress-bandwidth']);
        this.form = {
          show: true,
          exists: Boolean(group),
          name: group?.metadata?.name || '',
          queueing: group?.spec?.scheduling?.queueingStrategy !== 'Disabled',
          strategy: group?.spec?.scheduling?.queueingStrategy || 'BestEffortFIFO',
          placementStrategy: group?.spec?.scheduling?.placementStrategy || 'binpack',
          quotas,
          splitBandwidth,
          nodeLabels: Object.entries(group?.spec?.scheduling?.nodeLabels || {}).map(
            ([key, value]) => ({ key, value })
          ),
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
        const old = this.groups.find((item) => item.metadata.name === name);
        if (this.form.exists && !old) {
          this.$message.error('分组已变化，请刷新后重试');
          return;
        }
        if (!this.form.exists && old) {
          this.$message.error('分组名称已存在');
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
          if (!row.checked) {
            covered.delete(key);
            continue;
          }
          const suffix = ['核', 'B'].includes(row.unit) ? '' : row.unit;
          const quantity = row.value + suffix;
          if (!covered.has(key) || quantity !== String(values[key] ?? '') || !row.value) {
            if (!/^\d+(\.\d+)?$/.test(row.value) || Number(row.value) <= 0) {
              this.$message.error('请填写大于 0 的配额值');
              return;
            }
            values[key] = quantity;
          }
          covered.add(key);
        }
        if (!this.form.splitBandwidth) {
          if (covered.has('egress-bandwidth')) {
            values['ingress-bandwidth'] = values['egress-bandwidth'];
            covered.add('ingress-bandwidth');
          } else {
            covered.delete('ingress-bandwidth');
          }
        }
        const nodeLabels = Object.fromEntries(
          this.form.nodeLabels.map((item) => [
            item.key.trim(),
            item.value.trim(),
          ])
        );
        if (
          this.form.nodeLabels.some((item) => !item.key.trim()) ||
          Object.keys(nodeLabels).length !== this.form.nodeLabels.length
        ) {
          this.$message.error('节点标签键不能为空或重复');
          return;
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
          nodeLabels,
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
        this.selectedName = name;
        await this.getGroups();
      },
      async deleteGroup(group) {
        const name = group.metadata.name;
        if (name === 'image-build') return;
        const path = groupPath(this.namespaceActive, name);
        const { data: current } = await k8sproxy.get(path);
        const meta = current?.metadata;
        if (!meta?.uid || meta.uid !== group.metadata.uid || !meta.resourceVersion ||
            meta.labels?.['w7panel.com/namespace'] !== this.namespaceActive ||
            logicalGroupName(current) !== name || meta.deletionTimestamp) {
          this.$message.error('分组已变化，请刷新后重试');
          return;
        }
        await k8sproxy.delete(path, { data: {
          apiVersion: 'v1', kind: 'DeleteOptions',
          preconditions: { uid: meta.uid, resourceVersion: meta.resourceVersion },
        } });
        await this.getGroups();
      },
    },
  };
</script>

<style scoped>
  .layout {
    display: grid;
    grid-template-columns: 230px minmax(0, 1fr);
    min-height: 500px;
  }
  .layout aside {
    padding: 20px 12px;
    border-right: 1px solid var(--color-border-2);
  }
  .layout main {
    padding: 20px;
    min-width: 0;
  }
  .heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
    font-size: 16px;
  }
  .group {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px;
    cursor: pointer;
    border-radius: 6px;
  }
  .group:hover,
  .group.active {
    background: var(--color-fill-2);
  }
  .group-name {
    flex: 1;
    border: 0;
    background: transparent;
    text-align: left;
    color: inherit;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .actions {
    display: none;
    gap: 10px;
    flex: none;
  }
  .group:hover .actions,
  .group:focus-within .actions {
    display: flex;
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
  .task-heading {
    margin-top: 28px;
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
    grid-template-columns: 110px minmax(0, 1fr) 90px;
    align-items: center;
    gap: 8px;
    width: 100%;
  }
  .label-row {
    display: grid;
    grid-template-columns: 1fr 1fr auto;
    gap: 8px;
    width: 100%;
  }
  @media (max-width: 800px) {
    .layout {
      grid-template-columns: 1fr;
    }
    .layout aside {
      border-right: 0;
      border-bottom: 1px solid var(--color-border-2);
    }
    .summary {
      grid-template-columns: 1fr;
    }
  }
</style>
