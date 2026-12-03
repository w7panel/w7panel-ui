<template>
    <div class="padding-20">
        <route-breadcrumb />
        <template v-if="!selected">
            <div class="mb-20" v-if="permission.includes('app/cronjob/add')">
                <a-button type="primary" @click="editGroup()"><template #icon><icon-plus /></template>新增任务分组</a-button>
            </div>
            <div class="bg-white padding-20">
                <a-table :data="groups" :pagination="false" :bordered="false">
                    <template #columns>
                        <a-table-column title="分组名称"><template #cell="{record}"><a-link @click="openGroup(record.metadata.name)">{{record.metadata.name}}</a-link></template></a-table-column>
                        <a-table-column title="排队策略"><template #cell="{record}">{{record.spec.queueingStrategy || 'BestEffortFIFO'}}</template></a-table-column>
                        <a-table-column title="任务数"><template #cell="{record}">{{record.status?.items?.length || 0}}</template></a-table-column>
                        <a-table-column title="资源使用"><template #cell="{record}"><span v-for="(item,index) in record.status?.resources || []" :key="index">{{formatResources(item)}} </span></template></a-table-column>
                        <a-table-column title="操作"><template #cell="{record}">
                            <a-link v-if="permission.includes('app/cronjob/edit') && record.metadata.name !== 'image-build'" @click="editGroup(record)">配置</a-link>
                            <a-popconfirm v-if="permission.includes('app/cronjob/delete') && record.metadata.name !== 'image-build' && !record.status?.items?.length" content="确定删除这个空分组吗？" @ok="deleteGroup(record)"><a-link status="danger">删除</a-link></a-popconfirm>
                        </template></a-table-column>
                    </template>
                </a-table>
                <a-link class="mt-20" @click="openGroup('ungrouped')">查看未分组任务</a-link>
            </div>
        </template>
        <template v-else>
            <a-link @click="selected=''">返回任务分组</a-link>
            <div v-if="selected !== 'ungrouped'" class="bg-white padding-20 mt-20">
                <div class="df ai-c jc-b"><strong>{{selected}}</strong><a-button v-if="permission.includes('app/cronjob/edit') && selected !== 'image-build'" @click="editGroup(currentGroup)">系统配置</a-button></div>
                <div class="mt-10">排队策略：{{currentGroup?.spec?.queueingStrategy || 'BestEffortFIFO'}}</div>
                <div class="mt-10">资源用量：<span v-for="(item,index) in currentGroup?.status?.resources || []" :key="index">{{formatResources(item)}} </span></div>
            </div>
            <h3 class="mt-20">{{selected === 'ungrouped' ? '未分组任务' : '关联任务'}}</h3>
            <cronjob-list :key="selected" :group-name="selected" />
        </template>

        <a-drawer :visible="form.show" :title="form.exists ? '系统配置' : '新增任务分组'" :width="720" @ok="saveGroup" @cancel="form.show=false">
            <a-form :model="form" auto-label-width>
                <a-form-item label="分组名称"><a-input v-model="form.name" :disabled="form.exists" placeholder="例如 batch-cpu" /></a-form-item>
                <a-form-item label="排队策略"><a-select v-model="form.strategy"><a-option value="BestEffortFIFO">BestEffortFIFO</a-option><a-option value="StrictFIFO">StrictFIFO</a-option></a-select></a-form-item>
                <a-form-item label="资源配额" extra="JSON 数组。coveredResources 中的每项必须有非零配额，例如 [{&quot;coveredResources&quot;:[&quot;pods&quot;],&quot;resources&quot;:[{&quot;pods&quot;:&quot;3&quot;}]}]"><a-textarea v-model="form.resources" :auto-size="{minRows:3,maxRows:8}" /></a-form-item>
                <a-form-item label="节点标签" extra="JSON 对象，例如 {&quot;node-type&quot;:&quot;cpu&quot;}"><a-textarea v-model="form.nodeLabels" :auto-size="{minRows:2,maxRows:5}" /></a-form-item>
                <a-form-item label="容忍污点" extra="JSON 数组，例如 [{&quot;key&quot;:&quot;dedicated&quot;,&quot;operator&quot;:&quot;Exists&quot;,&quot;effect&quot;:&quot;NoSchedule&quot;}]"><a-textarea v-model="form.tolerations" :auto-size="{minRows:2,maxRows:5}" /></a-form-item>
            </a-form>
        </a-drawer>
    </div>
</template>

<script>
import {k8sproxy} from '@/utils/api';
import {useNamespaceStore} from '@/store';
import {getPermission} from '@/utils/auth';
import cronjobList from './cronjob.vue';

export default {
    components:{cronjobList},
    data(){return {namespaceActive:'',permission:[],groups:[],selected:'',form:{show:false,exists:false,name:'',strategy:'BestEffortFIFO',resources:'[]',nodeLabels:'{}',tolerations:'[]'}}},
    computed:{currentGroup(){return this.groups.find(item=>item.metadata.name===this.selected)}},
    created(){this.namespaceActive=useNamespaceStore().namespace;this.permission=getPermission()||[];this.getGroups();},
    methods:{
        getGroups(){return k8sproxy.get(`/apis/w7panel.com/v1alpha1/namespaces/${this.namespaceActive}/jobgroups`).then(res=>{this.groups=res?.data?.items||[]})},
        openGroup(name){this.selected=name},
        formatResources(item){return Object.entries(item.used||{}).map(([name,value])=>`${name}: ${value} 已用 / ${item.remaining?.[name]||0} 剩余`).join('，')},
        editGroup(group){
            this.form={show:true,exists:Boolean(group),name:group?.metadata?.name||'',strategy:group?.spec?.queueingStrategy||'BestEffortFIFO',resources:JSON.stringify(group?.spec?.resourceGroups||[],null,2),nodeLabels:JSON.stringify(group?.spec?.nodeLabels||{},null,2),tolerations:JSON.stringify(group?.spec?.tolerations||[],null,2)};
        },
        async saveGroup(){
            let resources,nodeLabels,tolerations;
            try {resources=JSON.parse(this.form.resources);nodeLabels=JSON.parse(this.form.nodeLabels);tolerations=JSON.parse(this.form.tolerations)} catch {this.$message.error('配置必须是有效 JSON');return}
            if(!this.form.name || !Array.isArray(resources) || !Array.isArray(tolerations) || !nodeLabels || Array.isArray(nodeLabels)){this.$message.error('分组名称或配置格式不正确');return}
            const path=`/apis/w7panel.com/v1alpha1/namespaces/${this.namespaceActive}/jobgroups`;
            const old=this.groups.find(item=>item.metadata.name===this.form.name);
            const group=old||{apiVersion:'w7panel.com/v1alpha1',kind:'JobGroup',metadata:{name:this.form.name,namespace:this.namespaceActive},spec:{}};
            group.spec={...group.spec,queueingStrategy:this.form.strategy,resourceGroups:resources,nodeLabels,tolerations};
            await (old?k8sproxy.put(`${path}/${this.form.name}`,group):k8sproxy.post(path,group));
            this.form.show=false;this.$message.success('系统配置已保存');await this.getGroups();
        },
        deleteGroup(group){k8sproxy.delete(`/apis/w7panel.com/v1alpha1/namespaces/${this.namespaceActive}/jobgroups/${group.metadata.name}`).then(()=>this.getGroups())},
    },
}
</script>
