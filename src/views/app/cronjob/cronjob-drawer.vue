<template>
    <a-drawer :width="1000" :visible="visible" :ok-loading="saving" :ok-text="id && type === 'job' ? '创建并执行' : '确定'" @ok="submit" @cancel="closeDrawer()" unmountOnClose :popup-container="$popupContainer">
        <template #title>{{id ? (type === 'job' ? '编辑并重新执行' : '修改周期任务') : '添加任务'}}</template>
        <a-alert v-if="id && type === 'job'" type="warning">提交后会以新标识创建单次任务，可能立即执行或进入排队。原任务和日志会保留。</a-alert>
        <workload-form v-if="job" ref="editor" api-group="batch" :model="form" :settings="settings" :data="job"
            :id="id" :fixed-name="!!id" :namespace="namespaceActive" :mirror="mirror" @refresh-mirrors="getMirror"
            :common-global="commonGlobal ?? ['volumes', 'resources']" :common-container="commonContainer">
            <template #resources>
                <div v-if="bandwidth.length" class="task-bandwidth">
                    <div>
                        <span>{{ bandwidth.length === 1 ? bandwidth[0].label : '带宽' }}</span>
                        <a-checkbox v-if="bandwidth.length === 2" v-model="splitBandwidth" @change="mergeBandwidth">上下行</a-checkbox>
                    </div>
                    <resource-values :label="bandwidth.length === 1 ? bandwidth[0].label : '带宽'"
                        :placeholder="bandwidth.length === 1 ? bandwidth[0].label : '带宽'"
                        :labels="splitBandwidth ? ['上行', '下行'] : undefined"
                        :values="splitBandwidth ? bandwidth.map(row => row.value) : [bandwidth[0].value]"
                        @input="setBandwidth" />
                    <a-input size="large" readonly model-value="Mbps" />
                    <div class="c-99 bandwidth-hint" v-for="row in bandwidth.filter(item => resourceRequired(item.key))" :key="row.key">
                        {{ row.label }}必填，分组上限 {{ bandwidthLimit(row.key) }} Mbps，按每个 Pod 计入配额
                    </div>
                </div>
            </template>
        </workload-form>
    </a-drawer>
</template>

<script>
import { k8sproxy } from '@/utils/api';
import { jobMetadataForCreate, isInstallationJob, isBatchGroup, isSystemBatchGroup } from '@/utils/appgroup';
import { quantity } from '@/utils/app-overview.mjs';
import { podSettings, applyPodSettings, workloadMirrors, workloadReferenceError } from '@/utils/workload-form.mjs';
import { useNamespaceStore } from '@/store';
import WorkloadForm from '@/components/workload-form.vue';
import ResourceValues from '@/components/resource-values.vue';

function taskForm() {
    return {
        title: '',
        name: '',
        kind: 'cronjobs',
        schedule: '0 0 1 * ?',
        activeDeadlineSeconds: 300,
        backoffLimit: undefined,
    };
}

function taskBandwidth(task) {
    const job = task?.spec?.jobTemplate || task;
    const annotations = job?.spec?.template?.metadata?.annotations || {};
    return ['egress-bandwidth', 'ingress-bandwidth'].map(key => {
        const raw = annotations['kubernetes.io/' + key];
        const value = raw == null ? '' : String(quantity(raw) / 1e6);
        return { key, label: key === 'egress-bandwidth' ? '上行带宽' : '下行带宽', value, original: value };
    });
}

export default {
    props: ['id','show','defaultData','type','group','uid','commonGlobal','commonContainer'],
    components: { WorkloadForm, ResourceValues },
    data(){
        return {
            visible: false,
            saving: false,
            bandwidth: taskBandwidth(),
            splitBandwidth: false,
            namespaceActive: '',
            data: null,
            job: null,
            settings: podSettings(null, 'batch'),
            form: taskForm(),
            mirror: [],
        };
    },
    watch: {
        async show(visible, previous, onCleanup){
            this.visible = visible;
            if (!visible) return;
            this.job = null;
            let cancelled = false;
            onCleanup(() => { cancelled = true; });
            const mirrors = await workloadMirrors(k8sproxy, this.namespaceActive);
            if (cancelled) return;
            this.mirror = mirrors;
            await this.getData();
        },
    },
    created(){
        this.namespaceActive = useNamespaceStore().namespace;
    },
    methods: {
        resourceRequired(key) {
            if (!this.group?.spec?.scheduling?.resourceLimits?.coveredResources?.includes(key)) return false;
            // 暂停的周期计划允许先保存。单次任务另建 Job 时会取消原有的挂起。
            const spec = this.data?.spec;
            if (this.form.kind === 'jobs') return spec?.parallelism !== 0;
            const job = spec?.jobTemplate?.spec;
            return !spec?.suspend && !job?.suspend && job?.parallelism !== 0;
        },
        validateComputeLimits(task) {
            const spec = (task.spec.jobTemplate?.spec || task.spec).template.spec;
            for (const [key, label] of [['cpu', 'CPU'], ['memory', '内存']]) {
                if (!this.resourceRequired(key)) continue;
                const total = spec.resources?.limits?.[key];
                if (total != null) {
                    if (quantity(total) > 0) continue;
                    this.$message.error('Pod 的' + label + '上限必须大于 0');
                    return false;
                }
                const missing = [...spec.containers, ...(spec.initContainers || [])]
                    .find(c => !(quantity(c.resources?.limits?.[key]) > 0));
                if (missing) {
                    this.$message.error('请为容器 ' + missing.name + ' 设置大于 0 的' + label + '上限');
                    return false;
                }
            }
            return true;
        },
        setBandwidth(value, index) {
            if (this.splitBandwidth) this.bandwidth[index].value = value;
            else this.bandwidth.forEach(row => row.value = value);
        },
        mergeBandwidth(split) {
            if (!split) this.setBandwidth(this.bandwidth[0].value, 0);
        },
        resetBandwidth(rows) {
            this.bandwidth = rows;
            this.splitBandwidth = rows.length === 2 && rows[0].value !== rows[1].value;
        },
        bandwidthLimit(key) {
            return quantity(this.group.spec.scheduling.resourceLimits.resources?.[key]) / 1e6;
        },
        validateBandwidth() {
            for (const row of this.bandwidth) {
                const required = this.resourceRequired(row.key);
                if (!required && (row.value === '' || row.value === row.original)) continue;
                if ((!/^\d+(\.\d+)?$/.test(row.value) && row.value !== row.original) ||
                    !Number.isFinite(Number(row.value)) || Number(row.value) <= 0) {
                    this.$message.error('请填写大于 0 的' + row.label + '（Mbps）');
                    return false;
                }
            }
            return true;
        },
        async getMirror(){
            this.mirror = await workloadMirrors(k8sproxy, this.namespaceActive);
        },
        closeDrawer(saved){
            this.visible = false;
            this.$emit('close', saved, this.form.kind === 'jobs' ? '2' : '1');
        },
        async getData(){
            const id = this.id;
            this.form = taskForm();
            const form = this.form;
            form.kind = this.type === 'job' ? 'jobs' : 'cronjobs';
            this.data = null;
            this.job = null;
            this.resetBandwidth(id && form.kind === 'cronjobs' ? [] : taskBandwidth(this.defaultData));
            let task = this.defaultData;
            if (id) {
                const result = await k8sproxy.get('/apis/batch/v1/namespaces/' + this.namespaceActive + '/' + form.kind + '/' + id);
                if (!this.visible || this.id !== id || this.form !== form) return;
                task = result?.data;
                if (!task?.metadata || (this.uid && this.uid !== task.metadata.uid) || isInstallationJob(task)) {
                    this.$message.error('任务已变化或仅支持查看日志，请刷新后重试');
                    this.closeDrawer();
                    return;
                }
                const covered = this.group?.spec?.scheduling?.resourceLimits?.coveredResources || [];
                // 周期任务只需补齐分组限制中尚未填写的方向。
                this.resetBandwidth(taskBandwidth(task).filter(row => form.kind === 'jobs' ||
                    (covered.includes(row.key) && !(Number(row.value) > 0))));
            }
            this.data = task ? JSON.parse(JSON.stringify(task)) : null;
            this.job = this.data?.spec?.jobTemplate || this.data || {
                spec: { template: { spec: { containers: [{ name: 'my-container' }] } } },
            };
            this.settings = podSettings(this.job.spec?.template, 'batch');
            form.name = task?.metadata?.name || this.createName(12);
            const annotations = task?.metadata?.annotations;
            form.title = annotations?.title || annotations?.['w7panel.com/title'] || (id ? form.name : '');
            if (task) {
                form.schedule = task.spec?.schedule || form.schedule;
                form.activeDeadlineSeconds = this.job.spec?.activeDeadlineSeconds ?? (id ? undefined : 300);
                form.backoffLimit = this.job.spec?.backoffLimit;
            }
        },
        formTodata(){
            const data = (this.id || this.defaultData) ? JSON.parse(JSON.stringify(this.data)) : {
                apiVersion: 'batch/v1',
                metadata: { namespace: this.namespaceActive },
            };
            if (!this.id) data.metadata.name = this.form.name;
            data.metadata.annotations ||= {};
            data.metadata.annotations.title = this.form.title;
            const group = (!this.id && this.group?.metadata?.name) || data.metadata.annotations['w7panel.com/group-name'];
            if(group) data.metadata.annotations['w7panel.com/group-name'] = group;

            const {
                initContainers,
                containers,
                volumes,
                imagePullSecrets,
                saveSelectContainerLabels,
            } = this.$refs.editor.formToData();

            const previousJob = data.spec?.jobTemplate?.spec || data.spec || {};
            const previousTemplate = previousJob.template;
            const metadata = jobMetadataForCreate(previousTemplate?.metadata);
            for (const row of this.bandwidth) {
                // 仅改动用户编辑过的方向，原始单位和精度不经过显示值回写。
                if (row.value === row.original) continue;
                const key = 'kubernetes.io/' + row.key;
                if (row.value === '') delete metadata.annotations[key];
                else metadata.annotations[key] = row.value + 'M';
            }
            const template = {
                metadata,
                spec: {
                    ...previousTemplate?.spec,
                    initContainers: initContainers ?? previousTemplate?.spec?.initContainers,
                    containers,
                    volumes: volumes ?? previousTemplate?.spec?.volumes ?? [],
                    restartPolicy: previousTemplate?.spec?.restartPolicy || 'Never',
                    imagePullSecrets: imagePullSecrets ?? previousTemplate?.spec?.imagePullSecrets,
                },
            };
            applyPodSettings(template, this.settings);
            const affinity = template.spec.affinity || {};
            const selected = saveSelectContainerLabels?.[0];
            const selectors = [];
            if(selected && Object.keys(selected).length) selectors.push(selected);
            // 只在新增任务时应用分组的放置策略。编辑和再次执行沿用保存的模板。
            if(group && !this.id && (this.group?.spec?.scheduling?.placementStrategy || 'binpack') === 'binpack'){
                metadata.labels['w7panel.com/group-name'] = group;
                selectors.push({ 'w7panel.com/group-name': group });
            }
            if(selectors.length){
                template.spec.affinity = affinity;
                affinity.podAffinity ||= {};
                const terms = affinity.podAffinity.requiredDuringSchedulingIgnoredDuringExecution ||= [];
                for(const matchLabels of selectors){
                    const exists = terms.some(term => term.topologyKey === 'kubernetes.io/hostname' &&
                        JSON.stringify(term.labelSelector?.matchLabels) === JSON.stringify(matchLabels));
                    if(!exists) terms.push({ labelSelector: { matchLabels }, topologyKey: 'kubernetes.io/hostname' });
                }
            }

            const jobSpec = {
                ...previousJob,
                activeDeadlineSeconds: this.form.activeDeadlineSeconds ?? undefined,
                backoffLimit: this.form.backoffLimit ?? undefined,
                template,
            };
            const previousMetadata = data.spec?.jobTemplate?.metadata;
            const cronjobSpec = {
                jobTemplate: {
                    metadata: {
                        ...previousMetadata,
                        annotations: {
                            ...previousMetadata?.annotations,
                            title: this.form.title,
                            "w7panel.com/job-source": 'cronjob',
                            "w7panel.com/job-source-name": previousMetadata?.annotations?.['w7panel.com/job-source-name'] || data.metadata?.annotations?.['w7panel.com/job-source-name'] || data.metadata.name,
                            "w7panel.com/job-source-title": previousMetadata?.annotations?.['w7panel.com/job-source-title'] || data.metadata?.annotations?.['w7panel.com/job-source-title'] || this.form.title,
                        },
                        labels: {
                            ...previousMetadata?.labels,
                            // 编辑 CronJob 时必须保留该标识，否则历史 Job 将无法再按标签关联。
                            "searchJob": data.spec?.jobTemplate?.metadata?.labels?.searchJob || this.createName(10),
                        },
                    },
                    spec: jobSpec,
                },
            }

            data.kind = this.form.kind === 'cronjobs'? 'CronJob' : 'Job';
            if(this.form.kind === 'cronjobs'){
                data.spec = { ...data.spec, ...cronjobSpec };
                if (!this.id) data.spec.concurrencyPolicy = 'Forbid';
                if(group) data.spec.jobTemplate.metadata.annotations['w7panel.com/group-name'] = group;
                data.spec.jobTemplate.metadata.labels['w7panel.com/job-source'] = 'cronjob';
                data.spec.schedule = this.form.schedule;
            }else{
                // 单次任务会以新名称创建，选择器由 Kubernetes 重新生成。
                delete jobSpec.selector;
                delete jobSpec.manualSelector;
                delete jobSpec.suspend;
                data.spec = jobSpec;
                data.metadata.annotations = data.metadata.annotations || {};
                data.metadata.annotations["w7panel.com/job-source"] ||= data.metadata.labels?.["w7panel.com/job-source"] || 'custom';
                data.metadata.annotations["w7panel.com/job-source-name"] = data.metadata?.annotations?.['w7panel.com/job-source-name'] || data.metadata.name;
                data.metadata.annotations["w7panel.com/job-source-title"] = data.metadata?.annotations?.['w7panel.com/job-source-title'] || this.form.title;
                data.metadata.labels = data.metadata?.labels || {};
                data.metadata.labels.searchJob = data.metadata?.labels?.searchJob || this.createName(10);
                data.metadata.labels.type = 'job';
            }

            return data;
        },

        async submit(){
            const form = this.form;
            if (this.saving || !await this.$refs.editor?.validate() || form !== this.form) return;
            if (!isBatchGroup(this.group) || !this.group.metadata.name || isSystemBatchGroup(this.group)) {
                this.$message.error('请从可用的任务分组详情进入');
                return;
            }
            if (this.saving || (this.id && !this.data) || !this.validateBandwidth()) return;
            const data = this.formTodata();
            if (!this.validateComputeLimits(data)) return;
            const error = workloadReferenceError(data.spec.jobTemplate?.spec || data.spec, this.job?.spec);
            if (error) {
                this.$message.error(error);
                return;
            }
            this.saving = true;
            try {
                const once = form.kind === 'jobs';
                const path = '/apis/batch/v1/namespaces/'+this.namespaceActive+'/'+form.kind;
                if (this.id && once) {
                    data.metadata = {
                        name: this.createName(12), namespace: this.namespaceActive,
                        ...jobMetadataForCreate(data.metadata),
                    };
                    delete data.status;
                }
                const res = await (this.id && !once
                    ? k8sproxy.put(path+'/'+this.id, data, { loading: true, noAlert: true })
                    : k8sproxy.post(path, data, { loading: true, noAlert: true }));
                if (res?.data && form === this.form) {
                    this.$message.success('操作成功');
                    this.closeDrawer(true);
                }
            } catch (error) {
                this.$message.error(error?.response?.data?.message || error.message || '保存任务失败');
            } finally {
                this.saving = false;
            }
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
    }
}
</script>

<style scoped>
.task-bandwidth { display: grid; grid-template-columns: 120px minmax(0, 1fr) 96px; align-items: center; gap: 8px; width: 100%; }
.bandwidth-hint { grid-column: 1 / -1; font-size: 12px; }
</style>
