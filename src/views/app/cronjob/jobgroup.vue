<template>
    <div class="padding-20">
        <route-breadcrumb />
        <div v-if="!selectedName && permission.includes('app/jobgroups/add')" class="mb-20">
            <a-button type="primary" @click="editGroup()"><template #icon><icon-plus /></template>新增分组</a-button>
        </div>

        <div v-if="!selectedName" class="bg-white padding-20">
            <div class="section-heading"><strong>全部分组 <span class="count">{{groups.length}}</span></strong><a-link @click="getGroups">刷新</a-link></div>
            <a-table :data="groups" :loading="loading" :pagination="false" :bordered="false" :row-key="item=>item.metadata.name">
                <template #columns>
                    <a-table-column title="分组"><template #cell="{record}"><a-link @click="openGroup(record.metadata.name)">{{record.metadata.name}}</a-link></template></a-table-column>
                    <a-table-column title="排队方式"><template #cell="{record}">{{strategyLabel(record.spec.queueingStrategy)}}</template></a-table-column>
                    <a-table-column title="配额与占用"><template #cell="{record}"><div v-for="(item,index) in quotaRows(record)" :key="index" class="quota-line">{{item.name}}：<strong>{{item.used}}</strong> / {{item.limit}}</div><span v-if="!quotaRows(record).length" class="muted">未设置配额</span></template></a-table-column>
                    <a-table-column title="关联任务"><template #cell="{record}">{{record.status?.items?.length || 0}}</template></a-table-column>
                    <a-table-column title="操作" :width="300"><template #cell="{record}">
                        <a-link @click="openGroup(record.metadata.name)">查看</a-link>
                        <a-link class="ml-10" @click="openYaml(record.metadata.name)">查看 YAML</a-link>
                        <a-link v-if="permission.includes('app/jobgroups/edit') && record.metadata.name !== 'image-build'" class="ml-10" @click="editGroup(record)">配置</a-link>
                        <a-popconfirm v-if="permission.includes('app/jobgroups/delete') && record.metadata.name !== 'image-build'" content="删除前请先移除关联任务。确定删除分组吗？" @ok="deleteGroup(record)"><a-link class="ml-10" status="danger">删除</a-link></a-popconfirm>
                    </template></a-table-column>
                </template>
            </a-table>
        </div>

        <template v-else>
            <a-link @click="selectedName=''">← 返回分组列表</a-link>
            <div class="bg-white padding-20 mt-20">
                <div class="section-heading"><div><strong>{{selectedName}}</strong><span class="muted ml-10">{{strategyLabel(currentGroup?.spec?.queueingStrategy)}}</span></div><div><a-button @click="openYaml(selectedName)">查看 YAML</a-button><a-button v-if="permission.includes('app/jobgroups/edit') && selectedName !== 'image-build' && currentGroup" class="ml-10" @click="editGroup(currentGroup)">系统配置</a-button></div></div>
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
                <a-form-item label="资源配额">
                    <div class="field-list">
                        <div v-for="(group,groupIndex) in form.resources" :key="groupIndex" class="rule-card">
                            <div class="rule-heading"><strong>配额规则 {{groupIndex+1}}</strong><a-link status="danger" @click="form.resources.splice(groupIndex,1)">删除规则</a-link></div>
                            <div v-for="(values,mapIndex) in group.resources" :key="mapIndex" class="quota-map">
                                <div v-if="group.resources.length>1" class="rule-heading"><span class="muted">配额集合 {{mapIndex+1}}</span><a-link status="danger" @click="group.resources.splice(mapIndex,1)">删除集合</a-link></div>
                                <div v-for="(row,index) in values" :key="index" class="entry-row">
                                    <a-input v-model="row.name" placeholder="资源名，如 cpu、memory、pods" />
                                    <a-input v-model="row.quantity" placeholder="数量，如 2、4Gi" />
                                    <a-checkbox v-model="row.covered">限制</a-checkbox>
                                    <a-link status="danger" @click="values.splice(index,1)">删除</a-link>
                                </div>
                                <a-link @click="values.push({name:'',quantity:'',covered:true})">＋ 添加资源</a-link>
                            </div>
                            <a-link @click="group.resources.push([{name:'',quantity:'',covered:true}])">＋ 添加配额集合</a-link>
                        </div>
                        <a-button @click="form.resources.push({resources:[[{name:'pods',quantity:'',covered:true}]]})">＋ 添加配额规则</a-button>
                        <div class="field-hint">勾选“限制”的资源会作为任务必填资源参与配额判断；数量支持 2、500m、4Gi 等 Kubernetes 格式。</div>
                    </div>
                </a-form-item>
                <a-form-item label="节点标签">
                    <div class="field-list">
                        <div v-for="(label,index) in form.nodeLabels" :key="index" class="entry-row two-fields">
                            <a-input v-model="label.key" placeholder="标签键，如 node-type" />
                            <a-input v-model="label.value" placeholder="标签值，如 cpu" />
                            <a-link status="danger" @click="form.nodeLabels.splice(index,1)">删除</a-link>
                        </div>
                        <a-button @click="form.nodeLabels.push({key:'',value:''})">＋ 添加节点标签</a-button>
                        <div class="field-hint">仅调度到同时匹配全部标签的节点；留空则不限制节点。</div>
                    </div>
                </a-form-item>
                <a-form-item label="容忍污点">
                    <div class="field-list">
                        <div v-for="(item,index) in form.tolerations" :key="index" class="rule-card">
                            <div class="rule-heading"><strong>污点 {{index+1}}</strong><a-link status="danger" @click="form.tolerations.splice(index,1)">删除</a-link></div>
                            <div class="entry-row toleration-row">
                                <a-input v-model="item.key" placeholder="污点键，如 dedicated" />
                                <a-select v-model="item.operator" placeholder="匹配方式"><a-option value="Equal">等于</a-option><a-option value="Exists">存在</a-option><a-option value="Lt">小于</a-option><a-option value="Gt">大于</a-option></a-select>
                                <a-input v-model="item.value" :disabled="item.operator==='Exists'" placeholder="污点值" />
                            </div>
                            <div class="entry-row two-fields">
                                <a-select v-model="item.effect" placeholder="所有效果"><a-option value="">所有效果</a-option><a-option value="NoSchedule">禁止调度</a-option><a-option value="PreferNoSchedule">尽量不调度</a-option><a-option value="NoExecute">驱逐</a-option></a-select>
                                <a-input-number v-model="item.tolerationSeconds" :min="0" :precision="0" :disabled="item.effect!=='NoExecute'" placeholder="容忍秒数（空为永久）" />
                            </div>
                        </div>
                        <a-button @click="form.tolerations.push({key:'',operator:'Equal',value:'',effect:''})">＋ 添加容忍污点</a-button>
                        <div class="field-hint">“存在”无需填写污点值；“驱逐”可设置容忍秒数。</div>
                    </div>
                </a-form-item>
            </a-form>
        </a-drawer>
        <yaml-drawer :show="yamlData.show" :title="yamlData.title" :data="yamlData.data" :disabled="true" :nofooter="true" @cancel="yamlData.show=false" />
    </div>
</template>

<script>
import {k8sproxy} from '@/utils/api';
import yamlDrawer from '@/components/yaml-drawer.vue';
import {useNamespaceStore} from '@/store';
import {getPermission} from '@/utils/auth';

export default {
    components:{yamlDrawer},
    data(){return {namespaceActive:'',permission:[],groups:[],selectedName:'',tasks:[],loading:false,tasksLoading:false,yamlData:{show:false,title:'',data:{}},form:{show:false,exists:false,name:'',strategy:'BestEffortFIFO',resources:[],nodeLabels:[],tolerations:[]}}},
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
        async openYaml(name){
            const res=await k8sproxy.get('/apis/w7panel.com/v1alpha1/namespaces/'+this.namespaceActive+'/jobgroups/'+name);
            this.yamlData={show:true,title:name+' YAML',data:res.data};
        },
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
            this.form={show:true,exists:Boolean(group),name:group?.metadata?.name||'',strategy:group?.spec?.queueingStrategy||'BestEffortFIFO',resources:(group?.spec?.resourceGroups||[]).map(rule=>({resources:(rule.resources||[]).map(values=>Object.entries(values).map(([name,quantity])=>({name,quantity:String(quantity),covered:rule.coveredResources?.includes(name)||false})))})),nodeLabels:Object.entries(group?.spec?.nodeLabels||{}).map(([key,value])=>({key,value})),tolerations:(group?.spec?.tolerations||[]).map(item=>({...item}))};
        },
        async saveGroup(){
            const resourceGroups=this.form.resources.map(group=>({coveredResources:group.resources.flatMap(rows=>rows.filter(row=>row.covered).map(row=>row.name.trim())),resources:group.resources.map(rows=>Object.fromEntries(rows.map(row=>[row.name.trim(),String(row.quantity??'').trim()])))}));
            const nodeLabels=Object.fromEntries(this.form.nodeLabels.map(item=>[item.key.trim(),item.value.trim()]));
            const tolerations=this.form.tolerations.map(item=>{const value={...item,key:item.key?.trim()||''};if(item.operator==='Exists')delete value.value;else if(item.value!=null)value.value=item.value.trim();return value});
            const quantity=/^(\+|-)?(([0-9]+(\.[0-9]*)?)|(\.[0-9]+))(([KMGTPE]i)|[numkMGTPE]|([eE](\+|-)?([0-9]+(\.[0-9]*)?|\.[0-9]+)))?$/;
            if(!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(this.form.name)||this.form.name.length>63){this.$message.error('请填写有效的分组名称');return}
            if(this.form.resources.some(group=>!group.resources.length||group.resources.some(rows=>!rows.length||rows.some(row=>!row.name.trim()||!quantity.test(String(row.quantity))||Number.parseFloat(row.quantity)<=0))||!group.resources.some(rows=>rows.some(row=>row.covered))||new Set(group.resources.flatMap(rows=>rows.map(row=>row.name.trim()))).size!==group.resources.reduce((sum,rows)=>sum+rows.length,0))){this.$message.error('请检查资源配额：每条规则需要至少一项已勾选的正数配额，资源名不能重复');return}
            if(this.form.nodeLabels.some(item=>!item.key.trim())||Object.keys(nodeLabels).length!==this.form.nodeLabels.length){this.$message.error('节点标签键不能为空或重复');return}
            if(tolerations.some(item=>!['','Equal','Exists','Lt','Gt'].includes(item.operator||'')||!['','NoSchedule','PreferNoSchedule','NoExecute'].includes(item.effect||'')||(!item.key&&item.operator!=='Exists')||(item.tolerationSeconds!=null&&(!Number.isInteger(item.tolerationSeconds)||item.tolerationSeconds<0)))){this.$message.error('请检查容忍污点的键、匹配方式和容忍秒数');return}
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
.section-heading{display:flex;align-items:center;justify-content:space-between;gap:16px}
.muted{color:var(--color-text-3)}
.section-heading{margin-bottom:16px;font-size:16px}
.count{font-size:13px;color:var(--color-text-3);font-weight:400;margin-left:4px}
.quota-line+.quota-line{margin-top:5px}
.config-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.config-block{padding:14px;background:var(--color-fill-2);border-radius:6px;line-height:1.9;overflow-wrap:anywhere}
.config-block>.muted{display:block;font-size:12px;margin-bottom:4px}
.field-list{width:100%;display:flex;flex-direction:column;align-items:flex-start;gap:10px}
.rule-card{width:100%;padding:12px;background:var(--color-fill-2);border-radius:6px}
.rule-heading{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}
.quota-map{margin-bottom:10px}
.entry-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto auto;gap:8px;align-items:center;margin-bottom:8px;width:100%}
.entry-row.two-fields{grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto}
.entry-row.toleration-row{grid-template-columns:minmax(0,1fr) 120px minmax(0,1fr)}
.field-hint{font-size:12px;color:var(--color-text-3)}
@media(max-width:800px){.config-grid{grid-template-columns:1fr}}
@media(max-width:600px){.entry-row,.entry-row.two-fields,.entry-row.toleration-row{grid-template-columns:1fr 1fr}.entry-row>.arco-input:first-child{grid-column:1/-1}}
</style>
