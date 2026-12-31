<template>
    <div :class="{ 'padding-20': !embedded }">
        <table class="com-table"><tbody>
            <tr>
                <td>任务名称</td>
                <td>状态</td>
                <td>执行开始时间</td>
                <td>执行完成时间</td>
                <td>执行时间</td>
                <td>操作</td>
            </tr>
            <tr v-for="item in joblist" :key="item.uid">
                <td>
                    <span class="c-blue cursor" @click="toLog(item)" style="white-space: pre;">{{item.title||item.name}}</span>
                </td>
                <td>{{item.suspend?'挂起': item.status}}</td>
                <td>{{item.startTime}}</td>
                <td>{{item.completionTime}}</td>
                <td>{{item.durationInSeconds}}</td>
                <td>
                    <a-tooltip v-if="debug && !item.installation" content="yaml">
                        <span class="opt-icon" @click="openYaml(item)">
                            <icon-code />
                        </span>
                    </a-tooltip>
                    <a-popconfirm v-if="!item.installation" content="确定要删除该任务吗" @ok="toDelete(item)" position="lt" class="popconfirm-delete" type="warning" :ok-button-props="{status:'danger'}">
                        <a-tooltip content="删除">
                            <span class="opt-icon">
                                <icon-delete />
                            </span>
                        </a-tooltip>
                    </a-popconfirm>
                </td>
            </tr>
            <tr v-if="!joblist.length">
                <td colspan="6">
                    <a-empty />
                </td>
            </tr>
        </tbody></table>
        <!-- yaml -->
        <yaml-drawer v-if="debug" :show="yamlData.show" :title="yamlData.title" :data="yamlData.data" @submit="yamlData.submit" @cancel="yamlData.show=false;"></yaml-drawer>
        <!-- log -->
        <jobLog :show="log.show" :showTabs="false" title="任务日志" :name="log.name" :namespace="namespaceActive" :installation="log.installation" @close="log.show=false;"></jobLog>
    </div>
</template>

<script>
import { k8sproxy } from '@/utils/api';
import { isInstallationJob, jobResult } from '@/utils/appgroup';
import { RESOURCE_GROUP_LABEL } from '@/utils/w7panel-resource';
import yamlDrawer from '@/components/yaml-drawer.vue';
import { getUserInfo } from '@/utils/auth';
import jobLog from '@/components/job-log.vue';

export default {
    props: { data: Object, title: String, groupIdentity: Object, embedded: Boolean },
    data(){
        return {
            namespaceActive: '',
            joblist: [],
            yamlData: {},
            log: {
                show: false,
                label: '',
                name: '',
            },
            debug: false,
        }
    },
    created(){
        this.debug = getUserInfo()?.['w7.cc/debug']=='true';
        this.getList();
    },
    components: {
        yamlDrawer,
        jobLog,
    },
    methods: {
        getList(){
            const groupName = this.groupIdentity?.groupName;
            const app = this.data?.metadata?.name;
            const namespace = this.data?.metadata?.namespace || this.groupIdentity?.namespace;
            this.namespaceActive = namespace;
            if (!groupName || !namespace || !app) {
                this.joblist = [];
                return;
            }
            const labels = Object.entries({
                [RESOURCE_GROUP_LABEL]: groupName,
                'w7panel.com/job-source': 'appgroup',
                app,
            });
            const labelSelector = labels.map(([key, value]) => key + '=' + value).join(',');
            return k8sproxy.get('/apis/batch/v1/namespaces/'+ namespace +'/jobs', {
                loading: true, params: { labelSelector },
            }).then(res=>{
                const list = (res?.data?.items || []).filter(({metadata}) =>
                    metadata?.namespace === namespace && !metadata.deletionTimestamp &&
                    labels.every(([key, value]) => metadata.labels?.[key] === value)
                );
                list.sort((a, b) => Date.parse(b.metadata.creationTimestamp) - Date.parse(a.metadata.creationTimestamp));
                this.joblist = list.map(i=>{
                    const result = jobResult(i);
                    let durationInSeconds = '';
                    if(i.status?.completionTime && i.status.startTime){
                        let st = new Date(i.status.startTime);
                        let ct = new Date(i.status.completionTime);
                        durationInSeconds = Math.floor((ct - st) / 1000) + '秒';
                    }
                    return {
                        title: i.metadata?.annotations?.title || i.metadata?.annotations?.['w7panel.com/title'],
                        name: i.metadata?.name,
                        startTime: window.formatDate(i?.status?.startTime? i?.status?.startTime : ''),
                        completionTime: window.formatDate(i?.status?.completionTime? i?.status?.completionTime : ''),
                        durationInSeconds: durationInSeconds,
                        installation: isInstallationJob(i),
                        uid: i.metadata.uid,
                        suspend: result.suspend,
                        status: result.status_text,
                    }
                })
            })
        },
        toDelete(item){
            if (item.installation || !item.uid) return;
            k8sproxy.delete('/apis/batch/v1/namespaces/'+ this.namespaceActive +'/jobs/'+item.name,{loading:true, data:{apiVersion:'v1',kind:'DeleteOptions',preconditions:{uid:item.uid}}}).then(res=>{
                this.$message.success('删除成功');
                this.getList();
            })
        },
        toLog(item){
            this.log = { show: true, name: item.name, installation: item.installation };
        },
        openYaml(item){
            if (item.installation) return;
            k8sproxy.get('/apis/batch/v1/namespaces/'+ this.namespaceActive +'/jobs/'+item.name).then(res=>{
                let data = res?.data || {};
                if (isInstallationJob(data) || item.uid !== data.metadata?.uid) return;
                this.yamlData = {
                    show: true,
                    data: data,
                    title: data?.metadata?.annotations?.title || data?.metadata?.name,
                    submit: (updated)=>{
                        if (updated.metadata?.name !== item.name || updated.metadata.namespace !== this.namespaceActive) {
                            return this.$message.error('不能修改任务名称或空间');
                        }
                        updated.metadata.uid = item.uid;
                        updated.metadata.resourceVersion = data.metadata.resourceVersion;
                        return k8sproxy.put('/apis/batch/v1/namespaces/'+ this.namespaceActive +'/jobs/' + item.name, updated).then(res=>{
                            this.$message.success("修改成功");
                            this.yamlData.show = false;
                            this.getList();
                        })
                    }
                }
            });
        },
    }
}
</script>

<style>

.log-model .arco-modal-body{padding:10px;}
.log-model .log-model-title{position:relative; height:44px;}
.log-model .log-model-title .btns{position:absolute; right:0; top:0; height:100%;}
.log-model .arco-modal-fullscreen .arco-modal-body{height:calc(100vh - 114px);}
.log-model .arco-modal-fullscreen .arco-modal-body>.df{height:100%;}
.log-model .arco-modal-fullscreen .arco-modal-body #term{height:100%;}
.log-model #term{height:418px;}

</style>
