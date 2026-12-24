<template>
    <div class="padding-20">
        <route-breadcrumb />
        <div class="task-toolbar mb-20">
            <a-space v-if="selectedName">
                <a-button @click="openGroup('')"><icon-left /> 返回分组</a-button>
                <strong>{{ currentGroup ? getAppGroupTitle(currentGroup) : selectedName }}</strong>
                <a-tag v-if="systemGroup">系统分组</a-tag>
            </a-space>
            <div v-else>
                <a-button v-if="permission.includes('app/jobgroups/add')" type="primary" @click="$refs.config.editGroup()"><icon-plus /> 新增分组</a-button>
            </div>
            <a-button v-if="!currentGroup" :loading="loading" @click="getData()"><icon-refresh /> 刷新</a-button>
        </div>
        <a-alert v-if="error" type="error" class="mb-20">{{ error }}</a-alert>
        <jobgroup ref="config" :key="selectedName" :current-group="currentGroup" :tasks="[...list, ...joblist]"
            @saved="onGroupSaved" @deleted="openGroup('')" @refresh="getData" @log="showHis" />

        <div v-if="!selectedName" class="bg-white padding-20">
            <a-table :data="visibleGroups" :loading="loading" row-key="name" :pagination="false" :bordered="false">
                <template #columns>
                    <a-table-column title="分组名称">
                        <template #cell="{record}">
                            <a-link @click="openGroup(record.name)">{{ record.title }}</a-link>
                            <div v-if="record.title !== record.name" class="subtext">{{ record.name }}</div>
                        </template>
                    </a-table-column>
                    <a-table-column title="周期执行" data-index="cronJobCount" />
                    <a-table-column title="单次执行" data-index="jobCount" />
                    <a-table-column title="资源配额" data-index="quota" />
                    <a-table-column title="排队" data-index="queueing" />
                    <a-table-column title="操作"><template #cell="{record}"><a-link @click="openGroup(record.name)">查看任务</a-link></template></a-table-column>
                </template>
                <template #empty><a-empty description="暂无任务分组" /></template>
            </a-table>
        </div>

        <div v-else-if="currentGroup" class="bg-white padding-20 mt-20">
            <div class="task-toolbar">
                <strong>关联任务</strong>
                <a-button v-if="canAddTask" type="primary" @click="openCronjobDrawer()"><icon-plus /> 新增任务</a-button>
            </div>
            <a-tabs v-model:active-key="activekey">
                <a-tab-pane key="1" :title="'周期执行（'+list.length+'）'" />
                <a-tab-pane key="2" :title="'单次执行（'+joblist.length+'）'" />
            </a-tabs>
            <a-table class="cptable" :data="activekey === '1' ? list : joblist" :loading="loading" row-key="key" :pagination="false" :bordered="false">
                <template #columns>
                    <a-table-column title="任务名称">
                        <template #cell="{record}">
                            <span class="point" :class="record.status_class" :title="record.status_text"></span>
                            <a-link :title="record.type === 'jobs' ? '查看日志' : '查看执行记录'" @click="showHis(record)">{{record.title || record.name}}</a-link>
                            <div v-if="record.title && record.title !== record.name" class="subtext">{{record.name}}</div>
                        </template>
                    </a-table-column>
                    <a-table-column title="来源" data-index="sourceTitle" />
                    <template v-if="activekey === '1'">
                        <a-table-column title="执行周期" data-index="schedule_txt" />
                        <a-table-column title="上次执行时间" data-index="last_schedule" />
                        <a-table-column title="创建时间" data-index="create" />
                        <a-table-column title="并发策略" :width="144">
                            <template #cell="{record}">
                                <a-select :model-value="record.dataItem.spec.concurrencyPolicy || 'Allow'" size="small"
                                    :options="concurrencyPolicies" :loading="savingPolicies.has(record.key)"
                                    :disabled="!canChangePolicy(record)" @change="value=>changeConcurrencyPolicy(record,value)" />
                            </template>
                        </a-table-column>
                        <a-table-column title="状态">
                            <template #cell="{record}">
                                <a-switch :model-value="!record.suspend" :disabled="readOnly(record) || !permission.includes('app/cronjob/edit')" @change="value=>changeSuspend(record,!value)" />
                            </template>
                        </a-table-column>
                    </template>
                    <template v-else>
                        <a-table-column title="状态"><template #cell>-</template></a-table-column>
                        <a-table-column title="执行时间" data-index="startTime" />
                        <a-table-column title="执行时长" data-index="duration" />
                    </template>
                    <a-table-column v-if="!systemGroup || canDeleteTasks" title="操作" :width="148">
                        <template #cell="{record}">
                            <template v-if="!readOnly(record)">
                                <a-tooltip v-if="debug || record.type === 'cronjobs'" content="YAML">
                                    <i class="opt-icon" @click="toYaml(record)"><icon-code /></i>
                                </a-tooltip>
                                <a-tooltip v-if="permission.includes('app/cronjob/add')" :content="record.type === 'jobs' ? '立即执行' : '执行一次'">
                                    <i class="opt-icon" @click="record.type === 'jobs' ? copyJob(record) : exeOnce(record)">
                                        <icon-play-circle v-if="record.type === 'jobs'" />
                                        <icon-play-arrow v-else />
                                    </i>
                                </a-tooltip>
                                <a-tooltip v-if="permission.includes('app/cronjob/edit')" :content="record.type === 'jobs' ? '编辑并重新执行' : '编辑'">
                                    <i class="opt-icon" @click="toEdit(record)"><icon-edit /></i>
                                </a-tooltip>
                            </template>
                            <a-popconfirm v-if="canDeleteTask(record)" content="确认要删除该任务吗？" @ok="toDelete(record)" position="lt" class="popconfirm-delete" type="warning" :ok-button-props="{status:'danger'}">
                                <a-tooltip content="删除"><i class="opt-icon"><icon-delete /></i></a-tooltip>
                            </a-popconfirm>
                            <span v-else-if="record.readOnly">—</span>
                        </template>
                    </a-table-column>
                </template>
            </a-table>
        </div>
        <a-spin v-else-if="loading" />

        <job-log :show="jobLogModal.show" mode="modal" title="执行记录" :job-list="jobLogModal.jobList" :job-name="jobLogModal.jobName"
            :show-tabs="jobLogModal.showTabs" :installation="jobLogModal.installation" :namespace="jobLogModal.namespace || namespaceActive" :tail-lines="100" @close="closeJobLog" />
        <cronjob-drawer v-if="currentGroup && !systemGroup" :show="form.show" :id="form.id" :uid="form.uid" :type="form.type"
            :group="currentGroup" @close="closeForm" />
        <yaml-drawer :show="yamlData.show" :title="yamlData.title" :data="yamlData.data" :disabled="!permission.includes('app/cronjob/edit')"
            :nofooter="!permission.includes('app/cronjob/edit')" @submit="yamlData.submit" @cancel="yamlData.show=false" />
    </div>
</template>

<script>
import { k8sproxy } from '@/utils/api';
import { jobMetadataForCreate, jobResult, isBatchGroup, isSystemBatchGroup, hasAppGroupAttribute, getAppGroupApi, GROUP_NAMESPACE_LABEL, getAppGroupTitle, taskGroupName, isInstallationJob, taskSource } from '@/utils/appgroup';
import yamlDrawer from '@/components/yaml-drawer.vue';
import cronjobDrawer from './cronjob-drawer.vue';
import jobgroup from './jobgroup.vue';
import { getPermission, getUserInfo } from '@/utils/auth';
import jobLog from '@/components/job-log.vue';
import { useNamespaceStore } from '@/store';

export default {
    components: { yamlDrawer, cronjobDrawer, jobgroup, jobLog },
    data(){
        return {
            namespaceActive: '', groups: [], taskCounts: new Map(), currentGroup: null, list: [], joblist: [], allJobs: [],
            loading: false, refreshing: false, error: '', request: null, refreshTimer: null,
            activekey: '1', permission: [], debug: false,
            concurrencyPolicies: [
                { value: 'Allow', label: '允许并发' },
                { value: 'Forbid', label: '禁止并发' },
                { value: 'Replace', label: '替换执行' },
            ],
            savingPolicies: new Set(),
            yamlData: { show: false }, jobLogModal: { show: false },
            form: { show: false },
        };
    },
    computed: {
        selectedName(){
            return typeof this.$route?.query.group === 'string' ? this.$route.query.group : '';
        },
        visibleGroups(){
            return this.groups.map(group=>{
                const name = group.metadata.name;
                const counts = this.taskCounts.get(group.metadata.name);
                const policy = group.spec?.scheduling;
                const limits = policy?.resourceLimits;
                const quota = (limits?.coveredResources || []).map(key=>{
                    const labels = { cpu: 'CPU', memory: '内存', 'ephemeral-storage': '系统盘', pods: '并发数',
                        'ingress-bandwidth': '下行带宽', 'egress-bandwidth': '上行带宽' };
                    return (labels[key] || key)+' '+(limits.resources?.[key] ?? '—');
                }).join(' · ');
                return {
                    name, title: getAppGroupTitle(group),
                    cronJobCount: counts?.cronJobCount ?? 0,
                    jobCount: counts?.jobCount ?? 0,
                    quota: quota || '未限制',
                    queueing: policy?.queueingStrategy === 'Disabled' ? '已关闭' : (quota ? '已开启' : '未设置配额'),
                };
            });
        },
        systemGroup(){
            return isSystemBatchGroup(this.currentGroup);
        },
        inBatchGroup(){
            return isBatchGroup(this.currentGroup) && this.currentGroup.metadata.name === this.selectedName;
        },
        canAddTask(){
            return this.inBatchGroup && !this.systemGroup && this.permission.includes('app/cronjob/add');
        },
        canDeleteTasks(){
            return this.inBatchGroup && !hasAppGroupAttribute(this.currentGroup, 'deny-delete') &&
                this.permission.includes('app/cronjob/delete');
        },
    },
    created(){
        this.debug = getUserInfo()?.['w7.cc/debug'] === 'true';
        this.permission = getPermission() || [];
        this.namespaceActive = useNamespaceStore().namespace;
        this.getData();
        this.refreshTimer = setInterval(()=>{
            if (!document.hidden && !this.selectedName && !this.refreshing && !this.error) this.getData(true);
        }, 15000);
    },
    beforeUnmount(){
        clearInterval(this.refreshTimer);
        this.request?.abort();
    },
    watch: {
        selectedName(){
            this.currentGroup = null;
            this.groups = [];
            this.taskCounts = new Map();
            this.list = [];
            this.joblist = [];
            this.allJobs = [];
            this.form.show = false;
            this.yamlData.show = false;
            this.closeJobLog();
            this.getData();
        },
    },
    methods: {
        getAppGroupTitle,
        jobResult,
        openGroup(name){
            const query = { ...this.$route.query };
            delete query.group;
            delete query.tab;
            if (name) query.group = name;
            this.$router.push({ path: this.$route.path, query });
        },
        onGroupSaved(name){
            if (this.selectedName === name) return this.getData();
            this.openGroup(name);
        },
        openCronjobDrawer(){
            if (!this.canAddTask) return;
            this.form = { show: true, id: '', type: this.activekey === '2' ? 'job' : 'cronjob' };
        },
        closeForm(saved, tab){
            this.form.show = false;
            if (!saved) return;
            this.activekey = tab;
            this.getData();
        },
        async readTasks(signal, counts){
            const ns = this.namespaceActive;
            // 首页只累计当前空间的批处理组，详情保留原始任务及周期执行记录。
            const read = async kind=>{
                const path = '/apis/batch/v1/namespaces/'+ns+(kind === 'Job' ? '/jobs' : '/cronjobs');
                const params = { limit: 200 };
                const list = [];
                do {
                    const { data } = await k8sproxy.get(path, { params: { ...params }, signal });
                    if (signal.aborted) return [];
                    for (const task of data.items || []) {
                        if (!counts) {
                            list.push(task);
                            continue;
                        }
                        const count = counts.get(taskGroupName(task, ns, kind));
                        if (!count) continue;
                        if (kind === 'Job') count.jobCount++;
                        else count.cronJobCount++;
                    }
                    params.continue = data.metadata?.continue;
                } while (params.continue);
                return list;
            };
            const [jobs, crons] = await Promise.all([read('Job'), read('CronJob')]);
            return { jobs, crons };
        },
        async getData(background = false){
            this.request?.abort();
            this.request = new AbortController();
            const { signal } = this.request;
            this.refreshing = true;
            this.loading = !background;
            this.error = '';
            const ns = this.namespaceActive;
            const name = this.selectedName;
            const belongs = g=>isBatchGroup(g) && g.metadata.labels[GROUP_NAMESPACE_LABEL] === ns &&
                !g.metadata.deletionTimestamp && !!g.metadata.name;
            try {
                if (!name) {
                    const labelSelector = GROUP_NAMESPACE_LABEL+'='+ns+',w7panel.com/resource-type=batch';
                    const { data } = await k8sproxy.get(getAppGroupApi(), { params: { labelSelector }, signal });
                    if (signal.aborted) return;
                    const groups = (data.items || []).filter(belongs);
                    const counts = new Map(groups.map(group=>[group.metadata.name, { jobCount: 0, cronJobCount: 0 }]));
                    if (groups.length) await this.readTasks(signal, counts);
                    if (signal.aborted) return;
                    this.groups = groups;
                    this.taskCounts = counts;
                    return;
                }
                const { data: group } = await k8sproxy.get(getAppGroupApi(name), { signal });
                if (signal.aborted) return;
                if (!belongs(group) || group.metadata.name !== name) throw new Error('当前空间不存在该任务分组');
                const { jobs, crons } = await this.readTasks(signal);
                if (signal.aborted) return;
                const entering = !this.currentGroup;
                this.currentGroup = group;
                this.setTasks(jobs, crons);
                if (entering) this.activekey = (this.$route.query.tab === '2' || (!this.list.length && this.joblist.length)) ? '2' : '1';
            } catch (error) {
                if (signal.aborted) return;
                this.error = error?.response?.data?.message || error.message || '加载计划任务失败，请刷新重试';
                if (name) this.currentGroup = null;
            } finally {
                if (!signal.aborted) {
                    this.loading = false;
                    this.refreshing = false;
                }
            }
        },
        setTasks(jobs, crons){
            const ns = this.namespaceActive;
            this.allJobs = jobs;
            const matches = (task, kind)=>taskGroupName(task, ns, kind) === this.currentGroup.metadata.name;
            const queued = new Set((this.currentGroup.status?.scheduling?.items || [])
                .filter(item=>item.kind === 'Job' && item.phase === 'Queued').map(item=>item.uid));
            this.joblist = jobs.filter(job=>matches(job,'Job')).map(job=>{
                const row = this.formatJobHistory(job);
                return { ...row, key: job.metadata.uid, sourceTitle: taskSource(job, 'Job', this.currentGroup),
                    readOnly: isInstallationJob(job),
                    status_text: row.suspend && queued.has(job.metadata.uid) ? '排队中' : row.status_text };
            }).sort((a,b)=>b.stimes-a.stimes);
            this.list = crons.filter(cron=>matches(cron,'CronJob')).map(cron=>{
                const row = {
                    key: cron.metadata.uid, name: cron.metadata.name, title: cron.metadata.annotations?.title || cron.metadata.annotations?.['w7panel.com/title'], type: 'cronjobs', dataItem: cron,
                    sourceTitle: taskSource(cron, 'CronJob', this.currentGroup), readOnly: isInstallationJob(cron),
                    schedule_txt: this.getCron(cron.spec.schedule) || cron.spec.schedule,
                    last_schedule: window.formatDate(cron.status?.lastScheduleTime || '') || '-',
                    create: window.formatDate(cron.metadata.creationTimestamp), suspend: !!cron.spec.suspend,
                    searchJob: cron.spec.jobTemplate?.metadata?.labels?.searchJob,
                };
                const last = jobs.filter(job=>this.belongsToCron(job,row)).sort((a,b)=>Date.parse(b.metadata.creationTimestamp)-Date.parse(a.metadata.creationTimestamp))[0];
                row.status_class = last && jobResult(last).status_class;
                return row;
            });
        },
        belongsToCron(job, row){
            const meta = job.metadata;
            const owner = meta.ownerReferences?.find(ref=>ref.kind === 'CronJob');
            if (owner) return owner.uid && row.key ? owner.uid === row.key : owner.name === row.name;
            if (meta.labels?.['w7panel.com/cronjob-uid']) return meta.labels['w7panel.com/cronjob-uid'] === row.key;
            return !!row.searchJob && meta.labels?.searchJob === row.searchJob;
        },
        async showHis(item){
            if (item.type === 'jobs') {
                this.jobLogModal = { show: true, jobList: [], jobName: item.name, showTabs: false,
                    namespace: item.dataItem.metadata.namespace, installation: isInstallationJob(item.dataItem) };
                return;
            }
            const signal = this.request.signal;
            const params = item.searchJob ? { labelSelector: 'searchJob='+item.searchJob } : {};
            const res = await k8sproxy.get('/apis/batch/v1/namespaces/'+this.namespaceActive+'/jobs', { params, signal });
            if (signal.aborted) return;
            const history = new Map();
            // 补齐首次加载时找到的旧版无标签执行记录。
            const legacy = item.searchJob ? this.allJobs.filter(job=>job.metadata.labels?.searchJob !== item.searchJob) : [];
            for (const job of legacy.concat(res.data.items || [])) {
                if (this.belongsToCron(job,item)) history.set(job.metadata.uid || job.metadata.name, this.formatJobHistory(job));
            }
            this.jobLogModal = { show: true, jobList: [...history.values()].sort((a,b)=>b.stimes-a.stimes), jobName: '', showTabs: true };
        },
        closeJobLog(){
            this.jobLogModal = { show: false };
        },
        formatJobHistory(job){
            let duration = '';
            if(job.status?.completionTime && job.status?.startTime){
                const startTime = new Date(job.status.startTime);
                const completionTime = new Date(job.status.completionTime);
                duration = Math.floor((completionTime - startTime) / 1000) + '秒';
            }
            return {
                title: job.metadata?.annotations?.title || job.metadata?.annotations?.['w7panel.com/title'] || job.metadata?.name,
                name: job.metadata?.name,
                startTime: window.formatDate(job.status?.startTime || ''),
                stimes: job.status?.startTime ? new Date(job.status.startTime).getTime() : 0,
                completionTime: window.formatDate(job.status?.completionTime || ''),
                duration,
                ...this.jobResult(job),
                dataItem: job,
                type: 'jobs',
            };
        },
        readOnly(row){
            return row.readOnly || this.systemGroup || isInstallationJob(row.dataItem);
        },
        async currentTask(row, type, options){
            if (this.readOnly(row)) return;
            const name = this.selectedName;
            const signal = this.request?.signal;
            const path = '/apis/batch/v1/namespaces/'+this.namespaceActive+'/'+type+'/'+row.name;
            const { data } = await k8sproxy.get(path, options);
            if (name !== this.selectedName || signal?.aborted || isInstallationJob(data)) return;
            if (row.dataItem && (row.dataItem.metadata.uid !== data.metadata.uid ||
                taskGroupName(data,this.namespaceActive,type === 'jobs' ? 'Job' : 'CronJob') !== this.currentGroup.metadata.name)) {
                this.$message.error('任务已变化，请刷新后重试');
                return;
            }
            return data;
        },
        async toYaml(row){
            const data = await this.currentTask(row, row.type);
            if (!data) return;
            const path = '/apis/batch/v1/namespaces/'+this.namespaceActive+'/'+row.type+'/'+row.name;
            this.yamlData = {
                show: true, data, title: row.title || row.name,
                submit: async updated=>{
                    if (!this.permission.includes('app/cronjob/edit')) return;
                    if (updated.metadata?.name !== row.name || updated.metadata.namespace !== this.namespaceActive ||
                        (updated.metadata.uid && updated.metadata.uid !== data.metadata.uid) || taskGroupName(updated, this.namespaceActive, data.kind) !== this.currentGroup.metadata.name) {
                        return this.$message.error('不能修改任务名称、空间、UID 或分组');
                    }
                    updated.metadata.uid = data.metadata.uid;
                    updated.metadata.resourceVersion = data.metadata.resourceVersion;
                    await k8sproxy.put(path, updated);
                    this.$message.success('修改成功');
                    this.yamlData.show = false;
                    this.getData();
                },
            };
        },
        toEdit(row){
            if (this.readOnly(row)) return;
            this.form = { show: true, id: row.name, uid: row.dataItem.metadata.uid,
                type: row.type === 'jobs' ? 'job' : 'cronjob' };
        },
        async exeOnce(row){
            const data = await this.currentTask(row, 'cronjobs');
            if (!data) return;
            const { metadata, spec } = data.spec.jobTemplate;
            return this.createRun({
                metadata: {
                    labels: { ...data.metadata.labels, ...metadata?.labels, 'w7panel.com/job-source': 'cronjob', 'w7panel.com/cronjob-uid': data.metadata.uid },
                    annotations: { ...data.metadata.annotations, ...metadata?.annotations },
                },
                spec,
            });
        },
        async copyJob(row){
            const data = await this.currentTask(row, 'jobs');
            if (data) return this.createRun(data);
        },
        async createRun(data){
            if (isInstallationJob(data)) return;
            const path = '/apis/batch/v1/namespaces/' + this.namespaceActive + '/jobs';
            const { template, ...spec } = data.spec;
            delete spec.selector;
            delete spec.manualSelector;
            const job = {
                apiVersion: 'batch/v1',
                kind: 'Job',
                metadata: {
                    name: this.createName(12),
                    namespace: this.namespaceActive,
                    ...jobMetadataForCreate(data.metadata),
                },
                spec: {
                    ...spec,
                    suspend: false,
                    template: { ...template, metadata: jobMetadataForCreate(template.metadata) },
                },
            };
            const res = await k8sproxy.post(path, job, {loading:true});
            if(res?.data){
                this.$message.success('操作成功');
                this.getData();
            }
        },
        canChangePolicy(row){
            return row.type === 'cronjobs' && this.inBatchGroup && !this.readOnly(row) &&
                this.permission.includes('app/cronjob/edit') && !this.savingPolicies.has(row.key);
        },
        async changeConcurrencyPolicy(row, value){
            if (!this.canChangePolicy(row) || !this.concurrencyPolicies.some(option=>option.value === value) ||
                value === (row.dataItem.spec.concurrencyPolicy || 'Allow')) return;
            this.savingPolicies.add(row.key);
            try {
                const data = await this.currentTask(row, 'cronjobs', { noAlert: true });
                if (!data) return;
                const { uid, resourceVersion } = data.metadata;
                const path = '/apis/batch/v1/namespaces/'+this.namespaceActive+'/cronjobs/'+row.name;
                const result = await k8sproxy.patch(path, {
                    metadata: { uid, resourceVersion }, spec: { concurrencyPolicy: value },
                }, { headers: { 'Content-Type': 'application/merge-patch+json' }, noAlert: true });
                if (result?.data?.spec?.concurrencyPolicy !== value) throw new Error('保存并发策略失败');
                row.dataItem.spec.concurrencyPolicy = value;
                this.$message.success('并发策略已更新');
            } catch (error) {
                this.$message.error(error?.response?.data?.message || error.message || '保存并发策略失败');
            } finally {
                this.savingPolicies.delete(row.key);
            }
        },
        async changeSuspend(row, suspend){
            const data = await this.currentTask(row, 'cronjobs');
            if (!data) return;
            data.spec.suspend = suspend;
            await k8sproxy.put('/apis/batch/v1/namespaces/'+this.namespaceActive+'/cronjobs/'+row.name, data);
            this.$message.success('操作成功');
            this.getData();
        },
        canDeleteTask(row){
            return this.canDeleteTasks && !row.readOnly && !isInstallationJob(row.dataItem);
        },
        toDelete(row){
            if (!this.canDeleteTask(row)) return;
            const uid = row.dataItem?.metadata?.uid;
            if (!uid) return this.$message.error('任务已变化，请刷新后重试');
            return k8sproxy.delete('/apis/batch/v1/namespaces/'+ this.namespaceActive +'/'+ row.type +'/'+row.name, {
                data: { apiVersion: 'v1', kind: 'DeleteOptions', preconditions: { uid } },
            }).then(res=>{
                this.$message.success('删除成功');
                this.getData();
            })
        },

        createName(length){
            let len = length || 8;
            let s = 'abcdefghijklmnopqrstuvwxyz';
            let p = '';
            for(var i=0; i<len; i++){
                p = p + s[parseInt(Math.random()*s.length)]
            }
            return p;
        },
        getCron(cron,getObj){
            let txt = '';
            let obj = {};
            if(!cron){return getObj ? obj : txt;}
            let m = null;
            if(m = cron.match(/^(\d+) (\d+) (\d+) \* \?/)){
                let time = this.getTime(m[2], m[1], 0);
                txt = `每月${m[3]}日 ${time} 执行`;
                obj = {cycle:'everymon', week:1, day:Number(m[3]), hour:Number(m[2]), min:Number(m[1]), second:0, };
            }else if(m = cron.match(/^(\d+) (\d+) \? \* (\d)/)){
                let w = '日一二三四五六';
                let time = this.getTime(m[2], m[1], 0);
                txt = `每周${w[m[3]]} ${time} 执行`;
                obj = {cycle:'everyweek', week:Number(m[3]), day:1, hour:Number(m[2]), min:Number(m[1]), second:0, };
            }else if(m = cron.match(/^(\d+) (\d+) \* \* \*/)){
                let time = this.getTime(m[2], m[1], 0);
                txt = `每天 ${time} 执行`;
                obj = {cycle:'everyday', week:1, day:1, hour:Number(m[2]), min:Number(m[1]), second:0, };
            }else if(m = cron.match(/^(\d+) \* \* \* \*/)){
                let time = this.getTime(null, m[1], 0);
                txt = `每小时 ${time} 执行`;
                obj = {cycle:'everyhour', week:1, day:1, hour:0, min:Number(m[1]), second:0, };
            }else if(m = cron.match(/^(\d+) (\d+) [\d\*]+\/(\d+) \* \?/)){
                let time = this.getTime(m[2], m[1], m[0]);
                txt = `每隔${m[3]}天，${time} 执行`;
                obj = {cycle:'eoday', week:1, day:Number(m[3]), hour:Number(m[2]), min:Number(m[1]), second:0, };
            }else if(m = cron.match(/^(\d+) [\d\*]+\/(\d+) \* \* \*/)){
                let time = this.getTime(null, m[1], 0);
                txt = `每隔${m[2]}小时，${time} 执行`;
                obj = {cycle:'eohour', week:1, day:1, hour:Number(m[2]), min:Number(m[1]), second:0, };
            }else if(m = cron.match(/^[\d\*]+\/(\d+) \* \* \* \*/)){
                txt = `每隔${m[1]}分钟执行`;
                obj = {cycle:'eomin', week:1, day:1, hour:0, min:Number(m[1]), second:0, };
            }
            return getObj ? obj : txt;
        },
        getTime(h,m,s){
            if(h!==null){
                h = Number(h)
                h = h<10? '0'+h : h;
            }
            m = Number(m)
            m = m<10? '0'+m : m;
            s = Number(s)
            s = s<10? '0'+s : s;
            return (h===null? '' : (h+':'))+m+':'+s;
        },
    }
}
</script>

<style scoped>
.task-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.subtext { color: var(--color-text-3); font-size: 12px; margin-top: 4px; }
.point{display:inline-block; width:8px; height:8px; border-radius:50%; background:#999; margin-left:6px; margin-right:6px;}
.point.c-red{background:#D00805;}
.point.c-green{background:#00A870;}
.point.gray{background:#999;}
</style>
