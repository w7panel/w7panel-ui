<template>
    <div class="padding-20">
        <route-breadcrumb />
        <div v-if="isTypedAppList">
            <a-button v-if="permission.includes('app/apps/add')" type="primary" @click="openTypedAppMarket">
                <template #icon><icon-plus /></template>
                新建
            </a-button>
        </div>
        <div v-else>
            <a-button v-if="permission.includes('app/apps/add')" class="mr-20" type="primary" @click="openForm()"><template #icon><icon-plus /></template>新建</a-button>
            <a-badge text="推荐" class="mr-20">
                <a-button type="outline" @click="$router.push('/app/product-market')">制品市场</a-button>
            </a-badge>
            <a-button v-if="clusterInfo.exist && clusterInfo.valid" type="outline" class="mr-20" @click="$router.push('/app/cloudstore')">云端应用商店</a-button>
            <a-popover v-if="clusterInfo.exist && !clusterInfo.valid">
                <a-button disabled type="outline" class="mr-20">云端应用商店</a-button>
                <template #content>
                    <span>控制台授权已过期, 请<span class="cursor c-blue" @click="$router.push('/person/account')">重新绑定</span></span>
                </template>
            </a-popover>
            <a-button type="outline" class="mr-20" @click="dcForm.show=true;">DockerCompose创建</a-button>
            <a-button type="outline" class="mr-20" @click="k8syaml.show=true;">K8sYaml创建</a-button>
            <!-- <a-button type="outline" class="mr-20" @click="codepack.show=true;">代码包创建</a-button> -->
            <a-button type="outline" class="mr-20" @click="helm.show=true;">Helm创建</a-button>
        </div>
        <div class="bg-white padding-20 mt-20">
            <a-alert v-if="uninstallTarget" class="mb-20" type="warning">
                <div>已定位原安装应用“{{ uninstallTarget.title || uninstallTarget.groupName }}”，请确认后点击右侧“卸载此应用”。</div>
                <div class="mt-4">唯一标识：<strong>{{ uninstallTarget.groupName }}</strong></div>
            </a-alert>
            <a-table :data="data" class="filetable applisttable" :bordered="false" :pagination="false" row-key="groupName" :row-class="getRowClass">
                <template #columns>
                    <a-table-column title="站点域名">
                        <template #cell="{ record }">
                            <div v-if="record.domain_apps && record.domain_apps.length" >
                                <div v-if="record.deployStatus=='deploying'||record.deployStatus=='failed'">

                                    <span v-if="record.domain_apps.length==1" class="c-99">{{record.domain_apps[0]}}</span>
                                    <a-popover v-else position="bottom" :content-style="{ padding: '6px 10px 10px' }">
                                        <div class="df df-c lh-1 cursor" style="display:inline-flex;">
                                            <span class="c-99">{{record.domain_apps[0]}}</span>
                                            <span class="c-99 fs-12 mt-4">等{{record.domain_apps.length}}个域名</span>
                                        </div>
                                        <template #content>
                                            <div class="df df-c">
                                                <span v-for="domain in record.domain_apps" :key="domain.domain" class="c-99" style="white-space:nowrap;text-decoration:none;">{{domain}}</span>
                                            </div>
                                        </template>
                                    </a-popover>
                                </div>
                                <div v-else>
                                    <a v-if="record.domain_apps.length==1" class="cursor c-blue" target="_blank" :href="record.domain_apps[0]">{{record.domain_apps[0]}}</a>
                                    <a-popover v-else position="bottom" :content-style="{ padding: '6px 10px 10px' }">
                                        <div class="df df-c lh-1 cursor" style="display:inline-flex;">
                                            <a class="cursor c-blue" target="_blank" :href="record.domain_apps[0]">{{record.domain_apps[0]}}</a>
                                            <span class="c-blue fs-12 mt-4">等{{record.domain_apps.length}}个域名</span>
                                        </div>
                                        <template #content>
                                            <div class="df df-c">
                                                <a v-for="domain in record.domain_apps" :key="domain.domain" :href="domain" class="cursor c-blue" style="white-space:nowrap;text-decoration:none;" target="_blank">{{domain}}</a>
                                            </div>
                                        </template>
                                    </a-popover>
                                </div>
                            </div>
                            <span v-else>-</span>
                        </template>
                    </a-table-column>
                    <a-table-column title="应用名称">
                        <template #cell="{ record }">
                            <!-- 部署中 部署失败 -->
                            <div v-if="record.deployStatus=='deploying'||record.deployStatus=='failed'" class="df df-inline ai-c">
                                <span class="point orange"></span>
                                <!-- icon -->
                                <img v-if="record.icon && !record.iconLoadError" :src="record.icon" alt="" class="icon" @error="record.iconLoadError = true" />
                                <icon-common v-show="!record.icon || record.iconLoadError" class="icon" />
                                <!-- title -->
                                <span v-if="record.childrenApp.length<=1" class="cursor lh-1 c-orange" @click="$router.push('/app/store-install?completeName='+record.groupName)">{{record.title || record.name}}</span>
                                <a-popover v-else position="bottom" :content-style="{ padding: '6px 10px 10px' }">
                                    <div class="df df-c lh-1 cursor c-orange" style="display:inline-flex;" @click="$router.push('/app/store-install?completeName='+record.groupName)">
                                        <span>{{record.title || record.name}}</span>
                                        <span class="fs-12 mt-4">等{{record.childrenApp.length}}个应用</span>
                                    </div>
                                    <template #content>
                                        <div class="df df-c">
                                            <span v-for="c in record.childrenApp" :key="c.name" class="cursor c-orange" @click="$router.push('/app/store-install?completeName='+record.groupName)">{{c.title}}</span>
                                        </div>
                                    </template>
                                </a-popover>
                            </div>
                            <!-- 部署成功 -->
                            <div v-else class="df df-inline ai-c">
                                <span class="point" :class="{red:record.status==2, gray:record.status==0}"></span>
                                <!-- icon -->
                                <img v-if="record.icon && !record.iconLoadError" :src="record.icon" alt="" class="icon" @error="record.iconLoadError = true" />
                                <icon-common v-show="!record.icon || record.iconLoadError" class="icon" />
                                <!-- title -->
                                <span v-if="record.childrenApp.length<=1" class="cursor lh-1" :class="{'c-blue':!record.deletionTimestamp,'c-99':record.deletionTimestamp}" @click="toDetail(record)">
                                    <span>{{record.title || record.name}}</span>
                                     <!-- :popup-visible="editTitle.appgroup==record.groupName" -->
                                    <a-popover title="修改名称" trigger="click" @popup-visible-change="v=>v?editTitle={title:record.title||record.name,appgroup:record.groupName}:null">
                                        <icon-edit class="ml-6 cursor edittitle" @click.stop />
                                        <template #content>
                                            <a-input v-model="editTitle.title" size="small" style="width:200px;" placeholder="请输入名称"/>
                                            <a-button type="primary" size="small" class="ml-10" @click.stop="submitEditTitle">确定</a-button>
                                            <!-- <a-button size="small" class="ml-4" @click.stop="editTitle.appgroup=''">取消</a-button> -->
                                        </template>
                                    </a-popover>
                                </span>
                                <a-popover v-else position="bottom" :content-style="{ padding: '6px 10px 10px' }">
                                    <div class="df df-c lh-1 cursor" :class="{'c-blue':!record.deletionTimestamp,'c-99':record.deletionTimestamp}" style="display:inline-flex;" @click="toDetail(record)">
                                        <span>
                                            <span>{{record.title || record.name}}</span>
                                                                 
                                            <a-popover title="修改名称" trigger="click" @popup-visible-change="v=>v?editTitle={title:record.title||record.name,appgroup:record.groupName}:null">
                                                <icon-edit class="ml-6 cursor edittitle" @click.stop />
                                                <template #content>
                                                    <a-input v-model="editTitle.title" size="small" style="width:200px;" placeholder="请输入名称"/>
                                                    <a-button type="primary" size="small" class="ml-10" @click.stop="submitEditTitle">确定</a-button>
                                                    <!-- <a-button size="small" class="ml-4" @click.stop="editTitle.appgroup=''">取消</a-button> -->
                                                </template>
                                            </a-popover>
                                        </span>
                                        <span class="fs-12 mt-4">等{{record.childrenApp.length}}个应用</span>
                                    </div>
                                    <template #content>
                                        <div class="df df-c">
                                            <span v-for="c in record.childrenApp" :key="c.name" class="cursor" :class="{'c-blue':!record.deletionTimestamp,'c-99':record.deletionTimestamp}" @click="toDetail(record)">{{c.title}}</span>
                                        </div>
                                    </template>
                                </a-popover>
                                

                                <span v-if="record.deletionTimestamp" class="c-99 ml-10">删除中...</span>
                            </div>
                            <div v-if="isUninstallTarget(record)" class="mt-4 df ai-c">
                                <a-tag color="orange" size="small">待卸载</a-tag>
                                <span class="ml-6 fs-12 c-99">标识：{{ record.groupName }}</span>
                            </div>
                            <div v-if="record.upgrade && record.upgrade.canUpgrade" class="df df-inline ai-c">
                                <a-popover position="bottom" trigger="click" :content-style="{ padding: '6px 10px 16px' }">
                                    <div class="cursor ml-10" style="color:rgb(var(--red-7));">
                                        <icon-exclamation-circle-fill />
                                        <span class="ml-2">新版本</span>
                                    </div>
                                    <template #content>
                                        <div>
                                            <div class="df ai-c" style="color:rgb(var(--red-7));">
                                                <icon-exclamation-circle-fill />
                                                <span class="ml-4 fs-16 b">新版本</span>
                                            </div>
                                            <div class="mt-10 c-00-6 txt-c" >当前应用有新版发布，建议及时更新并查阅版本更新说明</div>
                                            <div class="mt-10 df ai-c jc-a">
                                                <a-button size="small" @click="versionupgrade={show:true,...record.upgrade}">查看更新说明</a-button>
                                                <a-button size="small" type="primary" @click="toUpgrade(record)">立即更新</a-button>
                                            </div>
                                        </div>
                                    </template>
                                </a-popover>
                            </div>
                        </template>
                    </a-table-column>
                    <a-table-column title="创建时间">
                        <template #cell="{ record }">
                            {{record.createTime}}
                        </template>
                    </a-table-column>
                    <a-table-column title="操作" :width="300">
                        <template #cell="{ record }">
                            <div v-if="record.deployStatus=='deploying'||record.deployStatus=='failed'">
                                <a-popconfirm v-if="(usermode!=='cluster'||!/^w7panel-((offline)|(k3k))(-|$)/.test(record.groupName)) && record.groupName!=='w7panel' && !record.denyDelete" :popup-visible="deleteConfirm.visible && deletingAppGroup===record.groupName" position="lt" type="warning" :ok-button-props="{status:'danger'}" @ok="finishDeleteConfirm(true)" @cancel="finishDeleteConfirm(false)" @popup-visible-change="visible => !visible && finishDeleteConfirm(false)">
                                    <a-button :id="'app-'+record.groupName" type="text" size="small" class="operation" :loading="deletingAppGroup===record.groupName" :disabled="Boolean(deletingAppGroup) && deletingAppGroup!==record.groupName" @click="del(record)">{{ isUninstallTarget(record) ? '卸载此应用' : '删除' }}</a-button>
                                    <template #content><div style="font-size:12px">
                                        <strong style="font-size:16px">删除提醒</strong>
                                        <p v-if="deleteConfirm.dependents.length">以下依赖应用也会卸载：{{ deleteConfirm.dependents.join('、') }}</p>
                                        <div><a-checkbox :model-value="true" disabled>确认删除关联应用</a-checkbox></div>
                                        <div><a-checkbox :model-value="true" disabled>确认删除关联域名绑定</a-checkbox></div>
                                        <div><a-checkbox :model-value="true" disabled>确认删除关联内网地址</a-checkbox></div>
                                        <div v-if="deleteConfirm.names.length"><a-checkbox v-model="deleteConfirm.deleteCrds" :disabled="!deleteConfirm.canDelete">确认删除关联应用资源模板（CRDs）</a-checkbox></div>
                                        <p v-if="deleteConfirm.names.length && !deleteConfirm.canDelete">当前账号无权删除集群级 CRD，卸载后将保留 CRD 和自定义资源。</p>
                                    </div></template>
                                </a-popconfirm>
                            </div>
                            <div v-else>
                                <span class="c-blue cursor operation" @click="toAppMenu(record,'app-detail-domain')">域名管理</span>
                                 <!-- v-if="permission.includes('app-apps-files')" -->
                                <span v-if="fileeditor" class="c-blue cursor operation ml-10" @click="toAppMenu(record,'app-detail-files')">文件管理</span>
                                <a-popconfirm v-if="(usermode!=='cluster'||!/^w7panel\-((offline)|(k3k))(-|$)/.test(record.groupName)) && record.groupName!=='w7panel-offline' && record.groupName!=='w7panel' && permission.includes('app/apps/delete') && !record.denyDelete" :popup-visible="deleteConfirm.visible && deletingAppGroup===record.groupName" position="lt" type="warning" :ok-button-props="{status:'danger'}" @ok="finishDeleteConfirm(true)" @cancel="finishDeleteConfirm(false)" @popup-visible-change="visible => !visible && finishDeleteConfirm(false)">
                                    <a-button :id="'app-'+record.groupName" type="text" size="small" class="operation ml-10" :loading="deletingAppGroup===record.groupName" :disabled="Boolean(deletingAppGroup) && deletingAppGroup!==record.groupName" @click="del(record)">{{ isUninstallTarget(record) ? '卸载此应用' : '删除' }}</a-button>
                                    <template #content><div style="font-size:12px">
                                        <strong style="font-size:16px">删除提醒</strong>
                                        <p v-if="deleteConfirm.dependents.length">以下依赖应用也会卸载：{{ deleteConfirm.dependents.join('、') }}</p>
                                        <div><a-checkbox :model-value="true" disabled>确认删除关联应用</a-checkbox></div>
                                        <div><a-checkbox :model-value="true" disabled>确认删除关联域名绑定</a-checkbox></div>
                                        <div><a-checkbox :model-value="true" disabled>确认删除关联内网地址</a-checkbox></div>
                                        <div v-if="deleteConfirm.names.length"><a-checkbox v-model="deleteConfirm.deleteCrds" :disabled="!deleteConfirm.canDelete">确认删除关联应用资源模板（CRDs）</a-checkbox></div>
                                        <p v-if="deleteConfirm.names.length && !deleteConfirm.canDelete">当前账号无权删除集群级 CRD，卸载后将保留 CRD 和自定义资源。</p>
                                    </div></template>
                                </a-popconfirm>
                            </div>
                        </template>
                    </a-table-column>
                </template>
            </a-table>
        </div>
        
        <a-modal v-model:visible="versionupgrade.show" @ok="versionupgrade.show=false" hide-cancel :popup-container="$popupContainer">
            <template #title>版本说明</template>
            <div>
                <div class="df ai-c jc-b">
                    <div class="df ai-c">
                        <div class="newversion">新版本</div>
                        <span class="c-00-9 fs-16 ml-10">版本: {{versionupgrade.version}}</span>
                    </div>
                    <div class="c-99">{{versionupgrade.date}}</div>
                </div>
                <div class="mt-20 c-00-6 fs-14" style="line-height:22px;">{{versionupgrade.descript}}</div>
            </div>
        </a-modal>

        <form-drawer :show="form.show" :id="form.id" @close="closeForm"></form-drawer>
        <dcform-drawer :show="dcForm.show" @close="closeForm"></dcform-drawer>
        <addapp-drawer :show="addForm.show" @close="closeForm"></addapp-drawer>
        <k8syaml-drawer :show="k8syaml.show" @close="closeForm" ></k8syaml-drawer>
        <codepack-drawer :show="codepack.show" @close="closeForm" ></codepack-drawer>
        <helm-form :show="helm.show" @close="closeForm" ></helm-form>
        
    </div>
</template>

<script>
import { panelApi } from '@/utils/api';
import { k8sproxy } from '@/utils/api';
import axios from 'axios';
import { useNamespaceStore } from '@/store';
import formDrawer from '../pages/form-drawer.vue';
import dcformDrawer from '@/components/dcform-drawer.vue';
import addappDrawer from '@/components/addapp-drawer.vue';
import k8syamlDrawer from '@/components/k8syaml-drawer.vue';
import codepackDrawer from '@/components/codepack-drawer.vue';
import helmForm from '../pages/helm-form.vue';
import { getPermission,getFileEditor,getUserInfo } from '@/utils/auth';
import {
    filterAppGroupWorkloadItems,
    getAppGroupListRouteName,
    CLOUD_DESKTOP_APPLICATION_TYPE,
    isPluginAppGroup,
    SYSTEM_IMAGE_APPLICATION_TYPE,
    TRADITION_APPLICATION_TYPE,
} from '@/utils/appgroup';
import { uninstallInstalledApp } from '@/utils/wujie-modal-handles';

export default {
    data(){
        return {
            namespaceActive: '',
            form: { show: false, id: '' },
            dcForm: { show: false },
            addForm: { show: false },
            k8syaml: { show: false },
            codepack: { show: false },
            data: [],

            versionupgrade: {
                show: false,
                version: '',
                date: '',
                descript: '',
            },

            clusterInfo: {
                exist: false,
                valid: false,
                token: '',
            },

            helm: {
                show: false,
            },

            leavePage: false,

            zpk: {
                show: false,
            },
            permission: [],
            fileeditor: '',
            thirdparty_cd_token: '',

            clusterId: '',
            usermode: '',

            editTitle: {
                title: '',
                appgroup: '',
            },

			uninstallTarget: null,
            deletingAppGroup: '',
            deleteConfirm: { visible: false, names: [], canDelete: false, dependents: [], deleteCrds: false, resolve: null },
        }
    },
    computed: {
        appManifestType(){
            return String(this.$route.meta.appManifestType || '');
        },
        isTypedAppList(){
            return Boolean(this.appManifestType);
        },
        appMarketRouteName(){
            return String(this.$route.meta.appMarketRouteName || 'app-product-market');
        },
        appGroupLabelSelector(){
            if(this.appManifestType){
                return `w7.cc/manifest-type=${this.appManifestType}`;
            }
            return `w7.cc/manifest-type notin (${TRADITION_APPLICATION_TYPE},${SYSTEM_IMAGE_APPLICATION_TYPE},${CLOUD_DESKTOP_APPLICATION_TYPE})`;
        },
    },
    watch: {
        '$route.name'(routeName){
            if(!['app-apps', 'app-traditional-apps', 'app-lightweight-vms', 'app-cloud-desktops'].includes(String(routeName))){
                return;
            }
            this.data = [];
            this.uninstallTarget = null;
            this.getList();
        },
    },
    created(){
        this.usermode = getUserInfo()?.['w7.cc/user-mode'];
        this.fileeditor = getFileEditor()=='true';
        this.permission = getPermission() || [];
        this.namespaceActive = useNamespaceStore().namespace;
        
        this.getList();
        this.getClusterInfo();
        this.getZpk();
    },
    components: {
        formDrawer,
        dcformDrawer,
        addappDrawer,
        k8syamlDrawer,
        codepackDrawer,
        helmForm,
    },
    unmounted(){
        this.leavePage = true;
        this.finishDeleteConfirm(false);
    },
    methods: {
        finishDeleteConfirm(accepted){
            const confirm = this.deleteConfirm;
            confirm.visible = false;
            confirm.resolve?.(accepted ? { deleteCrds: confirm.deleteCrds } : false);
            confirm.resolve = null;
        },
        openTypedAppMarket(){
            this.$router.push({ name: this.appMarketRouteName });
        },
        submitEditTitle(){
            k8sproxy.patch('/apis/w7panel.com/v1alpha1/namespaces/'+ this.namespaceActive +'/appgroups/'+ this.editTitle.appgroup,[{
                op: 'replace',
                path: '/spec/title',
                value: this.editTitle.title
            }],{
                headers: {'Content-Type': 'application/json-patch+json'},
            }).then(res=>{
                this.$message.success('操作成功');
                this.editTitle.appgroup = '';
                this.refreshList();
            })
        },
        getZpk(){
            // k8sproxy.get('/apis/w7panel.com/v1alpha1/namespaces/'+ this.namespaceActive +'/microapps?labelSelector=w7.cc/identifie=w7-zpkv2',{noAlert:true}).then(res=>{
            //     if(res?.data?.items?.length){ this.zpk.show = true; }
            // })
            panelApi.get('/microapp/w7-zpkv2-root/info',{noAlert:true}).then(res=>{
                this.zpk.groupName = res.data?.metadata?.labels?.['w7.cc/identifie'];
                this.zpk.show = true;
            })
        },
        toUpgrade(item){
            let domain = item?.defaultDomain || item?.domain_apps?.[0] || '';
            let zpkurl = item?.upgrade?.zpkUrl || item?.zpkurl;
            console.log('zpkurl:',zpkurl)
            if(!zpkurl){ return }
            
            this.$router.push('/app/store-install?path='+encodeURIComponent(zpkurl)+'&releasename='+item.groupName+'&domain='+encodeURIComponent(domain)+'&thirdpartyCDToken='+this.thirdparty_cd_token + '&insClusterId=' + this.clusterId);

        },
        getClusterInfo(){
            panelApi.get("/auth/console/info").then(res=>{
                this.clusterId = res?.data?.cluster_id;
                this.clusterInfo.exist = res?.data?.require_oauth === false && !!res?.data?.userinfo;
                this.clusterInfo.token = res?.data?.thirdparty_cd_token;
                if(!this.clusterInfo.exist){return}
                axios.get('https://console.w7.cc/api/thirdparty-cd/userinfo',{customToken:this.clusterInfo.token}).then(res=>{
                    this.clusterInfo.valid = res?.data?.is_valid;
                });
            })
        },
        openForm(v){
            if(v){
                this.form.id = v || '';
                this.form.show = true;
                return;
            }
            this.addForm.show = true;
        },
        closeForm(v){
            this.dcForm.show = false;
            this.form.show = false;
            this.addForm.show = false;
            this.k8syaml.show = false;
            this.codepack.show = false;
            this.helm.show = false;
            if(v){ this.getList(); }
        },
        toDetail(item){
            if(item.deletionTimestamp){return}
            let app = item?.childrenApp?.[0];
            let group = item.groupName || app?.group;
            if(!group){return}
            if(item.isHelm){
                this.$router.push({name:'group-helm-detail', params:{group}});
                return;
            }
            this.$router.push({name:'app-detail',params:{group, id:app?.name, kind:app?.kind}});
        },
        toAppMenu(item,pathName){
            let app = item?.childrenApp?.[0];
            let group = item.groupName || app?.group;
            if(!group){return}
            if(item.isHelm && pathName=='app-detail-domain'){
                this.$router.push({name:'group-helm-domain',params:{group}})
                return;
            }
            if(pathName=='app-detail-domain'){
                this.$router.push({name:pathName,params:{group, id:app?.name, kind:app?.kind}})
                return;
            }
            if(!app){return}
            this.$router.push({name:pathName,params:{group, id:app.name, kind:app.kind}})
        },
        async del(item){
            if(this.deletingAppGroup){return}
            this.deletingAppGroup = item.groupName;

            // if(item.childrenApp.length){
            //     for(let i=0; i<item.childrenApp.length; i++){
            //         await this.deleteApp(item.childrenApp[i]);
            //     }
            // }
            // // 删除域名
            // let domains = [];
            // await k8sproxy.get('/apis/networking.k8s.io/v1/namespaces/'+ this.namespaceActive +'/ingresses?labelSelector=app='+item.name, {loading:true}).then(res=>{
            //     domains = res?.data?.items || [];
            // });
            // for(let i=0; i<domains.length; i++){
            //     let dm = domains[i]?.metadata?.name;
            //     await k8sproxy.delete("/apis/networking.k8s.io/v1/namespaces/"+ this.namespaceActive +"/ingresses/"+dm, {noAlert:true, loading: true});
            // }

            try{
                const result = await uninstallInstalledApp({
                    appIdentify: item.groupName,
                    name: item.name,
                    namespace: this.namespaceActive,
                    silentSuccess: true,
                    silentError: true,
                    returnResult: true,
                    confirm: ({ names, canDelete, dependents, deleteCrds }) => new Promise(resolve => {
                        this.deleteConfirm = { visible: true, names, canDelete, dependents, deleteCrds, resolve };
                    }),
                });
                if(!result){return}
                const dependentCount = result.plan.dependentItems.length;
                this.$message.success(dependentCount
                    ? `删除成功，已一并卸载 ${dependentCount} 个依赖应用`
                    : '删除成功');
                this.getList();
            }catch(error){
                this.$message.error(error?.message || '删除失败，请稍后重试');
            }finally{
                this.deletingAppGroup = '';
            }
        },
        // deleteApp(item){
        //     // 删除应用
        //     return k8sproxy.delete("/apis/apps/v1/namespaces/"+ this.namespaceActive +"/"+ item.kind +"/"+ item.name).then(async ()=>{
        //         // 删除服务
        //         try{
        //             await k8sproxy.delete("/api/v1/namespaces/"+ this.namespaceActive +"/services/"+ item.name+'-lb', {noAlert:true})
        //         }catch(e){}
        //         // if(item.releaseName){
        //         //     // 删除helm
        //         //     await k8sproxy.delete("/api/v1/helm/releases/" + item.releaseName, {params:{namespace: item.namespace},noAlert:true});
        //         // }
        //         return;
        //     })
        // },
        refreshList(){
            const routeName = this.$route.name;
            return k8sproxy.get('/apis/w7panel.com/v1alpha1/namespaces/'+ this.namespaceActive +'/appgroups', {
                params: {
                    labelSelector: this.appGroupLabelSelector,
                },
            }).then((res)=>{
                if(this.$route.name !== routeName){return}
                let list = res?.data?.items || [];
                list = list.filter(i=>i.metadata?.labels?.['w7panel.com/resource-type'] !== 'batch' && !isPluginAppGroup(i)).map(i=>{
                    
                    let domain_apps = [];
                    let statusItem = filterAppGroupWorkloadItems(i?.status?.items || []);
                    let childrenApp = statusItem.map(si=>({
                        title: si.title||si.name,
                        name: si.name,
                        kind: si.kind.toLowerCase() + 's',
                        ready: si.ready,
                        group: i.metadata.name,
                    }));
                    try{
                        domain_apps = JSON.parse(i?.metadata?.annotations?.['w7.cc/domains']);
                        domain_apps = this.dedupeDomains(domain_apps);
                    }catch(e){}
                    return {
                        title: i?.spec?.info?.title || i?.spec?.addon?.title || i?.spec?.title || i.metadata.name,
                        deletionTimestamp: i?.metadata?.deletionTimestamp,
                        groupName: i.metadata.name,
                        namespace: this.namespaceActive,
                        icon: i?.spec?.info?.icon || i?.spec?.addon?.iconUrl || i?.spec?.logo,
                        createTime: window.formatDate(i?.metadata?.creationTimestamp),
                        creationTimestamp: new Date(i?.metadata?.creationTimestamp || 0).getTime(),
                        status: i.status?.isZeroReplicas? 0 : (i.status?.ready? 1 : 2),
                        deployStatus: i.status?.deployStatus,
                        zpkurl: i?.metadata?.annotations?.['w7.cc/zpk-url'] || '',
                        isHelm: i?.spec?.isHelm,
                        releaseName: '',
                        defaultDomain: '',
                        childrenApp,
                        domain_apps,
                        denyDelete: i?.metadata?.annotations?.['w7.cc/deny-delete']==='true',
                    }
                })
                list.sort((a,b)=>(b.creationTimestamp - a.creationTimestamp));
                this.data = list.filter(i=>!i.deletionTimestamp);
				this.selectUninstallTarget();
				this.redirectUninstallTarget();
            })
        },
		selectUninstallTarget(){
			let appIdentify = String(this.$route.query.uninstallApp || '').toLowerCase();
			this.uninstallTarget = appIdentify
				? this.data.find(item=>String(item.groupName || '').toLowerCase()===appIdentify) || null
				: null;
			if(!this.uninstallTarget){return}
			this.$nextTick(()=>{
				document.querySelector('.artifact-uninstall-target')?.scrollIntoView({behavior:'smooth', block:'center'});
			});
		},
		async redirectUninstallTarget(){
			const appIdentify = String(this.$route.query.uninstallApp || '');
			if(!appIdentify || this.uninstallTarget){return}
			try{
				const response = await k8sproxy.get(
					'/apis/w7panel.com/v1alpha1/namespaces/'
					+ encodeURIComponent(this.namespaceActive)
					+ '/appgroups/'
					+ encodeURIComponent(appIdentify),
					{ noAlert: true },
				);
				const routeName = getAppGroupListRouteName(response?.data);
				if(this.$route.name !== routeName){
					this.$router.replace({ name: routeName, query: this.$route.query });
				}
			}catch(error){}
		},
		getRowClass(record){
			return record.groupName===this.uninstallTarget?.groupName ? 'artifact-uninstall-target' : '';
		},
		isUninstallTarget(record){
			return record.groupName===this.uninstallTarget?.groupName;
		},
        dedupeDomains(domains){
            let set = new Set();
            return (domains || []).filter(item=>{
                if(!item){return false}
                let key = String(item).replace(/^https?:\/\//, '').toLowerCase();
                if(set.has(key)){return false}
                set.add(key);
                return true;
            });
        },
        async getList(){
            const routeName = this.$route.name;
            await this.refreshList();
            if(this.leavePage || this.$route.name !== routeName){return}

            let {data} = await panelApi.get('/auth/console/info?code=test');
            this.thirdparty_cd_token = data?.thirdparty_cd_token || '';
            
            // 使用批量请求替代串行请求，提升性能
            if (this.data.length > 0) {
                const batchSize = 10;
                const batches = [];
                for (let i = 0; i < this.data.length; i += batchSize) {
                    batches.push(this.data.slice(i, i + batchSize));
                }
                
                for (const batch of batches) {
                    if (this.leavePage) break;
                    
                    const promises = batch.map(item => {
                        if (!item) return Promise.resolve(null);
                        return axios.get(
                            '/panel-api/v1/zpk/upgrade-info?namespace=' + this.namespaceActive + 
                            '&releaseName=' + item.groupName + 
                            '&thirdpartyCDToken=' + this.thirdparty_cd_token,
                            { noAlert: true }
                        ).then(res => ({
                            index: this.data.findIndex(d => d.groupName === item.groupName),
                            data: res.data
                        })).catch(() => ({
                            index: this.data.findIndex(d => d.groupName === item.groupName),
                            data: null
                        }));
                    });
                    
                    const results = await Promise.all(promises);
                    results.forEach(result => {
                        if (result && result.index !== -1 && result.data) {
                            this.data[result.index].upgrade = { ...result.data };
                        }
                    });
                }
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
    },
}
</script>
<style scoped>
.com-table .icon{width:28px; height:28px; margin-right:10px; border-radius:10%;}
.com-table a{text-decoration:none;}
.filetable .icon{width:28px; height:28px; margin-right:10px; border-radius:10%;}
.filetable a{text-decoration:none;}
.point{width:8px; height:8px; border-radius:50%; background:#00A870; margin-right:6px;}
.point.red{background:#D00805;}
.point.gray{background:#999;}
.point.orange{background: rgb(var(--orange-6));}
:deep(.artifact-uninstall-target > td){background:rgb(var(--orange-1)) !important;}
:deep(.artifact-uninstall-target > td:first-child){box-shadow:inset 3px 0 0 rgb(var(--orange-6));}
</style>
<style>
.applisttable .edittitle{opacity:0;}
.applisttable .arco-table-tr:hover .edittitle{opacity:1;}
</style>
