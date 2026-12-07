<template>
    <div>
        
        <a-button v-if="showCreateBtn" type="primary" @click="openForm">构建镜像</a-button>

        <a-table v-if="!hideList" :data="list" class="cptable" :pagination="false" :bordered="false">
            <template #columns>
                <a-table-column title="任务与目标镜像" :width="280">
                    <template #cell="{ record }">
                        <div>{{record.name}}</div>
                        <div class="fs-12 c-99 task-image-name" :title="record.address">{{record.address}}</div>
                    </template>
                </a-table-column>
                <a-table-column title="状态" :width="110">
                    <template #cell="{ record }">
                        <span :class="record.statusClass">{{record.statusTxt}}</span>
                        <span v-if="record.maxRetries" class="fs-12 c-99 ml-6">{{record.retryCount}}/{{record.maxRetries}}</span>
                    </template>
                </a-table-column>
                <a-table-column title="创建时间" :width="180">
                    <template #cell="{ record }">{{record.completedAt || '-'}}</template>
                </a-table-column>
                <a-table-column title="原因" :width="200">
                    <template #cell="{ record }"><div class="task-reason" :title="record.reason">{{record.reasonTxt}}</div></template>
                </a-table-column>
                <a-table-column title="操作" :width="140">
                    <template #cell="{ record }">
                        <a-tooltip v-if="record.jobName" content="日志">
                            <i class="opt-icon" @click="showLog(record)"><icon-file /></i>
                        </a-tooltip>
                        <a-popconfirm :content="'确认要删除吗'" @ok="delItem(record)" position="lt" class="popconfirm-delete" type="warning" :ok-button-props="{status:'danger'}">
                            <a-tooltip content="删除">
                                <i class="opt-icon"><icon-delete /></i>
                            </a-tooltip>
                        </a-popconfirm>
                    </template>
                </a-table-column>
            </template>
        </a-table>

        <build-image-drawer
            :show="biModal.show"
            :data="biModal.data"
            :nodeName="nodeName"
            :nodeIp="nodeIp"
            @close="v=>{biModal.show=false;v&&getList();}"
        ></build-image-drawer>


        <job-log
            :show="logModal.show"
            mode="modal"
            :showTabs="false"
            title="构建日志"
            :jobName="logModal.jobName"
            :namespace="namespaceActive"
            :tail-lines="500"
            @close="logModal.show = false; logModal.jobName = '';"
        />

        <!-- <a-modal
            width="600px"
            v-model:visible="runningTask.exist"
            title="提示"
            cancel-text="删除"
            ok-text="查看"
            @ok="runningTask.log"
            @cancel="runningTask.delete"
        >
            <div class="padding-20 txt-c">有正在执行的构建任务</div>
        </a-modal> -->
    </div>
</template>
<script>
import { useNamespaceStore } from '@/store'
import buildImageDrawer from '@/components/build-image-drawer.vue'
import jobLog from '@/components/job-log.vue'
import { k8sproxy } from '@/utils/api'
import { getPermission, getUserInfo } from '@/utils/auth'

export default{
    props: ['hideList','showCreateBtn','nodeName','nodeIp'],
    data(){
        return {
            namespaceActive: '',
            biModal: {
                show: false,
                data: null,
            },
            yamlData: {
                show: false,
                data: {},
                title: '',
                submit: ()=>{},
            },
            list: [],
            permission: [],
            debug: false,
            logModal: {
                show: false,
                jobName: '',
            },

            setInterval: null,
        }
    },
    created(){
        this.debug = getUserInfo()?.['w7.cc/debug']=='true';
        this.permission = getPermission() || [];
        this.namespaceActive = useNamespaceStore().namespace;
        if(!this.hideList){
            this.getList();
        }
        if(!this.hideList){
            this.setInterval = setInterval(()=>{
                this.getList();
            },5000)
        }
    },
    beforeUnmount(){
        if(this.setInterval){
            clearInterval(this.setInterval);
        }
    },
    components: {
        buildImageDrawer,
        jobLog,
    },
    methods: {
        getList(){
            k8sproxy.get(`/apis/w7panel.com/v1alpha1/namespaces/${this.namespaceActive}/workloads`).then(res=>{
                this.list = (res?.data?.items || []).filter(i=>i?.metadata?.annotations?.['w7panel.com/jobgroup']==='image-build').map(i=>({
                    name: i.metadata.name,
                    address: i.metadata?.annotations?.['w7panel.com/target-image'] || '',
                    statusTxt: {Queued:'排队中',Admitted:'执行中',Succeeded:'成功',Failed:'失败',Inactive:'已停止'}[i.status?.phase] || '排队中',
                    statusClass: {Admitted:'c-blue',Succeeded:'c-green',Failed:'c-red'}[i.status?.phase] || 'c-99',
                    reasonTxt: i.status?.reason || '-',
                    completedAt: window.formatDate(i.metadata?.creationTimestamp || ''),
                    jobName: i.metadata.name,
                    data: i,
                }))
            })
        },
        showLog(record){
            this.logModal.show = true;
            this.logModal.jobName = record.jobName;
        },
        openForm(){
            this.biModal.show = true;
            this.biModal.data = null;
        },
        delItem(record){
            k8sproxy.delete(`/apis/batch/v1/namespaces/${this.namespaceActive}/jobs/${record.name}`,{noAlert:true}).catch(err=>{
                if(err?.response?.status !== 404){throw err}
            }).then(()=>k8sproxy.delete(`/apis/w7panel.com/v1alpha1/namespaces/${this.namespaceActive}/workloads/${record.name}`)).then(()=>{
                this.$message.success('删除成功');
                this.getList();
            }).catch(()=>this.$message.error('删除失败'));
        },
    }
}
</script>
<style scoped>
.task-image-name,
.task-reason {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
</style>
