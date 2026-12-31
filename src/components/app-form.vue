<template>
    <workload-form v-if="data.spec" ref="editor" api-group="apps" :model="form" :settings="settings" :data="data"
        :id="id" :fixed-name="!!id || !!defaultData" :is-template="!!templateMode"
        :common-global="commonGlobal" :common-container="commonContainer"
        :namespace="namespaceActive" :mirror="mirror" @refresh-mirrors="getMirror"
        @title-input="titleInput" @name-input="form.manualName = true; emitInfo()" />
</template>

<script>
import { k8sproxy, panelApi } from '@/utils/api';
import { clusterGroupName } from '@/utils/appgroup';
import { useNamespaceStore } from '@/store';
import WorkloadForm from './workload-form.vue';
import { podSettings, applyPodSettings, workloadMirrors, workloadReferenceError } from '@/utils/workload-form.mjs';
import { podMinimumError, podResourceMinima } from '@/utils/workload-resources.mjs';
import { applyTemplateAppEdit } from '@/utils/template-app-edit.mjs';
import { updateAppWorkload } from '@/utils/app-workload-save.mjs';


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
                containers: [{
                    name: 'my-container',
                    image: 'nginx:latest',
                    ports: [{
                        containerPort: 80
                    }]
                }],
                imagePullSecrets: [{
                    "name": ""
                }]
            }
        }
    }
}

export default {
    props: ['id', 'kind', 'defaultData', 'parent', 'afterName','groupname','resourceNamespace','templateMode','commonGlobal','commonContainer'],
    data(){
        return {
            namespaceActive: '',

            data: {},
            settings: podSettings(null, 'apps'),
            form: {
                name: '',
                nameBefore: '',
                nameAfter: '',
                title: '',
                kind: 'deployments',
            },
            mirror: [],
            templateBaseline: null,
            editBaseline: null,
        }
    },
    async created(){
        this.namespaceActive = this.resourceNamespace || useNamespaceStore().namespace;

        if (!this.templateMode) await this.getMirror();
        this.init();
    },
    components: { WorkloadForm },
    watch:{
        defaultData: "init",
        id: "init",
        'form.nameAfter': 'syncName',
        'form.nameBefore': 'syncName',
    },
    methods: {
        async getMirror(){
            this.mirror = await workloadMirrors(k8sproxy, this.namespaceActive);
        },
        syncName(){
            this.form.name = (this.form.nameBefore + this.form.nameAfter).toLowerCase();
        },
        async titleInput(){
            if (this.id || this.defaultData) return;
            const form = this.form;
            const title = form.title;
            if (form.manualName) return this.emitInfo();
            let name = title.replace(/-/g, '').replace(/_/g, '-');
            const chinese = /[\u4e00-\u9fa5]/g;
            const words = name.match(chinese)?.join('');
            if (words) {
                const result = await panelApi.post('/pinyin', { words }, { noAlert: true }).catch(() => null);
                if (this.form !== form || form.title !== title || form.manualName) return;
                let index = 0;
                name = name.replace(chinese, () => result?.data?.[index++]?.[0]?.[0] || '');
            }
            form.nameBefore = name;
            this.emitInfo();
        },
        emitInfo(obj){
            this.$nextTick(()=>{
                this.$emit('getInfo', {
                    name: this.form.name,
                    title: this.form.title,
                    isSubmit: obj?.isSubmit || false,
                    submitStatus: obj?.submitStatus || false,
                });
            });
        },
        init(){
            this.dataLoadVersion = (this.dataLoadVersion || 0) + 1;
            this.editBaseline = null;
            this.templateBaseline = null;
            if(this.id){
                this.getData();
            }else if(this.defaultData){
                this.data = JSON.parse(JSON.stringify(this.defaultData));
                this.dataToForm();
                if (this.templateMode) this.$nextTick(() => { this.templateBaseline = JSON.parse(JSON.stringify(this.buildFormData())); });
                else this.captureEditBaseline();
            }else{
                const nameAfter = this.afterName ?? this.createName(8);
                this.form = {
                    ...this.form,
                    namePlaceholder: this.parent===false? '应用名称' : '子应用名称',
                    name: '',
                    title: '',
                    nameBefore: '',
                    manualName: false,
                };
                this.form.nameAfter = nameAfter ? '-' + nameAfter : '';
                this.data = JSON.parse(JSON.stringify(dataTemplate));
                this.settings = podSettings(this.data.spec.template, 'apps');
                if (nameAfter) {
                    this.data.metadata.labels['w7panel.com/suffix'] = nameAfter;
                    this.data.spec.suffix = nameAfter;
                }
            }
        },
        captureEditBaseline(){
            const version = this.dataLoadVersion;
            this.editBaseline = null;
            return this.$nextTick(()=>{
                if(version!==this.dataLoadVersion) return;
                this.editBaseline = JSON.parse(JSON.stringify(this.buildFormData()));
            });
        },
        getData(){
            const version = this.dataLoadVersion = (this.dataLoadVersion || 0) + 1;
            const id = this.id, kind = this.kind, namespace = this.namespaceActive;
            return k8sproxy.get("/apis/apps/v1/namespaces/"+ this.namespaceActive +"/"+ this.kind +"/"+this.id,{loading:true}).then(res=>{
                if(version!==this.dataLoadVersion || id!==this.id || kind!==this.kind || namespace!==this.namespaceActive) return;
                this.data = res.data;
                this.dataToForm();
                this.captureEditBaseline();
            })
        },
        dataToForm(){
            this.settings = podSettings(this.data.spec.template, 'apps');
            this.form = {
                ...this.form,
                kind: this.data?.kind?.toLowerCase() + 's',
                name: this.data?.metadata?.name,
                nameBefore: this.data?.metadata?.name,
                nameAfter: '',
                title: this.data?.metadata?.annotations?.['w7panel.com/title'] || this.data?.metadata?.annotations?.title || "",
            }
            if(this.id && !this.form.title){
                this.form.title = this.form.name;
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

        formTodata(){
            let data = JSON.parse(JSON.stringify(this.data));
            data.metadata.annotations = data.metadata?.annotations || {}
            data.metadata.annotations.title = this.form.title;
            data.metadata.annotations['w7panel.com/title'] = this.form.title;
            if(this.form.kind=='statefulsets'){
                data.spec.serviceName ||= this.form.name + '-headless';
            }
            data.kind = {
                'deployments': 'Deployment',
                'statefulsets': 'StatefulSet',
                'daemonsets': 'DaemonSet',
            }[this.form.kind];

            applyPodSettings(data.spec.template, this.settings);

            if(!this.id && !this.templateMode){
                if (data.kind === 'DaemonSet') delete data.spec.replicas;
                data.metadata.name = this.form.name;
                data.metadata.labels = data.metadata.labels || {};
                data.metadata.labels['w7panel.com/group-name'] = this.groupname || clusterGroupName(this.namespaceActive, this.afterName || this.form.name);
                
                data.metadata.labels.app = this.form.name;
                data.spec.selector.matchLabels.app = this.form.name;
                data.spec.template.metadata.labels.app = this.form.name;
            }

            delete data.metadata?.resourceVersion;
            delete data.metadata?.uid;
            
            return data;
        },
        async validate(){
            if (!await this.$refs.editor?.validate()) throw new Error('请检查应用配置');
        },
        buildFormData(){
            const data = this.formTodata();
            const { initContainers, containers, hostPorts, pluginData, imagePullSecrets, volumes, volumeClaimTemplates }
                = this.$refs.editor.formToData();
            const pod = data.spec.template.spec;
            if (pluginData.gpu && !pod.runtimeClassName) pod.runtimeClassName = 'nvidia';
            if (!pluginData.gpu && pod.runtimeClassName === 'nvidia') delete pod.runtimeClassName;
            pod.volumes = volumes;
            if (data.kind === 'StatefulSet') data.spec.volumeClaimTemplates = volumeClaimTemplates;
            pod.initContainers = initContainers;
            pod.containers = containers;
            pod.imagePullSecrets = imagePullSecrets;
            data.metadata.annotations['w7.cc.app/ports'] = JSON.stringify(hostPorts);
            return data;
        },
        validateWorkloadReferences(data, showError = true){
            const pod = data.spec.template.spec;
            const validationError = workloadReferenceError(data.spec, this.data?.spec)
                || podMinimumError(pod.resources, podResourceMinima(pod));
            if(validationError){
                if (showError) this.$message.error(validationError);
                throw new Error(validationError);
            }
            return data;
        },
        exportFormData(){
            return this.validate().then(()=>{
                if (this.templateMode && !this.templateBaseline) throw new Error('模板编辑器尚未初始化，请稍后重试');
                const data = this.buildFormData();
                return this.validateWorkloadReferences(this.templateMode
                    ? applyTemplateAppEdit(this.data, this.templateBaseline, data)
                    : this.editBaseline ? applyTemplateAppEdit(this.data, this.editBaseline, data) : data);
            })
        },
        submit(hideMessage){
            return this.validate().then(()=>{
                
                if((this.id || this.defaultData) && !this.editBaseline){
                    throw new Error('应用编辑器尚未初始化，请稍后重试');
                }
                const edited = this.buildFormData();

                if(this.id){
                    const path = "/apis/apps/v1/namespaces/"+ this.namespaceActive +"/"+ this.kind +"/"+ this.id;
                    const save = updateAppWorkload(k8sproxy, path, this.editBaseline, edited,
                        data=>this.validateWorkloadReferences(data, false), { uid: this.data.metadata.uid, panel: panelApi });
                    return save.catch(error=>{
                        if (error?.message && !error.response) this.$message.error(error.message);
                        throw error;
                    }).then(async res=>{
                        if(!res.data){return;}
                        try {
                            await panelApi.post(`/namespaces/${encodeURIComponent(this.namespaceActive)}/workloads/${this.kind}/${encodeURIComponent(this.id)}/panel-service`);
                        } catch(error) {
                            this.$message.error('应用已保存，但 Service 更新失败，请在当前页面重试保存');
                            throw error;
                        }
                        if(!hideMessage){this.$message.success("修改成功");}
                        this.emitInfo({
                            isSubmit: true,
                            submitStatus: true,
                        });
                        return res.data;
                    })
                }else{
                    const data = this.editBaseline
                        ? applyTemplateAppEdit(this.data, this.editBaseline, edited)
                        : edited;
                    this.validateWorkloadReferences(data);
                    data.spec.template.spec.enableServiceLinks = false;
                    // 创建子应用
                    if(this.parent){ data.metadata.labels.parent = this.parent; }
                    return k8sproxy.post("/apis/apps/v1/namespaces/"+ this.namespaceActive +"/"+ this.form.kind, data,{loading:false}).then(async res=>{
                        if(!res.data){return;}
                        let serviceCreated = true;
                        if(data.spec.template.spec.containers.some(container=>container.ports?.length)){
                            try {
                                await panelApi.post(`/namespaces/${encodeURIComponent(this.namespaceActive)}/workloads/${this.form.kind}/${encodeURIComponent(res.data.metadata.name)}/panel-service`);
                            } catch {
                                serviceCreated = false;
                                this.$message.warning('应用已创建，但 Service 创建失败；请在应用修改页重新保存');
                            }
                        }
                        if(!hideMessage && serviceCreated){this.$message.success("创建成功");}
                        this.emitInfo({
                            isSubmit: true,
                            submitStatus: true,
                        });
                        return res.data;
                    }).catch(()=>{
                        this.emitInfo({
                            isSubmit: true,
                            submitStatus: false,
                        });
                    })
                }
            })
        },
    },
}
</script>

<style>
.app-formclass .arco-form-item-label-col.arco-form-item-label-col-flex{min-width:100px;}
</style>
