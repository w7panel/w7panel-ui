<template>
    <a-drawer :width="1000" :visible="visible" :ok-loading="saving" :ok-text="id && type === 'job' ? '创建并执行' : '确定'" @ok="submit" @cancel="closeDrawer()" unmountOnClose :popup-container="$popupContainer">
        <template #title>{{id ? (type === 'job' ? '编辑并重新执行' : '修改周期任务') : '添加任务'}}</template>
        <a-alert v-if="id && type === 'job'" type="warning">提交后会创建新的单次任务，可能立即执行或进入排队。原任务和日志会保留。</a-alert>
        <div class="bg-white bg-padding df jc-b">
            <a-form ref="form" :model="form" label-suffix="" label-width="130px" class="form-33-label mt-20 fc" auto-label-width>
                <a-form-item label="任务名称" field="title" :rules="[{required:true, message:'请输入名称'}]">
                    <a-input type="text" v-model="form.title" size="large" :spellcheck="false" placeholder="请输入任务名称" />
                </a-form-item>
                <a-form-item label="执行方式">
                    <div class="df df-c">
                        <a-radio-group :disabled="!!id" v-model="form.runtype" size="large" style="width:100%;">
                            <a-radio value="1">周期执行</a-radio>
                            <a-radio value="2">单次执行</a-radio>
                        </a-radio-group>
                        <cron-job v-if="form.runtype=='1'" :value="defaultSchedule" @change="v=>{form.schedule=v;}" />
                    </div>
                </a-form-item>

                <a-form-item label="执行顺序">
                    <a-radio-group v-model="form.sequence" size="large" style="width:100%;">
                        <a-radio :value="1">并发执行</a-radio>
                        <a-radio :value="2">顺序执行</a-radio>
                    </a-radio-group>
                </a-form-item>

                <a-form-item v-if="bandwidth.length" :label="bandwidth.length === 1 ? bandwidth[0].label : '带宽'"
                    :required="bandwidth.some(row => resourceRequired(row.key))">
                    <div class="task-bandwidth">
                        <resource-values label="带宽" :placeholder="bandwidth.length === 1 ? bandwidth[0].label : '带宽'"
                            :labels="splitBandwidth ? ['上行', '下行'] : undefined"
                            :values="splitBandwidth ? bandwidth.map(row => row.value) : [bandwidth[0].value]"
                            @input="setBandwidth" />
                        <a-input size="large" readonly model-value="Mbps" />
                        <a-checkbox v-if="bandwidth.length === 2" v-model="splitBandwidth" @change="mergeBandwidth">上下行</a-checkbox>
                        <div class="c-99 bandwidth-hint" v-for="row in bandwidth.filter(item => resourceRequired(item.key))" :key="row.key">
                            {{ row.label }}必填，分组上限 {{ bandwidthLimit(row.key) }} Mbps，按每个 Pod 计入配额
                        </div>
                    </div>
                </a-form-item>

                <app-form-volumes
                    :data="containerEditor.data"
                    ref="appformvolumes"
                    @submit="v=>containerEditor.volumes = v.volumes"
                />

                <app-form-container
                    ref="appformcontainer"
                    layout="cronjob"
                    :data="containerEditor.data"
                    :volumes="containerEditor.volumes || []"
                    @addVolumes="addVolumes"
                ></app-form-container>

            </a-form>
        </div>

        <form-drawer :show="cmform.show" :id="cmform.id" @submit="cmform.show=false;getConfigmap();" @close="cmform.show=false;"></form-drawer>

    </a-drawer>
</template>

<script>
import { k8sproxy } from '@/utils/api';
import { START_PARAMS_ANNOTATION, jobMetadataForCreate, isInstallationJob, isBatchGroup, isSystemBatchGroup } from '@/utils/appgroup';
import { quantity } from '@/utils/app-overview.mjs';

import cronJob from "@/components/cron-job.vue"
import {useNamespaceStore} from "@/store";
import ResourceValues from '@/components/resource-values.vue';
import appFormVolumes from '@/components/app-form-volumes.vue';
import CryptoJS  from 'crypto-js';
import formDrawer from '@/views/config/configmap/form-drawer.vue';
import appFormContainer from '@/components/app-form-container.vue';

const dataTemplate = {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: {
        name: 'my-deployment',
        labels: {
            app: 'my-app'
        }
    },
    spec: {
        replicas: 1,
        selector: {
            matchLabels: {
                app: 'my-app'
            }
        },
        template: {
            metadata: {
                labels: {
                    app: 'my-app'
                }
            },
            spec: {
                containers: [{}],
                imagePullSecrets: [{"name": ""}],
                volumes: [],
            }
        }
    }
}
const containerTemplate = {
    spec: {
        template: {
            spec: {
                containers: [{
                    name: 'my-container'
                }]
            }
        }
    }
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
    props: ['id','show','defaultData','type','group','uid'],
    data(){
        return {
            visible: false,
            saving: false,
            bandwidth: taskBandwidth(),
            splitBandwidth: false,
            namespaceActive: '',
            data: {},
            defaultSchedule: '0 0 1 * ?',


            configmap: [],
            configmapKeys: [],

            form: {
                title: '',
                runtype: '1',
                schedule: '0 0 1 * ?',
                sequence: 1,
                activeDeadlineSeconds: 300,
                backoffLimit: undefined,
            },
            mirror: [],

            customStorages: [],
            
            cmform: {
                show: false,
                id: '',
            },

            containerEditor: {
                data: null,
                volumes: null,
            },
        }
    },
    components: {
        cronJob,
        ResourceValues,
        appFormVolumes,
        formDrawer,
        appFormContainer,
    },
    watch: {
        show(v){
            this.visible = v;
            if (!v) return;
            this.data = null;
            this.containerEditor.data = null;
            this.getApps();
            this.getMirror();
            this.getStorage();
            this.getConfigmap();
            this.containerEditor.volumes = null;
            this.defaultSchedule = '0 0 1 * ?';
            this.form = {
                title: '',
                runtype: '1',
                schedule: '0 0 1 * ?',
                sequence: 1,
                activeDeadlineSeconds: 300,
                backoffLimit: undefined,
            }
            this.getData();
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
            if (this.form.runtype === '2') return spec?.parallelism !== 0;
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
        addVolumes(val){
            this.$nextTick(()=>{
                this.$refs.appformvolumes.addItemFromOut(val);
            });
        },
        delConfigmap(name){
            k8sproxy.delete("/api/v1/namespaces/"+ this.namespaceActive +"/configmaps/"+name,{loading:true}).then(res=>{
                if(!res?.data){return}
                this.getConfigmap();
            });
        },
        computedSubMd5(v){
            return CryptoJS.MD5(v + this.form.name).toString();
        },
        getConfigmap(){
            k8sproxy.get('/api/v1/namespaces/'+ this.namespaceActive +'/configmaps').then(res=>{
                let list = res?.data?.items || [];
                this.configmap = list.map(i=>{
                    return {
                        label: i.metadata.name, //i.metadata?.annotations?.title || i.metadata.name,
                        value: i.metadata.name,
                        // title: i.metadata?.annotations?.title,
                        // name: i.metadata.name,
                        // type: i.metadata?.annotations?.type,
                        // createTime: window.formatDate(i.metadata?.creationTimestamp)
                    }
                })
                this.configmapKeys = {};
                list.map(i=>{
                    this.configmapKeys[i.metadata.name] = Object.keys(i?.data||{});
                })
            })
        },
        getStorage(){
            k8sproxy.get('/api/v1/namespaces/'+ this.namespaceActive +'/persistentvolumeclaims').then(res=>{
                let data = res?.data || [];
                let list = data.items || [];
                list = list.filter(i=>!i.metadata.deletionTimestamp).map(item=>{
                    item.created_at = window.formatDate(item.metadata.creationTimestamp);
                    return {
                        title: item?.metadata?.annotations?.title,
                        name: item?.metadata?.name,
                        size: item?.spec?.resources?.requests?.storage,
                        storage_class: item?.spec?.storageClassName,
                        created_at: item.created_at,
                        creationTimestamp: new Date(item?.metadata?.creationTimestamp || 0).getTime(),
                    };
                })
                list.sort((a,b)=>(b.creationTimestamp - a.creationTimestamp));
                this.storages = list;
                // console.log(this.storages)
            }).then(()=>{
                k8sproxy.get('/api/v1/namespaces/'+ this.namespaceActive +'/configmaps/longhorn-volumes-config',{noAlert:true}).then(res=>{
                    if(!res?.data){return}
                    let arr = res.data?.data?.customs?.split(',');
                    let customsDefault = res?.data?.data?.default || '';
                    this.storages.map(i=>{
                        i.isCustom = arr.includes(i.name);
                        i.isDefault = i.name == customsDefault;
                    });
                    let customStorages = this.storages.filter(i=>i.isCustom);
                    this.customStorages = customStorages;
                })
            })
        },
        getMirror(){
            return k8sproxy.get('/api/v1/namespaces/'+ this.namespaceActive +'/secrets?fieldSelector=type=kubernetes.io/dockerconfigjson').then(res=>{
                let list = res?.data?.items || [];
                list = list.map(i=>i.metadata.name);
                this.mirror = list.map(i=>({name:i}));
            })
        },
        addContiner(){
            this.form.container.push({
                key: Math.max(...this.form.container.map(item=>item.key)) + 1,
                app: '',
                commandInput: '',
                appVolumes: [],

                mountsLs: [],
                mounts: [],
                hostPath: [],
                mountsFile: [],
            })
            this.form.ctnData.push({
                env: [],
                image: 'ccr.ccs.tencentyun.com/afan-public/busybox:curl',
                command: [],
            });
            this.editorInit();
        },
        closeDrawer(v){
            this.visible = false;
            this.$emit('close', v, this.form.runtype);
        },
        changeApp(item){
            let index = this.form.container.findIndex(v=>v.key==item.key);
            this.form.recordApp[index] = item.app;
            this.getAppData(item.app, index);
        },
        getAppData(name,index){
            let form = this.form.container[index];
            if(!name){
                this.form.ctnData[index] = {
                    image: 'ccr.ccs.tencentyun.com/afan-public/busybox:curl',
                    env: [],
                    command: this.form.ctnData[index]?.command || [],
                };
                form.appVolumes = [];
                form.startParams = [];
                return
            }
            k8sproxy.get("/apis/apps/v1/namespaces/"+ this.namespaceActive +"/deployments/"+name).then(res=>{
                let data = res?.data || {};
                this.form.ctnData[index] = data?.spec?.template?.spec?.containers?.[0] || {};
                
                form.appVolumes = data?.spec?.template?.spec?.volumes || [];
                form.startParams = this.comStartParams(name, this.form.ctnData[index].env || []);
                let {mounts, mountsFile, mountsLs, hostPath} = this.extractVolumeMounts(form.appVolumes, this.form.ctnData[index]?.volumeMounts);
                this.form.container[index] = {
                    ...this.form.container[index],
                    mounts,
                    mountsFile,
                    mountsLs,
                    hostPath,
                }
            })
        },

        getData(){
            this.form.runtype = this.type=='job'?'2':'1';
            // 加载周期任务后只展示需补齐的带宽方向，保留已有合法注解的原值。
            this.resetBandwidth(this.id && this.type === 'cronjob' ? [] : taskBandwidth(this.defaultData));
            if(!this.id){
                if(!this.defaultData){
                    this.containerEditor.data = JSON.parse(JSON.stringify(containerTemplate));
                }else{
                    let data = this.defaultData;
                    this.data = JSON.parse(JSON.stringify(this.defaultData));
                    this.form.title = data?.metadata?.annotations?.title || data?.metadata?.annotations?.['w7panel.com/title'] || '';
                    this.form.recordApp = JSON.parse(data?.metadata?.annotations?.recordApp || '[]');
                    this.form.template = data;
                    this.form.activeDeadlineSeconds = data.spec?.activeDeadlineSeconds ?? 300;
                    this.form.backoffLimit = data.spec?.backoffLimit;
                    this.containerEditor.data = JSON.parse(JSON.stringify(this.defaultData));
                }
                return;
            }
            const id = this.id;
            const canEdit = task=>{
                if (!this.visible || this.id !== id) return false;
                if ((this.uid && this.uid !== task.metadata?.uid) || isInstallationJob(task)) {
                    this.$message.error('任务已变化或仅支持查看日志，请刷新后重试');
                    this.closeDrawer();
                    return false;
                }
                return true;
            };
            if(this.type=='cronjob'){
                k8sproxy.get('/apis/batch/v1/namespaces/'+ this.namespaceActive +'/cronjobs/'+this.id).then(res=>{
                    let data = res?.data || {};
                    
                    if (!canEdit(data)) return;
                    this.data = JSON.parse(JSON.stringify(data));
                    const covered = this.group?.spec?.scheduling?.resourceLimits?.coveredResources || [];
                    this.resetBandwidth(taskBandwidth(data).filter(row => covered.includes(row.key) && !(Number(row.value) > 0)));
                    this.defaultSchedule = data?.spec?.schedule;
                    this.form.title = data?.metadata?.annotations?.title || data?.metadata?.annotations?.['w7panel.com/title'] || '';
                    this.form.recordApp = JSON.parse(data?.metadata?.annotations?.recordApp || '[]');
                    this.form.template = data?.spec?.jobTemplate;
                    this.form.schedule = data?.spec?.schedule;
                    this.form.activeDeadlineSeconds = data.spec?.jobTemplate?.spec?.activeDeadlineSeconds;
                    this.form.backoffLimit = data.spec?.jobTemplate?.spec?.backoffLimit;
                    this.containerEditor.data = this.data?.spec?.jobTemplate;
                    
                })
            }else if(this.type=='job'){
                k8sproxy.get('/apis/batch/v1/namespaces/'+this.namespaceActive+'/jobs/'+this.id).then(res=>{
                    let data = res?.data || {};
                    if (!canEdit(data)) return;
                    this.resetBandwidth(taskBandwidth(data));
                    this.data = JSON.parse(JSON.stringify(data));
                    this.form.title = data?.metadata?.annotations?.title || data?.metadata?.annotations?.['w7panel.com/title'] || '';
                    this.form.recordApp = JSON.parse(data?.metadata?.annotations?.recordApp || '[]');
                    this.form.template = data;
                    this.form.activeDeadlineSeconds = data.spec?.activeDeadlineSeconds;
                    this.form.backoffLimit = data.spec?.backoffLimit;
                    this.containerEditor.data = this.data;
                })
            }
        },
        
        comStartParams(app,env){
            let sp = this.apps?.find(i=>i.name==app)?.startParams;
            if(!sp?.length){return [];}
            
            let startParams = sp.map(item=>{
                let value = env.find(v=>v.name==item.name);
                item.value = value?.value || item?.values_text || '';
                return item;
            });
            return startParams;
        },
        inputStartParams(){
            let env = this.form.ctnData[this.form.ctActive]?.env || [];
            this.form.container[this.form.ctActive].startParams.map(sp=>{
                env.find(i=>i.name==sp.name).value = sp.value;
            })
        },
        
        formTodata(){
            let data = null;
            if(this.id){
                data = JSON.parse(JSON.stringify(this.data));
            }else if(this.defaultData){
                data = JSON.parse(JSON.stringify(this.defaultData));
            }else{
                if(this.form.runtype=='1'){
                    data = {
                        apiVersion: 'batch/v1',
                        kind: 'CronJob',
                        metadata: {
                            name: this.createName(12),
                            namespace: this.namespaceActive,
                            annotations: {
                                title: this.form.title,
                            },
                        },
                    };
                }else{
                    data = {
                        kind: 'Job',
                        apiVersion: 'batch/v1',
                        metadata: {
                            name: this.createName(12),
                            namespace:  this.namespaceActive,
                            annotations: {
                                title: this.form.title,
                            },
                        }
                    }
                }
            }

            data.metadata.annotations = data.metadata?.annotations || {};
            data.metadata.annotations.recordApp = JSON.stringify(this.form.recordApp);
            data.metadata.annotations.title = this.form.title;
            const group = (!this.id && this.group?.metadata?.name) || data.metadata.annotations['w7panel.com/group-name'];
            if(group) data.metadata.annotations['w7panel.com/group-name'] = group;


            let {
                initContainers,
                containers,
                hostPorts,
                imagePullSecrets,
                saveSelectContainerLabels,
            } = this.$refs.appformcontainer.formToData();
            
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
            const affinity = previousTemplate?.spec?.affinity || {};
            const selected = saveSelectContainerLabels?.[0];
            const selectors = [];
            if(selected && Object.keys(selected).length) selectors.push(selected);
            // 只在新增任务时应用分组的放置策略。编辑和再次执行沿用保存的模板。
            if(group && !this.id && (this.group?.spec?.scheduling?.placementStrategy || 'binpack') === 'binpack'){
                metadata.labels['w7panel.com/group-name'] = group;
                selectors.push({ 'w7panel.com/group-name': group });
            }
            if(selectors.length){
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
                template: {
                    metadata,
                    spec: {
                        ...previousTemplate?.spec,
                        initContainers: initContainers ?? previousTemplate?.spec?.initContainers,
                        containers,
                        volumes: this.containerEditor.volumes ?? previousTemplate?.spec?.volumes ?? [],
                        restartPolicy: previousTemplate?.spec?.restartPolicy || "Never",
                        imagePullSecrets: previousTemplate?.spec?.imagePullSecrets ?? imagePullSecrets ?? this.mirror,
                        affinity: Object.keys(affinity).length ? affinity : undefined,
                    },
                },
            }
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

            // data.kind = this.form.runtype=='1'? 'CronJob' : 'PodTemplate';
            data.kind = this.form.runtype=='1'? 'CronJob' : 'Job';
            if(this.form.runtype=='1'){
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
        
        submit(){
            return this.$refs.form.validate(async (err) => {
                if (err) { this.$refs.form.scrollToField(Object.keys(err)[0]); return;}
                if (!isBatchGroup(this.group) || !this.group.metadata.name || isSystemBatchGroup(this.group)) {
                    this.$message.error('请从可用的任务分组详情进入');
                    return;
                }
                if (this.saving || (this.id && !this.data) || !this.validateBandwidth()) return;
                const data = this.formTodata();
                if (!this.validateComputeLimits(data)) return;
                const form = this.form;
                this.saving = true;
                try {
                    const once = form.runtype === '2';
                    const path = '/apis/batch/v1/namespaces/'+this.namespaceActive+(once ? '/jobs' : '/cronjobs');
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
            });
        },
        getApps(){
            return k8sproxy.get('/apis/apps/v1/namespaces/'+ this.namespaceActive +'/deployments').then(res=>{
                let list = res?.data?.items || [];
                list = list.map(i=>{
                    let startParams = i?.metadata?.annotations?.[START_PARAMS_ANNOTATION];
                    try{
                        startParams = JSON.parse(startParams);
                        if (!Array.isArray(startParams)) startParams = [];
                    }catch(e){
                        startParams = [];
                    }
                    return {
                        title: i?.metadata?.annotations?.title || '',
                        name: i?.metadata?.name || '',
                        namespace: i?.metadata?.namespace || '',
                        created_at: window.formatDate(i?.metadata?.creationTimestamp),
                        replicas: i?.spec?.replicas || 0,
                        selector: i?.spec?.selector?.matchLabels || {},
                        template: i?.spec?.template?.metadata?.labels || {},
                        image: i?.spec?.template?.spec?.containers?.[0]?.image || '',
                        startParams: startParams,
                    }
                });
                this.apps = list;
            })
        },
        scriptRc(key){
            let index = this.form.container.findIndex(v=>v.key==key);
            let form = this.form.container[index];
            let ctnData = this.form.ctnData[index];
            ctnData.command = ["/bin/sh", "-c", "curl -i -k 'https://www.baidu.com'"];
            form.commandInput = ctnData.command[2];
            if(form.editor){
                let txt = form.editor.state.doc.toString();
                form.editor.dispatch({
                    changes: {from:0, to:txt.length, insert:form.commandInput}
                });
            }
        },
        scriptSyslog(key){
            let index = this.form.container.findIndex(v=>v.key==key);
            let form = this.form.container[index];
            let ctnData = this.form.ctnData[index];
            ctnData.image = 'ccr.ccs.tencentyun.com/afan-public/k8s:kubectl';
            ctnData.command = ["/bin/sh", "-c", "kubectl get pods --field-selector=status.phase==Failed -o json | jq '.items[].metadata.name' | tr -d '\"' | xargs -I {} kubectl delete pod {}"];
            ctnData.env = [];
            form.commandInput = ctnData.command[2];
            form.startParams = [];

            if(form.editor){
                let txt = form.editor.state.doc.toString();
                form.editor.dispatch({
                    changes: {from:0, to:txt.length, insert:form.commandInput}
                });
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
.delicon{cursor:pointer; width:24px;height:24px; box-sizing:border-box; border:1px solid; border-radius:50%; padding:2px;}
.task-bandwidth { display: grid; grid-template-columns: minmax(0, 1fr) 96px 92px; align-items: center; gap: 8px; width: 100%; }
.bandwidth-hint { grid-column: 1 / -1; font-size: 12px; }
</style>
