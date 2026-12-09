<template>
    <div class="padding-20">
        
        <a-form :model="info" label-suffix="" auto-label-width class="padding-20 ">
            <a-form-item label="名称" style="margin-bottom:0;">{{appGroup?.spec?.addon?.title || info.name}}</a-form-item>
            <a-form-item label="版本" style="margin-bottom:0;">{{appGroup?.spec?.addon?.version || info.version}}</a-form-item>
            <a-form-item label="描述" style="margin-bottom:0;">{{appGroup?.spec?.addon?.description || info.description}}</a-form-item>
            <template v-if="appGroup?.spec?.addon">
                <a-form-item label="制品名称">{{appGroup.spec.addon.title}}</a-form-item>
                <a-form-item label="制品标识">{{appGroup.spec.addon.name}}</a-form-item>
                <a-form-item label="来源版本">{{appGroup.spec.addon.version}}</a-form-item>
                <a-form-item label="制品库">{{appGroup.spec.addon.repoUrl}}</a-form-item>
            </template>
            <a-form-item v-if="appGroup?.spec?.info" label="展示信息">
                {{appGroup.spec.info.title || appGroup.spec.info.name}}
                <a-button v-if="canEditInfo" size="small" class="ml-10" @click="editInfo = {...appGroup.spec.info}; showInfoEditor = true">编辑</a-button>
            </a-form-item>
        </a-form>
        <a-modal v-model:visible="showInfoEditor" title="编辑应用信息" @ok="saveInfo">
            <a-form :model="editInfo">
                <a-form-item label="名称"><a-input v-model="editInfo.name" /></a-form-item>
                <a-form-item label="标题"><a-input v-model="editInfo.title" /></a-form-item>
                <a-form-item label="描述"><a-input v-model="editInfo.description" /></a-form-item>
                <a-form-item label="图标"><a-input v-model="editInfo.icon" /></a-form-item>
            </a-form>
        </a-modal>
        
        <a-tabs v-model="cardActive" class="helm-detail-tabs">
            <a-tab-pane :key="1" title="Resources">
                <a-table :data="resources" class="cptable" :pagination="false" @filter-change="resources=getResources(manifest);">
                    
                    <template #columns>
                         <!-- :filterable="filterable" -->
                        <a-table-column title="资源名称">
                            <template #title>
                                <div class="df ai-c">
                                    <span class="df-s0">资源名称</span>
                                    <a-input-search v-model="filterValue" class="ml-20" style="width:280px;" @search="tableFilter()" allow-clear @clear="tableFilter()" @press-enter="tableFilter()" placeholder="请输入搜索内容"/>
                                </div>
                            </template>
                            <template #cell="{ record }">
                                <span class="c-blue cursor" @click="tableFilter(record.kind)">{{record.kindTxt}}</span>
                                <span v-if="record.isApp" class="ml-5 c-blue cursor" @click="toApp(record)">{{record.name}}</span>
                                <span v-else class="ml-5">{{record.name}}</span>
                            </template>
                        </a-table-column>
                        <!-- <a-table-column title="资源名">
                            <template #cell="{ record }">{{record.name}}</template>
                        </a-table-column> -->
                        <a-table-column title="操作">
                            <template #cell="{ record }">
                                <a-tooltip v-if="debug" content="yaml">
                                    <span class="opt-icon" @click="openYaml(record)">
                                        <icon-code />
                                    </span>
                                </a-tooltip>
                                <a-tooltip v-if="record.matchLabels && record.namespace=='default'" content="域名管理">
                                    <span class="opt-icon" @click="toDomain(record)">
                                        <icon-link />
                                    </span>
                                </a-tooltip>
                                <a-tooltip v-if="record.matchLabels && record.namespace=='default'" content="文件管理">
                                    <span class="opt-icon" @click="toFile(record)">
                                        <icon-folder />
                                    </span>
                                </a-tooltip>
                            </template>
                        </a-table-column>
                    </template>
                    <!-- <template #name-filter="{ filterValue, setFilterValue, handleFilterConfirm}">
                        <div class="bg-white padding-10 df ai-c" style="box-shadow:0 0 10px rgba(0, 0, 0, 0.2);transform:translateX(-50%);margin-left:24px;">
                            <a-input ref="tablesearchinput" :model-value="filterValue[0]" @input="(value)=>setFilterValue([value])"  @press-enter="handleFilterConfirm" placeholder="请输入搜索条件" />
                            <a-button ref="tablesearchbutton" @click="handleFilterConfirm" type="primary" style="padding:0 10px;"><template #icon><icon-search /></template></a-button>
                        </div>
                    </template> -->
                </a-table>
            </a-tab-pane>
            <a-tab-pane :key="2" title="Manifests">
                <div id="helmManifests"></div>
            </a-tab-pane>
            <a-tab-pane :key="3" title="Values">
                <div class="df ai-c jc-e">
                    <a-button v-if="userDefined" @click="update" type="outline" size="small">更新</a-button>
                    <a-checkbox v-model="userDefined" class="ml-20">仅用户定义</a-checkbox>
                </div>
                <div class="mt-10">
                    <div v-show="userDefined" id="helmUserValues"></div>
                    <div v-show="!userDefined" id="helmValues"></div>
                </div>
            </a-tab-pane>
            <a-tab-pane :key="4" title="Notes">
                <div v-text="notes" class="helm-notes padding-10"></div>
            </a-tab-pane>
        </a-tabs>
        <!-- yaml -->
        <yaml-drawer v-if="debug" :show="yamlData.show" :title="yamlData.title" :data="yamlData.data" @submit="yamlData.submit" @cancel="yamlData.show=false;"></yaml-drawer>
    </div>
</template>

<script>
import { panelApi } from '@/utils/api';
import { k8sproxy } from '@/utils/api';
import axios from 'axios';
import {basicSetup, EditorView} from "codemirror";
import { yaml } from "@codemirror/lang-yaml";
import jsyaml from 'js-yaml';
import yamlDrawer from '@/components/yaml-drawer.vue';
import { useNamespaceStore, useLoadingStore } from '@/store'
import { IconSearch } from '@arco-design/web-vue/es/icon';
import {h} from 'vue'
import { getUserInfo, getPermission } from '@/utils/auth';
import { RESOURCE_GROUP_LABEL } from '@/utils/w7panel-resource';

export default {
    data(){
        return {
            namespaceActive: '',
            cardActive: 1,
            resources: [],
            liveServices: [],
            resourceRequest: 0,
            manifests: '',
            manifestsEditor: null,
            filterValue: '',

            api: [],
            apis: [],

            values: '',
            valuesConfig: '',
            valuesEditor: null,
            valuesConfigEditor: null,
            userDefined: false,

            notes: '',
            yamlData: {
                show: false,
                data: {},
                title: "",
                submit: ()=>{},
            },
            info: {
                name: '',
                version: '',
                description: '',
            },
            appGroup: null,
            editInfo: {},
            showInfoEditor: false,
            canEditInfo: false,
            filterable: {
                filter: (value, record) => {
                    if(Array.isArray(value)){
                        value = value[0];
                    }
                    let checkName = record.name?.toLowerCase().includes(value?.toLowerCase());
                    let checkKind = record.kind?.toLowerCase().includes(value?.toLowerCase());
                    return checkName || checkKind;
                },
                filters: [],
                slotName: 'name-filter',
                icon: () => h(IconSearch),
            },
            debug: false,
        }
    },
    watch:{
        '$route.params.group'(){
            this.getData();
        },
        // userDefined(v){
        //     if(!this.valuesEditor){return}
        //     let txt = this.valuesEditor.state.doc.toString();
        //     this.valuesEditor.dispatch({
        //         changes: {from:0, to:txt.length, insert:v? this.valuesConfig : this.values }
        //     });
        // },
    },
    created(){
        this.debug = getUserInfo()?.['w7.cc/debug']=='true';
        this.canEditInfo = getPermission()?.includes('app/apps/edit') || false;
        this.namespaceActive = useNamespaceStore().namespace;
        this.getSearchData();
        this.getData();
    },
    components: {yamlDrawer},
    methods: {
        async saveInfo(){
            const group = JSON.parse(JSON.stringify(this.appGroup));
            group.spec.info = {...this.editInfo};
            const path = '/apis/w7panel.com/v1alpha1/namespaces/'+this.namespaceActive+'/appgroups/'+group.metadata.name;
            const res = await k8sproxy.put(path, group);
            this.appGroup = res.data;
            this.showInfoEditor = false;
        },
        update(){
            let value = this.valuesConfigEditor.state.doc.toString();
            panelApi.put(`/helm/releases/${this.$route.params.group}/reuse`,{
                "namespace": this.namespaceActive,
                "vals": jsyaml.load(value),
            },{loading:true}).then(res=>{
                this.$message.success('操作成功');
                this.getData();
            });
        },
        tableFilter(value){
            if(value){this.filterValue = value;}
            this.resources = this.getResources(this.manifest).filter(record=>{
                let checkName = record.name?.toLowerCase().includes(this.filterValue?.toLowerCase());
                let checkKind = record.kind?.toLowerCase().includes(this.filterValue?.toLowerCase());
                return checkName || checkKind;
            })
        },
        async getSearchData(){
            const normalizeApiResources = (items = [], defaultGroupName = '') => {
                let o = {};
                items.forEach(i => {
                    const groupName = i?.metadata?.name || defaultGroupName;
                    const versionList = Array.isArray(i?.versions) ? i.versions : [];
                    if(!groupName || !versionList.length){return}

                    let versions = {};
                    versionList.forEach(v => {
                        const resourceList = Array.isArray(v?.resources) ? v.resources : [];
                        let kinds = {};
                        resourceList.forEach(k => {
                            const kind = k?.responseKind?.kind;
                            if(!kind || !k?.resource){return}
                            kinds[kind] = {
                                resource: k.resource,
                                scope: k.scope,
                            }
                        })
                        versions[v.version] = kinds;
                    })
                    o[groupName] = versions;
                })
                return o;
            };
            const normalizeApiResourceList = (data, groupName, version) => {
                let kinds = {};
                const resourceList = Array.isArray(data?.resources) ? data.resources : [];
                resourceList.forEach(resource => {
                    if(!resource?.kind || !resource?.name){return}
                    kinds[resource.kind] = {
                        resource: resource.name,
                        scope: resource.namespaced ? 'Namespaced' : 'Cluster',
                    }
                })
                return {
                    [groupName]: {
                        [version]: kinds,
                    }
                };
            };
            const mergeApiResources = (target = {}, source = {}) => {
                Object.keys(source).forEach(group => {
                    target[group] = target[group] || {};
                    Object.keys(source[group]).forEach(version => {
                        target[group][version] = Object.assign(target[group][version] || {}, source[group][version]);
                    })
                })
                return target;
            };

            await k8sproxy.get('/apis',{
                headers:{"Accept": "application/json;g=apidiscovery.k8s.io;v=v2;as=APIGroupDiscoveryList,application/json;g=apidiscovery.k8s.io;v=v2beta1;as=APIGroupDiscoveryList,application/json"},
                loading: true,
            }).then(res=>{
                this.apis = normalizeApiResources(res?.data?.items);
            })
            await k8sproxy.get('/api',{
                headers:{"Accept": "application/json;g=apidiscovery.k8s.io;v=v2;as=APIGroupDiscoveryList,application/json;g=apidiscovery.k8s.io;v=v2beta1;as=APIGroupDiscoveryList,application/json"},
            }).then(res=>{
                let items = res?.data?.items || [];
                let o = normalizeApiResources(items, 'core');
                this.apis = mergeApiResources(this.apis, o);
                if(!o.core && Array.isArray(res?.data?.versions)){
                    o.core = {};
                    return Promise.all(res.data.versions.map(version => {
                        return k8sproxy.get(`/api/${version}`).then(resourceRes => {
                            mergeApiResources(o, normalizeApiResourceList(resourceRes?.data, 'core', version));
                        })
                    })).then(()=>{
                        this.apis = mergeApiResources(this.apis, o);
                    })
                }
            })
        },
        toApp(row){
            this.$router.push({
                name: 'app-detail-detail',
                query: {namespace:this.namespaceActive},
                params:{...this.$route.params, id:row.name, kind:row.kind.toLowerCase()+'s'}
            });
        },
        toFile(row){
            this.$router.push({
                name: 'app-detail-files',
                query: {namespace:this.namespaceActive},
                params:{...this.$route.params, id:row.name, kind:row.kind.toLowerCase()+'s'}
            });
        },
        toDomain(row){
            this.$router.push({
                name: 'app-detail-domain',
                query: {namespace:this.namespaceActive},
                params:{...this.$route.params, id:row.name, kind:row.kind.toLowerCase()+'s'}
            });
        },
        getData(){
            k8sproxy.get('/apis/w7panel.com/v1alpha1/namespaces/'+this.namespaceActive+'/appgroups/'+this.$route.params.group).then(res=>{
                this.appGroup = res.data;
                this.info = {
                    ...this.info,
                    version: res.data.spec.version,
                }
            })
            const group = this.$route.params.group;
            const namespace = this.namespaceActive;
            const request = ++this.resourceRequest;
            this.liveServices = [];
            Promise.all([
                panelApi.get('/helm/releases/'+group,{loading:true}),
                k8sproxy.get('/api/v1/namespaces/'+encodeURIComponent(namespace)+'/services', {
                    params: { labelSelector: RESOURCE_GROUP_LABEL+'='+group },
                    noAlert: true,
                }).then(res => res?.data?.items || []).catch(() => {
                    if(request === this.resourceRequest){
                        this.$message.warning('关联 Service 查询失败，资源列表暂仅显示 Helm 记录');
                    }
                    return [];
                }),
            ]).then(([res, services])=>{
                if(request !== this.resourceRequest){return;}
                this.liveServices = services;
                let data = res?.data;
                this.info = {
                    ...this.info,
                    name: data?.chart?.metadata?.name,
                    description: data?.chart?.metadata?.description,
                }
                this.manifest = data.manifest;

                let values = this.deepMerge(data?.chart?.values, data?.config); // Object.assign(data?.chart?.values, data?.config);

                this.values = jsyaml.dump(values);
                this.valuesConfig = jsyaml.dump(data.config || {});

                this.notes = data?.info?.notes || '';
                this.editorInit({
                    editor: 'manifestsEditor',
                    domId: 'helmManifests',
                    yaml: this.manifest,
                    canEdit: false,
                });
                this.editorInit({
                    editor: 'valuesEditor',
                    domId: 'helmValues',
                    yaml: this.values,
                    canEdit: false,
                });
                this.editorInit({
                    editor: 'valuesConfigEditor',
                    domId: 'helmUserValues',
                    yaml: this.valuesConfig,
                    canEdit: true,
                });
                this.tableFilter();
            })
        },
        getResources(m){
            let arr = m?.split('\n---\n') || [];
            let types = {
                'DaemonSet': '守护进程应用',
                'StatefulSet': '有状态应用',
                'Deployment': '无状态应用',
            }
            let datas = arr.map(i=>jsyaml.load(i)).filter(i=>i);
            const keyOf = resource => [resource.apiVersion, resource.kind,
                resource.metadata?.namespace || this.namespaceActive, resource.metadata?.name].join('/');
            const seen = new Set(datas.map(keyOf));
            for(const service of this.liveServices){
                const resource = { ...service, apiVersion: 'v1', kind: 'Service' };
                const key = keyOf(resource);
                if(!seen.has(key)){
                    datas.push(resource);
                    seen.add(key);
                }
            }
            
            let list = datas.filter(i=>i).map(i=>{
                let kindTxt = '['+ ( types[i.kind] || i.kind) +']';
                return {
                    api: i.apiVersion,
                    kind: i.kind,
                    isApp: types[i.kind],
                    kindTxt: kindTxt,
                    name: i.metadata?.name,
                    namespace: i.metadata?.namespace,
                    matchLabels: i.spec?.selector?.matchLabels,
                }
            });
            list.sort((a,b)=>{
                return (types[a.kind]&&!types[b.kind])? -1 : 1;
            })
            return list;
        },
        openYaml(row){
            let api = row.api.split('/');
            if(api.length==1){
                api = ['core',row.api];
            }
            let apiInfo = this.apis?.[api[0]]?.[api[1]]?.[row.kind];
            if(!apiInfo?.resource){
                this.$message.warning('未找到资源API信息');
                return;
            }
            let kind = apiInfo.resource;
            let namespace = apiInfo.scope == 'Namespaced'? 'namespaces/'+(row?.namespace || this.namespaceActive)+'/' : '';

            let url = `${row.api=='v1'?'/k8s-proxy/api/':'/k8s-proxy/apis/'}${row.api}/${namespace}${kind}/${row.name}`;
            axios.get(url,{loading:true}).then(res=>{
                this.yamlData = {
                    show: true,
                    data: res.data,
                    title: row.name,
                    submit: (data)=>{
                        return axios.put(url, data).then(res=>{
                            this.$message.success("修改成功");
                            this.yamlData = {...this.yamlData, show:false,};
                        })
                    }
                }
            })
        },
        editorInit(o){
            // editor domId yaml
            let myTheme = EditorView.theme({"&": { height: 'auto'}}, {dark: false});
            if(!this[o.editor]){
                this[o.editor] = new EditorView({
                    doc: "",
                    extensions: [
                        basicSetup,
                        myTheme,
                        yaml(),
                        EditorView.editable.of(o.canEdit),
                    ],
                    parent: document.getElementById(o.domId),
                });
            }
            let txt = this[o.editor].state.doc.toString();
            this[o.editor].dispatch({
                changes: {from:0, to:txt.length, insert:o.yaml || ''}
            });
        },
        deepMerge(target, source) {
            const isObject = (obj) => obj && typeof obj === 'object';

            if (!isObject(target) || !isObject(source)) {
                return source;
            }

            Object.keys(source).forEach(key => {
                const targetValue = target[key];
                const sourceValue = source[key];

                if (Array.isArray(targetValue) && Array.isArray(sourceValue)) {
                    target[key] = targetValue.concat(sourceValue);
                } else if (isObject(targetValue) && isObject(sourceValue)) {
                    target[key] = this.deepMerge(Object.assign({}, targetValue), sourceValue);
                } else {
                    target[key] = sourceValue;
                }
            });

            return target;
        },
    },
}
</script>

<style scoped>
.helm-notes{white-space:pre-wrap; line-height:1.6; border:1px solid var(--color-neutral-3);}
</style>
<style>
.helm-detail-tabs .arco-tabs-content{padding-top:0;}
.helm-detail-tabs .arco-tabs-content-item{padding:10px;}
</style>
