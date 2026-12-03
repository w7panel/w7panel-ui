<template>
    <div class="padding-20 jobgroups-page">
        <route-breadcrumb />
        <div class="page-heading">
            <div><h2>任务分组</h2><p>按配额安排任务，查看资源占用和排队方式。</p></div>
            <a-button v-if="!selectedName && permission.includes('app/jobgroups/add')" type="primary" @click="editGroup()"><template #icon><icon-plus /></template>新增分组</a-button>
        </div>

        <div v-if="!selectedName" class="bg-white padding-20">
            <div class="section-heading"><strong>全部分组 <span class="count">{{groups.length}}</span></strong><a-link @click="getGroups">刷新</a-link></div>
            <a-table :data="groups" :loading="loading" :pagination="false" :bordered="false" :row-key="item=>item.metadata.name">
                <template #columns>
                    <a-table-column title="分组"><template #cell="{record}"><a-link @click="openGroup(record.metadata.name)">{{record.metadata.name}}</a-link></template></a-table-column>
                    <a-table-column title="排队方式"><template #cell="{record}">{{strategyLabel(record.spec.queueingStrategy)}}</template></a-table-column>
                    <a-table-column title="配额与占用"><template #cell="{record}"><div v-for="(item,index) in quotaRows(record)" :key="index" class="quota-line">{{item.name}}：<strong>{{item.used}}</strong> / {{item.limit}}</div><span v-if="!quotaRows(record).length" class="muted">未设置配额</span></template></a-table-column>
                    <a-table-column title="关联任务"><template #cell="{record}">{{record.status?.items?.length || 0}}</template></a-table-column>
                    <a-table-column title="操作" :width="170"><template #cell="{record}">
                        <a-link @click="openGroup(record.metadata.name)">查看</a-link>
                        <a-link v-if="permission.includes('app/jobgroups/edit') && record.metadata.name !== 'image-build'" class="ml-10" @click="editGroup(record)">配置</a-link>
                        <a-popconfirm v-if="permission.includes('app/jobgroups/delete') && record.metadata.name !== 'image-build'" content="删除前请先移除关联任务。确定删除分组吗？" @ok="deleteGroup(record)"><a-link class="ml-10" status="danger">删除</a-link></a-popconfirm>
                    </template></a-table-column>
                </template>
            </a-table>
        </div>

        <template v-else>
            <a-link @click="selectedName=''">← 返回分组列表</a-link>
            <div class="bg-white padding-20 mt-20">
                <div class="section-heading"><div><strong>{{selectedName}}</strong><span class="muted ml-10">{{strategyLabel(currentGroup?.spec?.queueingStrategy)}}</span></div><a-button v-if="permission.includes('app/jobgroups/edit') && selectedName !== 'image-build' && currentGroup" @click="editGroup(currentGroup)">系统配置</a-button></div>
                <div class="config-grid">
                    <div class="config-block"><span class="muted">资源配额</span><div v-for="(item,index) in quotaRows(currentGroup)" :key="index" class="quota-line">{{item.name}}：{{item.used}} 已用 / {{item.limit}} 总量</div><div v-if="!quotaRows(currentGroup).length">未设置</div></div>
                    <div class="config-block"><span class="muted">指定节点</span><div>{{labelText(currentGroup?.spec?.nodeLabels)}}</div></div>
                    <div class="config-block"><span class="muted">容忍污点</span><div>{{currentGroup?.spec?.tolerations?.length || 0}} 条</div></div>
                </div>
            </div>
            <div class="bg-white padding-20 mt-20">
                <div class="section-heading"><strong>关联任务 <span class="count">{{tasks.length}}</span></strong><a-link @click="loadTasks">刷新</a-link></div>
                <a-table :data="tasks" :loading="tasksLoading" :pagination="false" :bordered="false" row-key="key">
                    <template #columns>
                        <a-table-column title="任务名称" data-index="name" />
                        <a-table-column title="类型" data-index="kind" :width="130" />
                        <a-table-column title="状态" data-index="status" :width="130" />
                        <a-table-column title="创建时间" data-index="created" :width="190" />
                    </template>
                </a-table>
            </div>
        </template>

        <a-drawer :visible="form.show" :title="form.exists ? '系统配置' : '新增任务分组'" :width="720" @ok="saveGroup" @cancel="form.show=false">
            <a-form :model="form" auto-label-width>
                <a-form-item label="分组名称"><a-input v-model="form.name" :disabled="form.exists" placeholder="例如 batch-cpu" /></a-form-item>
                <a-form-item label="排队方式"><a-select v-model="form.strategy"><a-option value="BestEffortFIFO">尽力先进先出（后续任务可越过等待任务）</a-option><a-option value="StrictFIFO">严格先进先出（按顺序等待）</a-option></a-select></a-form-item>
                <a-form-item label="资源配额" extra="填写 resourceGroups JSON 数组；可使用 cpu、memory、pods 或 GPU 等资源名。"><a-textarea v-model="form.resources" :auto-size="{minRows:5,maxRows:12}" /></a-form-item>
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

export default {
    data(){return {namespaceActive:'',permission:[],groups:[],selectedName:'',tasks:[],loading:false,tasksLoading:false,form:{show:false,exists:false,name:'',strategy:'BestEffortFIFO',resources:'[]',nodeLabels:'{}',tolerations:'[]'}}},
    computed:{currentGroup(){return this.groups.find(item=>item.metadata.name===this.selectedName)}},
    created(){this.namespaceActive=useNamespaceStore().namespace;this.permission=getPermission()||[];this.getGroups()},
    methods:{
        strategyLabel(value){return value==='StrictFIFO'?'严格先进先出':'尽力先进先出'},
        labelText(labels){return Object.entries(labels||{}).map(([key,value])=>key+'='+value).join('，')||'未指定'},
        quotaRows(group){
            return (group?.spec?.resourceGroups||[]).flatMap((rule,index)=>(rule.coveredResources||[]).map(name=>({
                name,limit:(rule.resources||[]).find(values=>values[name]!==undefined)?.[name]??'—',
                used:group?.status?.resources?.[index]?.used?.[name]??'0',
            })));
        },
        async getGroups(){
            this.loading=true;
            try{const res=await k8sproxy.get('/apis/w7panel.com/v1alpha1/namespaces/'+this.namespaceActive+'/jobgroups');this.groups=res?.data?.items||[]}
            finally{this.loading=false}
        },
        async openGroup(name){this.selectedName=name;await this.loadTasks()},
        async loadTasks(){
            this.tasksLoading=true;
            try{
                const base='/apis/batch/v1/namespaces/'+this.namespaceActive;
                const [jobs,crons]=await Promise.all([k8sproxy.get(base+'/jobs'),k8sproxy.get(base+'/cronjobs')]);
                this.tasks=[...this.taskRows(jobs?.data?.items||[],'Job'),...this.taskRows(crons?.data?.items||[],'CronJob')];
            }finally{this.tasksLoading=false}
        },
        taskRows(items,kind){
            return items.filter(item=>item.metadata?.annotations?.['w7panel.com/jobgroup']===this.selectedName).map(item=>({
                key:kind+'/'+item.metadata.name,name:item.metadata.name,kind:kind==='Job'?'单次任务':'计划任务',
                status:kind==='Job'?(item.spec?.suspend?'排队中':item.status?.succeeded?'已完成':item.status?.failed?'失败':'运行中'):(item.spec?.suspend?'已暂停':'已启用'),
                created:window.formatDate(item.metadata.creationTimestamp||''),
            }));
        },
        editGroup(group){
            this.form={show:true,exists:Boolean(group),name:group?.metadata?.name||'',strategy:group?.spec?.queueingStrategy||'BestEffortFIFO',resources:JSON.stringify(group?.spec?.resourceGroups||[],null,2),nodeLabels:JSON.stringify(group?.spec?.nodeLabels||{},null,2),tolerations:JSON.stringify(group?.spec?.tolerations||[],null,2)};
        },
        async saveGroup(){
            let resourceGroups,nodeLabels,tolerations;
            try{resourceGroups=JSON.parse(this.form.resources);nodeLabels=JSON.parse(this.form.nodeLabels);tolerations=JSON.parse(this.form.tolerations)}catch{this.$message.error('配置必须是有效 JSON');return}
            if(!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(this.form.name)||this.form.name.length>63||!Array.isArray(resourceGroups)||!Array.isArray(tolerations)||!nodeLabels||typeof nodeLabels!=='object'||Array.isArray(nodeLabels)){
                this.$message.error('请检查分组名称和配置格式');return;
            }
            const path='/apis/w7panel.com/v1alpha1/namespaces/'+this.namespaceActive+'/jobgroups';
            const old=this.groups.find(item=>item.metadata.name===this.form.name);
            const group=old?JSON.parse(JSON.stringify(old)):{apiVersion:'w7panel.com/v1alpha1',kind:'JobGroup',metadata:{name:this.form.name,namespace:this.namespaceActive},spec:{}};
            group.spec={...group.spec,queueingStrategy:this.form.strategy,resourceGroups,nodeLabels,tolerations};
            await (old?k8sproxy.put(path+'/'+this.form.name,group):k8sproxy.post(path,group));
            this.form.show=false;this.$message.success('系统配置已保存');await this.getGroups();
        },
        async deleteGroup(group){await k8sproxy.delete('/apis/w7panel.com/v1alpha1/namespaces/'+this.namespaceActive+'/jobgroups/'+group.metadata.name);await this.getGroups()},
    },
}
</script>

<style scoped>
.jobgroups-page{max-width:1440px;margin:0 auto}
.page-heading,.section-heading{display:flex;align-items:center;justify-content:space-between;gap:16px}
.page-heading{margin:18px 0 22px}
.page-heading h2{font-size:24px;line-height:1.3;margin:0 0 6px;color:var(--color-text-1)}
.page-heading p,.muted{color:var(--color-text-3)}
.page-heading p{margin:0}
.section-heading{margin-bottom:16px;font-size:16px}
.count{font-size:13px;color:var(--color-text-3);font-weight:400;margin-left:4px}
.quota-line+.quota-line{margin-top:5px}
.config-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.config-block{padding:14px;background:var(--color-fill-2);border-radius:6px;line-height:1.9;overflow-wrap:anywhere}
.config-block>.muted{display:block;font-size:12px;margin-bottom:4px}
@media(max-width:800px){.config-grid{grid-template-columns:1fr}.page-heading{align-items:flex-start;flex-direction:column}}
</style>
