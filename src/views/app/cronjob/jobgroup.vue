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
                content="删除分组会一并删除所有关联资源。确定继续吗？"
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
                currentGroup.spec?.queueingStrategy === 'Disabled' ? '已关闭' : '已开启'
              }}</div
            >
            <div
              ><small>放置策略</small
              >{{ placementLabel(currentGroup.spec?.placementStrategy) }}</div
            >
            <div
              ><small>资源配额（已分配 / 实际使用 / 总额 / 剩余 / 待准入）</small
              ><p v-for="(item, index) in quotaRows(currentGroup)" :key="index"
                >{{ item.name }}：{{ item.allocated }} / {{ item.used }} / {{ item.limit }} / {{ item.remaining }} / {{ item.pending }}</p
              ><span v-if="!quotaRows(currentGroup).length">未限制</span></div
            >
            <div
              ><small>节点标签</small
              >{{ labelText(currentGroup.spec?.nodeLabels) }}</div
            >
            <div
              ><small>容忍污点</small
              >{{ currentGroup.spec?.tolerations?.length || 0 }} 条</div
            >
          </div>
          <div class="heading task-heading"
            ><strong>关联资源（{{ resources.length }}）</strong
            ><div
              ><a-link @click="openResourceBrowser()">资源对象浏览器</a-link
              ><a-button
                class="ml-10"
                v-if="permission.includes('app/cronjob/add')"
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
        <a-form-item label="放置策略"
          ><a-select v-model="form.placementStrategy"
            ><a-option value="binpack">集中放置（同组 Pod 放在同一节点）</a-option
            ><a-option value="spread">打散分布（不注入亲和性）</a-option></a-select
          ></a-form-item
        >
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
                  v-for="unit in field.units"
                  :key="unit"
                  :value="unit"
                  >{{ unit }}</a-option
                ></a-select
              >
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
              /><span>Mbps</span></div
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
  import yamlDrawer from '@/components/yaml-drawer.vue';
  import cronjobDrawer from './cronjob-drawer.vue';
  import jobLog from '@/components/job-log.vue';
  import { useNamespaceStore } from '@/store';
  import { getPermission } from '@/utils/auth';

  const quotaFields = [
    { key: 'cpu', label: 'CPU', units: ['核', 'm'] },
    { key: 'memory', label: '内存', units: ['Gi', 'Mi'] },
    { key: 'egress-bandwidth', label: '带宽', unit: 'Mbps' },
    { key: 'ephemeral-storage', label: '系统盘', unit: 'Gi' },
    { key: 'pods', label: '并发数', unit: '个' },
  ];
  const quotaKeys = [
    ...quotaFields.map((item) => item.key),
    'ingress-bandwidth',
  ];
  const tolerationKeys = [
    'node.kubernetes.io/unreachable',
    'node.kubernetes.io/unschedulable',
  ];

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
            quotaKeys.map((key) => [
              key,
              { checked: false, value: '', unit: key === 'cpu' ? '核' : 'Gi' },
            ])
          ),
          splitBandwidth: false,
          nodeLabels: [],
          tolerateNodes: false,
          otherTolerations: [],
          otherQuotas: {},
          coveredQuotas: [],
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
        const tasks = Object.fromEntries(
          this.tasks.map((task) => [
            (task.type === 'jobs' ? 'Job' : 'CronJob') + '/' + task.raw.metadata.name,
            task,
          ])
        );
        return (this.currentGroup?.status?.scheduling?.items || []).map((item) => ({
          ...item,
          key: item.kind + '/' + item.name,
          raw: tasks[item.kind + '/' + item.name]?.raw,
          type: tasks[item.kind + '/' + item.name]?.type,
        }));
      },
    },
    created() {
      this.namespaceActive = useNamespaceStore().namespace;
      this.permission = getPermission() || [];
      this.getGroups();
    },
    methods: {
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
            data?.metadata?.annotations?.['w7panel.com/appgroup'] !== this.selectedName) {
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
        if (current.metadata?.uid !== record.uid || current.metadata?.annotations?.['w7panel.com/appgroup'] !== this.selectedName) {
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
        const limits = group?.spec?.resourceLimits || {};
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
            '/apis/w7panel.com/v1alpha1/namespaces/' +
              this.namespaceActive +
              '/appgroups',
            { params: { labelSelector: 'w7panel.com/resource-type=batch' } }
          );
          this.groups = (res?.data?.items || []).filter((item) => item.metadata?.labels?.['w7panel.com/resource-type'] === 'batch');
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
        await this.loadTasks();
      },
      async openYaml(name) {
        const res = await k8sproxy.get(
          '/apis/w7panel.com/v1alpha1/namespaces/' +
            this.namespaceActive +
            '/appgroups/' +
            name
        );
        this.yamlData = { show: true, title: name + ' YAML', data: res.data };
      },
      async loadTasks() {
        this.tasksLoading = true;
        try {
          const base = '/apis/batch/v1/namespaces/' + this.namespaceActive;
          const [jobs, crons] = await Promise.all([
            k8sproxy.get(base + '/jobs'),
            k8sproxy.get(base + '/cronjobs'),
          ]);
          this.tasks = [
            ...this.taskRows(jobs?.data?.items || [], 'jobs'),
            ...this.taskRows(crons?.data?.items || [], 'cronjobs'),
          ];
        } finally {
          this.tasksLoading = false;
        }
      },
      taskRows(items, type) {
        return items
          .filter(
            (item) =>
              item.metadata?.annotations?.['w7panel.com/appgroup'] ===
                this.selectedName &&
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
        if (saved) this.loadTasks();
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
        this.loadTasks();
      },
      async deleteTask(record) {
        await k8sproxy.delete(
          '/apis/batch/v1/namespaces/' +
            this.namespaceActive +
            '/' +
            record.type +
            '/' +
            record.raw.metadata.name
        );
        this.loadTasks();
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
            status_text: job.status?.succeeded
              ? '成功'
              : job.status?.failed
              ? '失败'
              : '运行中',
            dataItem: job,
            type: 'jobs',
          })).sort((a,b)=>b.stimes-a.stimes);
        this.log = { show: true, jobs, name: '', tabs: true };
      },
      editGroup(group) {
        const limits = group?.spec?.resourceLimits || {};
        const values = { ...(limits.resources || {}) };
        const covered = limits.coveredResources || [];
        const quotas = {};
        for (const key of quotaKeys) {
          const raw = String(values[key] ?? '');
          const unit =
            key === 'cpu'
              ? raw.endsWith('m')
                ? 'm'
                : '核'
              : key === 'memory'
              ? raw.endsWith('Mi')
                ? 'Mi'
                : 'Gi'
              : '';
          quotas[key] = {
            checked: covered.includes(key),
            value: raw.replace(/(Gi|Mi|m|M)$/, '') || '',
            unit,
          };
        }
        const splitBandwidth =
          values['ingress-bandwidth'] !== undefined &&
          values['ingress-bandwidth'] !== values['egress-bandwidth'];
        const existingTolerations = group?.spec?.tolerations || [];
        const tolerateNodes = tolerationKeys.every((key,index) =>
          existingTolerations.some((item) => item.key === key && item.operator === 'Exists' && item.effect === (index === 0 ? 'NoExecute' : 'NoSchedule'))
        );
        this.form = {
          show: true,
          exists: Boolean(group),
          name: group?.metadata?.name || '',
          queueing: group?.spec?.queueingStrategy !== 'Disabled',
          strategy: group?.spec?.queueingStrategy || 'BestEffortFIFO',
          placementStrategy: group?.spec?.placementStrategy || 'binpack',
          quotas,
          splitBandwidth,
          nodeLabels: Object.entries(group?.spec?.nodeLabels || {}).map(
            ([key, value]) => ({ key, value })
          ),
          tolerateNodes,
          otherTolerations: tolerateNodes
            ? existingTolerations.filter((item) => !(
                (item.key === tolerationKeys[0] && item.operator === 'Exists' && item.effect === 'NoExecute') ||
                (item.key === tolerationKeys[1] && item.operator === 'Exists' && item.effect === 'NoSchedule')
              ))
            : existingTolerations,
          otherQuotas: Object.fromEntries(
            Object.entries(values).filter(([key]) => !quotaKeys.includes(key))
          ),
          coveredQuotas: covered.filter((key) => !quotaKeys.includes(key)),
        };
      },
      async saveGroup() {
        const name = this.form.name;
        if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name) || name.length > 63) {
          this.$message.error('请填写有效的分组名称');
          return;
        }
        const old = this.groups.find((item) => item.metadata.name === name);
        const values = { ...(old?.spec?.resourceLimits?.resources || {}), ...this.form.otherQuotas };
        const coveredResources = [...this.form.coveredQuotas];
        for (const key of quotaKeys) {
          const row = this.form.quotas[key];
          if (key === 'ingress-bandwidth' && !this.form.splitBandwidth)
            continue;
          if (!row.checked) continue;
          if (!/^\d+(\.\d+)?$/.test(row.value) || Number(row.value) <= 0) {
            this.$message.error('请填写大于 0 的配额值');
            return;
          }
          values[key] =
            row.value +
            (key === 'cpu'
              ? row.unit === 'm'
                ? 'm'
                : ''
              : key === 'memory'
              ? row.unit
              : key === 'ephemeral-storage'
              ? 'Gi'
              : key.includes('bandwidth')
              ? 'M'
              : '');
          coveredResources.push(key);
        }
        if (!this.form.splitBandwidth && coveredResources.includes('egress-bandwidth')) {
          values['ingress-bandwidth'] = values['egress-bandwidth'];
          coveredResources.push('ingress-bandwidth');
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
        const tolerations = this.form.tolerateNodes
          ? this.form.otherTolerations.filter((item) => !(
              (item.key === tolerationKeys[0] && item.operator === 'Exists' && item.effect === 'NoExecute') ||
              (item.key === tolerationKeys[1] && item.operator === 'Exists' && item.effect === 'NoSchedule')
            ))
          : [...this.form.otherTolerations];
        if (this.form.tolerateNodes)
          tolerations.push(
            { key: tolerationKeys[0], operator: 'Exists', effect: 'NoExecute' },
            { key: tolerationKeys[1], operator: 'Exists', effect: 'NoSchedule' }
          );
        const path =
          '/apis/w7panel.com/v1alpha1/namespaces/' +
          this.namespaceActive +
          '/appgroups';
        const group = old
          ? JSON.parse(JSON.stringify(old))
          : {
              apiVersion: 'w7panel.com/v1alpha1',
              kind: 'AppGroup',
              metadata: { name, namespace: this.namespaceActive, labels: { 'w7panel.com/resource-type': 'batch' } },
              spec: {
                source: 'local', identifie: name, type: 'custom', version: '',
                upgradingVersion: '', title: name, logo: '', description: '', suffix: '',
                zpkUrl: '', helmConfig: { chartName: '', repository: '', version: '' }, isHelm: false,
              },
            };
        group.spec = {
          ...group.spec,
          queueingStrategy: this.form.queueing
            ? (this.form.strategy === 'StrictFIFO' ? 'StrictFIFO' : 'BestEffortFIFO')
            : 'Disabled',
          placementStrategy: this.form.placementStrategy,
          resourceLimits: { coveredResources, resources: values },
          nodeLabels,
          tolerations,
        };
        delete group.spec.queueingEnabled;
        await (old
          ? k8sproxy.put(path + '/' + name, group)
          : k8sproxy.post(path, group));
        this.form.show = false;
        this.selectedName = name;
        await this.getGroups();
      },
      async deleteGroup(group) {
        await k8sproxy.delete(
          '/apis/w7panel.com/v1alpha1/namespaces/' +
            this.namespaceActive +
            '/appgroups/' +
            group.metadata.name
        );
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
