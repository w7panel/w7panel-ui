<template>
    <div class="padding-20" style="height:calc(100vh - 60px); overflow:auto;">
        
        <route-breadcrumb />

        <div class="bg-white padding-20">
            <div class="df ai-c " style="flex-wrap:wrap;row-gap:12px;">
                <div class="df ai-c">
                    <span class="df-s0">选择节点：</span>
                    <a-select v-model="node" @change="getPid" placeholder="请选择节点" style="width:300px;">
                        <a-option v-for="item in nodeList" :key="item.name" :value="item.name" :disabled="!item.ready">{{item.name}}</a-option>
                    </a-select>
                </div>

                <a-button type="primary" class="ml-20" :disabled="!node" @click="openImport">导入镜像</a-button>

                <a-button type="primary" class="ml-20" @click="openBuildTasks">镜像构建</a-button>

                <a-button type="primary" class="ml-20" @click="openBuildContainer">打包容器镜像</a-button>

                <a-button v-if="permission.includes('cluster/nodes/registries')&&usermode!='cluster'" type="outline" class="image-source-action" @click="openImgorigin">修改镜像源</a-button>
            </div>
            
            <a-table :data="list" :pagination="false" class="mt-20 nodeimagelisttable" :bordered="false">
                <template #columns>
                         
                    <a-table-column title="名称">
                        <template #cell="{ record }">
                            <div>
                                <div class="df ai-c">
                                    <span>{{record.Name}}</span>
                                    <a-tooltip :content="'设置为PINNED后，镜像文件不会受到GC影响被自动删除'">
                                        <icon-lock class="fs-16 ml-6 df-s0 cursor" @click="setDefault(record)" :class="{'default-text':!record.isDefault,'c-orange':record.isDefault,'c-99':!record.isDefault}" />
                                    </a-tooltip>
                                    <a-tooltip content="修改名称">
                                        <icon-edit class="c-blue fs-16 ml-6 cursor df-s0 default-text" @click="openChangeName(record)"></icon-edit>
                                    </a-tooltip>
                                </div>
                                <div class="fs-12 c-99 mt-4">{{record.Target.digest}}</div>
                            </div>
                        </template>
                    </a-table-column>
                    <a-table-column title="标签" :width="320">
                        <template #cell="{ record }">
                            <div>
                                <div v-for="(value,key) in record.Labels" :key="key">{{ key + ':' + value }}</div>
                            </div>
                        </template>
                    </a-table-column>
                    <a-table-column title="创建时间" :width="180">
                        <template #cell="{ record }">{{record.created}}</template>
                    </a-table-column>
                    <a-table-column title="操作" :width="100">
                        <template #cell="{ record }">
                            <a-popconfirm content="确定要删除吗" @ok="deleteImage(record)" position="lt" class="popconfirm-delete" type="warning" :ok-button-props="{status:'danger'}">
                                <span class="df-s0 ml-10 c-blue cursor" @click.stop>删除</span>
                            </a-popconfirm>
                        </template>
                    </a-table-column>
                </template>
            </a-table>

        </div>

        <yaml-drawer :show="yamlData.show" :title="yamlData.title" :returnYaml="yamlData.returnYaml" :data="yamlData.data" @submit="yamlData.submit" @cancel="yamlData.show=false" />

        <a-drawer :width="1100" :visible="buildImageTasks.show" title="镜像构建" @cancel="buildImageTasks.show=false" :footer="false">
            <div v-if="permission.includes('app/cronjob/edit')" class="df ai-c mb-20" style="gap:16px;">
                <span>开启构建任务</span><a-switch v-model="buildGroup.enabled" />
                <span>并发数量</span><a-input-number v-model="buildGroup.concurrency" :precision="0" :min="1" :max="100" :disabled="!buildGroup.enabled" style="width:120px" />
                <a-button type="primary" :loading="savingBuildGroup" @click="saveBuildGroup">保存系统配置</a-button>
            </div>
            <build-image v-if="buildImageTasks.show && buildGroup.data" :hideList="false" :showCreateBtn="true" />
            <a-empty v-else description="开启构建任务后可创建镜像构建任务" />
        </a-drawer>

        <a-modal :visible="importDialog.show" title="导入镜像" @ok="toImport" @cancel="importDialog.show=false" width="600px" >
            <a-form ref="importForm" :rules="rules" :model="importDialog" auto-label-width >
                <a-form-item label="镜像地址" field="imageName">
                    <a-input v-model="importDialog.namespace" placeholder="namespace">
                        <template #prepend>{{preAddress}}</template>
                        <template #suffix>/</template>
                    </a-input>
                    <a-input v-model="importDialog.imageName" style="width:180px;flex-shrink:0;" placeholder="镜像名称 : 版本" />
                </a-form-item>
                <a-form-item label="选择文件" field="filename">
                    <div class="upload">
                        <span v-if="importDialog.filename" class="c-blue">{{importDialog.filename}}</span>
                        <a-button v-else type="primary">导入镜像</a-button>
                        <input ref="importDialogFileInput" type="file" accept=".tar" @change="selectFile" />
                    </div>
                </a-form-item>
                <a-form-item label="PINNED">
                    <a-tooltip :content="'设置为PINNED后，镜像文件不会受到GC影响被自动删除'">
                        <a-checkbox v-model="importDialog.pinned">设置为PINNED</a-checkbox>
                    </a-tooltip>
                </a-form-item>
            </a-form>
        </a-modal>

        <a-modal :visible="changeName.show" title="修改名称" @ok="toChangeName" @cancel="changeName.show=false" >
            <a-form ref="changeNameForm" :rules="rules" :model="changeName" auto-label-width >
                <a-form-item label="名称" field="newName">
                    <a-input v-model="changeName.newName" placeholder="请输入名称" />
                </a-form-item>
            </a-form>
        </a-modal>

        <a-drawer :width="800" :visible="buildContainer.show" title="打包容器镜像" @ok="toBuildContainer" @cancel="buildContainer.show=false" >
            <a-form ref="bcForm" :rules="bcRules" :model="buildContainer" auto-label-width style="padding:10px;">
                <a-form-item label="容器" field="containerName" :validate-trigger="[]">
                    <select-container v-if="buildContainer.show" @change="handleSelectContainer"></select-container>
                </a-form-item>
                <a-form-item label="自定义命令" field="cmd">
                    <a-textarea v-model="buildContainer.cmd" placeholder="请输入" style="width:620px;height:80px;" :spellcheck="false"/>
                </a-form-item>
                <a-form-item v-if="buildContainer.imageName" label="镜像地址">
                    <div class="df" style="width:620px;">
                        <a-input v-model="buildContainer.namespace" placeholder="namespace">
                            <template #prepend>{{preAddress}}</template>
                            <template #suffix>/</template>
                        </a-input>
                        <a-input v-model="buildContainer.imageName" style="width:300px;flex-shrink:0;" placeholder="镜像名称 : 版本" />
                    </div>
                </a-form-item>
                <a-form-item label="PINNED">
                    <a-tooltip :content="'设置为PINNED后，镜像文件不会受到GC影响被自动删除'">
                        <a-switch v-model="buildContainer.pinned" />
                    </a-tooltip>
                </a-form-item>
                <a-form-item label="更新容器镜像">
                    <a-switch v-model="buildContainer.updateImage"></a-switch>
                </a-form-item>

            </a-form>
        </a-drawer>
        
        <build-image-status
            :show="buildImageStatus.show"
            :data="buildImageStatus.data"
            :serverInfo="bisServerInfo"
            @close="buildImageStatus.show=false;buildContainer.show=false;getList()"
        ></build-image-status>

    </div>
</template>

<script>
import { useLoadingStore, useNamespaceStore } from '@/store';
import { getAppGroupApi, getImageBuildGroup, groupPath, IMAGE_BUILD_GROUP, isBatchGroup, newBatchGroup } from '@/utils/appgroup';
import { k8sproxy, panelApi } from '@/utils/api';
import axios from 'axios';
import dayjs from 'dayjs';
import yamlDrawer from '@/components/yaml-drawer.vue';
import { getPermission, getUserInfo } from '@/utils/auth';
import buildImage from '@/views/cluster/nodes/build-image.vue';
import selectContainer from '@/components/select-container.vue';
import buildImageStatus from '@/views/cluster/nodes/build-image-status.vue';

export default {
    data(){
        return {
            namespaceActive: 'default',
            permission: [],
            usermode: '',
            yamlData: { show: false },
            nodeList: [],
            node: '',
            list: [],
            
            // 上传
            outEditorInfo: {
                agentUrl: '',
            },
            bisServerInfo:{
                agentUrl: '',
            },
            upload: {},
            partPath: '/tmp/',
            form: {},
            importDialog: {
                show: false,
                namespace: '',
                imageName: '',
                filename: '',
                pinned: false,
            },
            rules: {
                imageName: [{required:true, message:'请输入镜像地址'}],
                filename: [{required:true, message:'请选择文件'}],
                newName: [{required:true, message:'请输入名称'}],
            },

            changeName: {
                show: false,
                row: null,
                newName: '',
            },

            buildContainer: {
                show: false,
                appName: '',
                containerName: '',
                cmd: '',
                pinned: false,
                updateImage: false,
                namespace: '',
                imageName: '',
                podName: '',
                containerID: '',
            },
            bcRules: {
                containerName: [{required:true, message:'请选择容器'}],
                // cmd: [{required:true, message:'请输入命令'}],
            },

            buildImageStatus: {
                show: false,
            },
            buildImageTasks: {
                show: false,
            },
            savingBuildGroup: false,
            buildGroup: { enabled: false, concurrency: 1, data: null },
            preAddress: 'registry.local.w7.cc/',
        }
    },
    created(){
        this.permission = getPermission() || [];
        this.usermode = getUserInfo()?.['w7.cc/user-mode'];
        this.namespaceActive = useNamespaceStore().namespace;
        this.getNodes();
    },
    components: {
        yamlDrawer,
        buildImage,
        selectContainer,
        buildImageStatus,
    },
    computed: {
        nodeIp(){
            return this.nodeList?.find?.(i=>i.name==this.node)?.internalIP || '';
        }
    },
    mounted(){
    },
    methods: {
        async openBuildTasks(){
            try {
                const data = await getImageBuildGroup(k8sproxy, this.namespaceActive);
                this.buildGroup = { enabled: Boolean(data), concurrency: Number(data?.spec?.scheduling?.resourceLimits?.resources?.pods || 1), data };
                this.buildImageTasks.show = true;
            } catch (error) {
                this.$message.error(error.message || '读取镜像构建配置失败');
            }
        },
        async saveBuildGroup(){
            if (this.savingBuildGroup) return;
            const { enabled, data, concurrency } = this.buildGroup;
            const namespace = this.namespaceActive;
            const url = getAppGroupApi();
            const path = groupPath(namespace, IMAGE_BUILD_GROUP.name);
            this.savingBuildGroup = true;
            try {
                if (!enabled && data) {
                    const current = await getImageBuildGroup(k8sproxy, namespace);
                    if (!current?.metadata?.uid || !current.metadata.resourceVersion || current.metadata.uid !== data.metadata.uid ||
                        current.metadata.name !== data.metadata.name) {
                        this.buildGroup.enabled = true;
                        this.$message.warning('分组已变化，请重新打开镜像构建');
                        return;
                    }
                    // The delete webhook checks live associations, before closing the queue.
                    // Scheduling status can still contain resources that were just deleted.
                    const { uid, resourceVersion } = current.metadata;
                    await k8sproxy.delete(path, { noAlert: true, data: { apiVersion: 'v1', kind: 'DeleteOptions', preconditions: { uid, resourceVersion } } });
                    this.buildGroup.data = null;
                } else if (enabled) {
                    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 100) {
                        this.$message.warning('并发数量应为 1 到 100 的整数');
                        return;
                    }
                    const group = data ? JSON.parse(JSON.stringify(data)) : newBatchGroup(namespace, IMAGE_BUILD_GROUP.name);
                    if (data && isBatchGroup(group)) Object.assign(group.metadata.labels, IMAGE_BUILD_GROUP.labels);
                    group.spec.scheduling = { ...group.spec.scheduling, queueingStrategy: 'StrictFIFO' };
                    const limits = group.spec.scheduling.resourceLimits ||= {};
                    limits.coveredResources = [...new Set([...(limits.coveredResources || []), 'pods'])];
                    limits.resources = { ...limits.resources, pods: String(concurrency) };
                    const result = data ? await k8sproxy.put(path, group) : await k8sproxy.post(url, group);
                    this.buildGroup.data = result.data;
                }
                this.$message.success('系统配置已保存');
            } catch (error) {
                if (!enabled && data) {
                    this.buildGroup.enabled = true;
                    this.$message.error(error.response?.data?.message || error.message || '关闭镜像构建失败');
                } else if (!error.response || error.config?.noAlert) {
                    this.$message.error(error.message || '保存镜像构建配置失败');
                }
            } finally {
                this.savingBuildGroup = false;
            }
        },
        openImgorigin(){
            panelApi.get("/registry/registries",{noAlert:true}).then(res=>{
                this.yamlData = {
                    show: true,
                    data: res?.data || '',
                    title: 'registries',
                    returnYaml: true,
                    submit: this.submitImgorigin,
                }
            }).catch(()=>{
                this.yamlData = {
                    show: true,
                    data: '',
                    title: 'registries',
                    returnYaml: true,
                    submit: this.submitImgorigin,
                }
            })
        },
        submitImgorigin(data){
            panelApi.put('/registry/registries',{data},{loading:true}).then(()=>{
                this.$message.success("操作成功");
                this.yamlData = {...this.yamlData, show:false,};
            })
        },

        
        async exec(data){
            return panelApi.post(`/exec2`,{
                podName: data?.podName,
                containerName: data?.containerName,
                tty: false,
                namespace: this.namespaceActive,
                command: ['sh', '-c', data.command],
            },{responseType: 'text', loading:true, noAlert:true})
        },

        openBuildContainer(){
            this.buildContainer = {
                show: true,
                appName: '',
                containerName: '',
                cmd: '',
                pinned: false,
                updateImage: false,
                ownerRef: null,
                namespace: '',
                imageName: '',
                podName: '',
                containerID: '',
            }
        },
        async handleSelectContainer(v){

            this.buildContainer.appName = v?.app || '';
            this.buildContainer.containerName = v?.container || '';
            this.buildContainer.imageName = '';
            this.buildContainer.namespace = '';
            this.buildContainer.podName = '';
            this.buildContainer.containerID = '';
            if(!v.app || !v.container){return;}
            
            let labelSelector = Object.keys(v.podMatchLabels).map(key=>`${key}=${v.podMatchLabels[key]}`).join(',');
            // 获取pod名称
            try{
                let {podName,imageName,containerID,ip,ownerRef} = await k8sproxy.get("/api/v1/namespaces/" + this.namespaceActive + "/pods?labelSelector=" + labelSelector,{
                    loading: true,
                }).then(res=>{
                    let imageName = res?.data?.items?.[0]?.spec?.containers?.[0]?.image;
                    imageName = imageName.replace(/-\d{10}$/,'');
                    return {
                        ownerRef: res?.data?.items?.[0]?.metadata?.ownerReferences?.[0],
                        podName: res?.data?.items?.[0]?.metadata?.name,
                        imageName: imageName,
                        containerID: res?.data?.items?.[0]?.status?.containerStatuses?.[0]?.containerID,
                        ip: res?.data?.items?.[0]?.status?.hostIP,
                    };
                }).catch(()=>{});
                
                await panelApi.get('/registry/server-info',{
                    params:{hostIp: ip},
                    loading: true,
                }).then(res=>{
                    this.bisServerInfo = {
                        agentUrl: res.data?.requestUrl?.replace?.(/\/$/,'') || '',
                        registryDomain: res.data?.requestHost || '',
                    };
                })
                
                let image = imageName?.replace?.(/^([a-zA-Z0-9.-]+)(:\d+)?\//, '') || '';
                this.buildContainer.namespace = /^.+\/.+$/.test(image)? image.replace?.(/\/[^\/]*$/, '') : this.namespaceActive;
                this.buildContainer.imageName = image.replace?.(/^[^\/]*\//, '') + '-' + dayjs().unix();
                
                this.buildContainer.podName = podName;
                this.buildContainer.containerID = containerID;
                this.buildContainer.ownerRef = ownerRef;
                
                // console.table({podName,imageName,containerID})
            }catch{
                this.$message.error('未找到应用对应的pod');
                return;
            }
        },
        toBuildContainer(){
            this.$refs.bcForm.validate(async (err)=>{
                if(err){return;}

                if(!this.buildContainer.podName){
                    this.$message.error('未找到应用对应的pod');
                    return;
                }

                
                this.buildImageStatus = {
                    show: true,
                    data: this.buildContainer
                }

            });
        },

        getNodes(){
            k8sproxy.get('/api/v1/nodes',{loading:true}).then(res=>{
                if(!res?.data){return}
                let data = res.data?.items || [];
                let list = data.map(item=>{
                    let labels = item.metadata?.labels || {};
                    return {
                        name: item.metadata.name,
                        internalIP: item.status?.addresses?.find(address=>address.type==='InternalIP')?.address || '',
                        ready: item.status?.conditions?.find(condition=>condition.type==='Ready')?.status === 'True',
                        server: 'node-role.kubernetes.io/control-plane' in labels || 'node-role.kubernetes.io/master' in labels,
                    }
                })
                this.nodeList = list;
                this.node = (list.find(item=>item.ready && item.server) || list.find(item=>item.ready))?.name || '';
                this.list = [];
                if(this.node){
                    this.getPid();
                }
            })
        },
        getPid(){
            let node = this.nodeList.find(i=>i.name==this.node);
            if(!node?.ready){return}
            let ip = node.internalIP;
            
            panelApi.get('/registry/server-info',{
                params:{hostIp: ip},
                loading: true,
            }).then(res=>{
                
                this.outEditorInfo = {
                    agentUrl: res.data?.requestUrl?.replace?.(/\/$/,'') || '',
                    registryDomain: res.data?.requestHost || '',
                };
                this.getList();
            })
        },
        getList(){
            axios.get(this.outEditorInfo.agentUrl.replace(/\/$/,'')+'/panel-api/v1/registry/patch/images/list',{
                loading: true,
            }).then(res=>{
                this.list = res.data.map(i=>{
                    i.created = dayjs(i.CreatedAt).format('YYYY-MM-DD HH:mm:ss');
                    i.isDefault = Boolean(i.Labels?.["io.cri.containerd.pinned"] && i.Labels?.["io.cattle.k3s.pinned"]);
                    return i;
                });
            })
        },
        deleteImage(row){
            axios.post(this.outEditorInfo.agentUrl+'/panel-api/v1/registry/patch/images/delete',{
                target: row.Name,
            },{
                loading: true,
            }).then(res=>{
                this.$message.success('删除成功');
                this.getList();
            })
        },
        setDefault(row){
            axios.post(this.outEditorInfo.agentUrl+'/panel-api/v1/registry/patch/images/label',{
                "name": row.Name,
                "labels": {"io.cri.containerd.pinned":row.isDefault?"":"pinned", "io.cattle.k3s.pinned": row.isDefault?"":"pinned"},
                "replace": true,
            },{
                loading: true,
            }).then(res=>{
                this.$message.success('设置成功');
                this.getList();
            })
        },
        openImport(){
            this.importDialog.show = true;
            this.importDialog.namespace = this.namespaceActive;
            this.importDialog.imageName = `build:${this.createName()}`;
            this.importDialog.filename = '';
            this.importDialog.pinned = false;
            this.upload.file = null;
            this.upload.filename = '';
            this.upload.noAlert = true;
            // 清空input
            this.$nextTick(()=>{
                this.$refs.importDialogFileInput.value = '';
            })
        },
        selectFile(event){
            let files = event.target.files;
            if(!files.length){return}
            this.upload.file = files[0];
            this.upload.filename = files[0].name.replace(/\s/g,'');
            this.importDialog.filename = files[0].name.replace(/\s/g,'');
        },
        async toImport(){
            this.$refs.importForm.validate(async (err)=>{
                if(err){return}
                
                useLoadingStore().loading = true;
                try{
                    const { handleFileUpload } = await import('@/views/app/pages/files.upload.js');
                    await handleFileUpload(this);

                    axios.post(this.outEditorInfo.agentUrl + '/panel-api/v1/registry/patch/images/import',{
                        name: this.preAddress + this.importDialog.namespace + '/' + this.importDialog.imageName,
                        path: this.partPath + this.upload.filename,
                    }).then(res=>{
                        let name = res.data.name;
                        if(this.importDialog.pinned){
                            return axios.post(this.outEditorInfo.agentUrl+'/panel-api/v1/registry/patch/images/label',{
                                "name": name,
                                "labels": {"io.cri.containerd.pinned":"pinned", "io.cattle.k3s.pinned":"pinned"},
                                "replace": true,
                            })
                        }else{
                            return Promise.resolve();
                        }
                    }).then(res=>{
                        useLoadingStore().loading = false;
                        this.$message.success('导入成功');
                        this.importDialog.show = false;
                        this.getList();
                    }).catch(()=>{
                        useLoadingStore().loading = false;
                    })
                }catch(err){
                    useLoadingStore().loading = false;
                    this.$message.error('导入失败');
                    console.log(err);
                }
            })
        },
        openChangeName(row){
            this.changeName.show = true;
            this.changeName.row = row;
            this.changeName.newName = row.Name;
        },
        toChangeName(){
            this.$refs.changeNameForm.validate(async (err)=>{
                if(err){return}
                axios.put(this.outEditorInfo.agentUrl + '/panel-api/v1/registry/patch/images/tag',{
                    source: this.changeName.row.Name,
                    target: this.changeName.newName,
                }).then(res=>{
                    this.$message.success('修改成功');
                    this.changeName.show = false;
                    this.getList();
                })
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
    },
}
</script>

<style scoped>
.image-source-action {
    margin-left: auto;
    flex-shrink: 0;
}


.upload{position:relative;}
.upload input[type='file']{min-width:0; position:absolute; top:0; left:0; right:0; bottom:0; z-index:1; opacity:0; cursor:pointer;}

.default-text{opacity:0;}
/* 悬停显示文字 */
.nodeimagelisttable :deep(tr:hover) .default-text,
.nodeimagelisttable :deep(.arco-table-tr:hover) .default-text {
    opacity:1;
}
</style>
