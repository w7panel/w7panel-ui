const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {groupPath,getAppGroupApi} = require('../src/utils/appgroup.ts');
const source = fs.readFileSync(path.join(__dirname,'../src/components/store-install.vue'),'utf8');
const method = source.slice(source.indexOf('        async getStatus(name){'),source.indexOf('        async getStatusApp(){')).trim().replace(/,$/,'');
function setup(installation,group){
 const calls=[];let polls=0;
 const getStatus=vm.runInNewContext('({'+method+'}).getStatus',{groupPath,getAppGroupApi,
  clearTimeout(){},setTimeout(){polls++;return 1},
  k8sproxy:{async get(url){calls.push(url);const data=url.startsWith('/apis/addon.w7panel.com/')?installation:group;if(data instanceof Error)throw data;return {data}}},
 });
 const state={namespaceActive:'tenant',installationName:'requested',complete:{items:[]},is_component:true,identifie:'site',setAppManifestType(){},async getStatusApp(){},$emit(){}};
 return {state,calls,get polls(){return polls},run:()=>getStatus.call(state,'requested')};
}
const missing=()=>Object.assign(new Error('missing'),{response:{status:404}});
const readyGroup={spec:{install:{isHelm:true}},status:{install:{phase:'deployed',items:[]}}};
test('waits for AppGroup creation after persisting Install',async()=>{
 const ctx=setup({metadata:{generation:1},status:{phase:'Pending'}},missing());await ctx.run();
 assert.equal(ctx.state.complete.status,3);assert.equal(ctx.polls,1);
});
test('shows blocked authorization message while observing lifecycle and deployment details',async()=>{
 const ctx=setup({metadata:{generation:2},status:{observedGeneration:2,phase:'Blocked',message:'购买账号授权不可用'}},readyGroup);await ctx.run();
 assert.equal(ctx.state.complete.status,3);assert.equal(ctx.state.complete.message,'购买账号授权不可用');assert.equal(ctx.calls.length,2);assert.equal(ctx.polls,1);
});
test('old Ready status cannot complete a newly submitted generation',async()=>{
 const ctx=setup({metadata:{generation:2},status:{observedGeneration:1,phase:'Ready'}},readyGroup);await ctx.run();
 assert.equal(ctx.state.complete.status,3);assert.equal(ctx.polls,1);
});
test('uses resolved AppGroup name for singleton or market installation',async()=>{
 const ctx=setup({metadata:{generation:2},status:{observedGeneration:2,phase:'Ready',appGroup:{namespace:'tenant',name:'tenant.actual-site',releaseName:'actual-site'}}},readyGroup);await ctx.run();
 assert.ok(ctx.calls[1].endsWith('/appgroups/tenant.actual-site'));assert.equal(ctx.state.releaseName,'actual-site');assert.equal(ctx.state.isHelm,true);assert.equal(ctx.state.complete.status,1);assert.equal(ctx.polls,0);
});
test('reports deleted declaration instead of waiting forever for AppGroup',async()=>{
 const ctx=setup(missing(),missing());await ctx.run();assert.equal(ctx.state.complete.status,2);assert.equal(ctx.state.complete.message,'安装记录已删除');assert.equal(ctx.polls,0);
});

test('AppGroup failure does not override current Addon Installing phase',async()=>{
 const ctx=setup({metadata:{generation:2},status:{observedGeneration:2,phase:'Installing'}},{status:{install:{phase:'failed',items:[]}}});await ctx.run();
 assert.equal(ctx.state.complete.status,3);assert.equal(ctx.polls,1);
});
test('Addon failure still loads AppGroup deployment details',async()=>{
 const ctx=setup({metadata:{generation:2},status:{observedGeneration:2,phase:'Failed',message:'执行失败'}},readyGroup);let details=0;ctx.state.getStatusApp=async()=>{details++};await ctx.run();
 assert.equal(ctx.state.complete.status,2);assert.equal(details,1);assert.equal(ctx.polls,1);
});
test('Addon Ready remains successful when a cleaned deployment Job has unknown state',async()=>{
 const ctx=setup({metadata:{generation:2},status:{observedGeneration:2,phase:'Ready'}},{status:{install:{phase:'unknown',items:[]}}});await ctx.run();
 assert.equal(ctx.state.complete.status,1);assert.equal(ctx.polls,0);
});
test('opening AppGroup deployment details discovers its BootstrapInstall declaration',async()=>{
 const ref={resource:'bootstrapinstalls',name:'preinstalled',uid:'source-uid'};
 const group={...readyGroup,metadata:{annotations:{'w7panel.com/addon-record':JSON.stringify(ref)}}};
 const ctx=setup({metadata:{generation:1,uid:'source-uid'},status:{observedGeneration:1,phase:'Failed',message:'预装失败'}},group);ctx.state.installationName='';await ctx.run();
 assert.equal(ctx.state.installationReference.resource,'bootstrapinstalls');assert.ok(ctx.calls[1].endsWith('/v1alpha1/bootstrapinstalls/preinstalled'));assert.ok(!ctx.calls[1].includes('/namespaces/'));assert.equal(ctx.state.complete.status,2);
});
test('manual AppGroup deployment details retain their own deployment status',async()=>{
 const ctx=setup(null,readyGroup);ctx.state.installationName='';await ctx.run();assert.equal(ctx.calls.length,1);assert.equal(ctx.state.complete.status,1);
});
test('deployment details use the source annotation and reject a foreign namespace',async()=>{
 const ref={resource:'installs',namespace:'tenant',name:'requested-name',uid:'source-uid'};
 const group={...readyGroup,metadata:{annotations:{'w7panel.com/addon-record':JSON.stringify(ref)}}};
 const ctx=setup({metadata:{generation:1,uid:ref.uid},status:{observedGeneration:1,phase:'Ready'}},group);
 ctx.state.installationName='';await ctx.run();
 assert.ok(ctx.calls[1].endsWith('/namespaces/tenant/installs/requested-name'));assert.equal(ctx.state.complete.status,1);
 group.metadata.annotations['w7panel.com/addon-record']=JSON.stringify({...ref,namespace:'another'});
 const foreign=setup(null,group);foreign.state.installationName='';await foreign.run();
 assert.equal(foreign.calls.length,1);assert.equal(foreign.state.complete.message,'应用的 Addon 来源记录无效');
});
test('updates wait for the current generation and matching AppGroup install ID before loading logs',async()=>{
 const record={metadata:{generation:2},status:{observedGeneration:1,phase:'Ready',installId:'old'}};
 const group={metadata:{annotations:{'w7panel.com/install-id':'old'}},status:{install:{items:[{identifie:'site',resources:[{kind:'Job',name:'installer'}]}]}}};
 const ctx=setup(record,group);
 let reads=0;ctx.state.getStatusApp=async()=>{reads++};
 ctx.state.complete={activeKey:'site',installId:'old',items:[{identifie:'site',resources:[{kind:'Job',name:'installer',log:'old log'}]}]};
 ctx.state.logs={show:true};
 await ctx.run();
 assert.equal(reads,0);assert.equal(ctx.state.complete.items.length,0);assert.equal(ctx.state.logs.show,false);
 Object.assign(record.status,{observedGeneration:2,phase:'Installing',installId:'new'});
 await ctx.run();assert.equal(reads,0);assert.equal(ctx.polls,2);
 group.metadata.annotations['w7panel.com/install-id']='new';
 await ctx.run();assert.equal(reads,1);assert.equal(ctx.state.complete.items[0].resources[0].log,undefined);
 ctx.state.complete.items[0].resources[0].log='current log';
 record.status.installId='retry';group.metadata.annotations['w7panel.com/install-id']='retry';
 await ctx.run();assert.equal(reads,2);assert.equal(ctx.state.complete.items[0].resources[0].log,undefined);
});
test('a failed update keeps the error but never reads an older Job',async()=>{
 const ctx=setup({metadata:{generation:2},status:{observedGeneration:2,phase:'Failed',message:'提交失败',installId:'new'}},
 {metadata:{annotations:{'w7panel.com/install-id':'old'}},status:{install:{items:[{identifie:'old'}]}}});
 let reads=0;ctx.state.getStatusApp=async()=>{reads++};await ctx.run();
 assert.equal(reads,0);assert.equal(ctx.state.complete.status,2);assert.equal(ctx.state.complete.message,'提交失败');
});
test('submission ignores a consistent but stale Install and AppGroup, then follows the new deployment without parsing Job names',async()=>{
 const record={metadata:{generation:2},status:{observedGeneration:2,phase:'Ready',installId:'old'}};
 const old={kind:'Job',name:'legacy',phase:'deployed'};
 const group={metadata:{annotations:{'w7panel.com/install-id':'old'}},status:{install:{items:[{identifie:'site',resources:[old]}]}}};
 const ctx=setup(record,group);
 Object.assign(ctx.state.complete,{previousGeneration:2,previousId:'old',previousJobs:['legacy']});
 const reads=[];
 ctx.state.getStatusApp=async()=>{reads.push(...ctx.state.complete.items.flatMap(item=>item.resources.map(job=>job.name)))};
 await ctx.run();
 assert.equal(ctx.state.complete.status,3);
 assert.equal(ctx.state.complete.items.length,0);
 assert.deepEqual(reads,[]);
 assert.equal(ctx.polls,1);
 record.metadata.generation=3;
 Object.assign(record.status,{observedGeneration:3,phase:'Installing'});
 await ctx.run();
 assert.deepEqual(reads,[]);
 record.status.installId='current';
 await ctx.run();
 assert.deepEqual(reads,[]);
 group.metadata.annotations['w7panel.com/install-id']='current';
 await ctx.run();
 assert.deepEqual(reads,[]);
 group.status.install.items[0].resources=[old,{kind:'Job',name:'custom-job',phase:'deploying'}];
 await ctx.run();
 assert.deepEqual(reads,['custom-job']);
 record.status.phase='Ready';
 await ctx.run();
 assert.equal(ctx.state.complete.status,1);
 assert.deepEqual(reads,['custom-job','custom-job']);
});
test('an automatic retry follows a new execution only for this submission',async()=>{
 const record={metadata:{generation:3},status:{observedGeneration:3,phase:'Installing',installId:'retry',retryCount:1}};
 const group={metadata:{annotations:{'w7panel.com/install-id':'retry'}},status:{install:{items:[{identifie:'site'}]}}};
 const ctx=setup(record,group);
 Object.assign(ctx.state.complete,{previousGeneration:2,previousId:'old',previousJobs:['legacy']});
 await ctx.run();
 assert.equal(ctx.state.complete.installId,'retry');
 record.metadata.generation=4;
 await ctx.run();
 assert.equal(ctx.state.complete.status,3);
 assert.equal(ctx.state.complete.items.length,0);
 assert.equal(ctx.polls,2);
});
test('update snapshots the actual source before PUT and uses the unchanged backend response',async()=>{
 const fn=source.slice(source.indexOf('        async previousDeployment('),source.indexOf('        // 安装状态\n        async getStatus('));
 let query;
 const calls=[];
 const group={metadata:{annotations:{'w7panel.com/install-id':'old','w7panel.com/addon-record':JSON.stringify({resource:'installs',name:'record',namespace:'tenant'})}},
  status:{install:{items:[{resources:[{name:'previous-job',kind:'Job'}]}]}}};
 const state=vm.runInNewContext('({'+fn+'})',{groupPath,
  k8sproxy:{async get(url){calls.push(url);return {data:url.endsWith('/appgroups/tenant.site')?group:{metadata:{generation:5},status:{installId:'old'}}}}},
  panelApi:{async put(url){calls.push(url);return {data:{releaseName:'site',installationName:'record',namespace:'tenant'}}}},
 });
 Object.assign(state,{crdNotice:{upgrade:true},$route:{query:{}},$router:{async push(route){query=route.query}},getStatus(){}});
 await state.submitInstall({releaseName:'site',namespace:'tenant'});
 assert.ok(calls[0].endsWith('/appgroups/tenant.site'));
 assert.ok(calls[1].endsWith('/namespaces/tenant/installs/record'));
 assert.equal(calls[2],'/zpk/install');
 assert.equal(query.previousInstallId,'old');
 assert.equal(query.previousGeneration,5);
 assert.equal(state.complete.previousId,'old');
 assert.equal(state.complete.previousJobs[0],'previous-job');
 assert.equal(state.complete.status,3);
});
test('a terminal result with the old ID cannot flash success, but a submission error remains visible',async()=>{
 const record={metadata:{generation:3},status:{observedGeneration:3,phase:'Ready',installId:'old',reason:'ConfigurationChanged'}};
 const ctx=setup(record,readyGroup);
 Object.assign(ctx.state.complete,{previousGeneration:2,previousId:'old'});
 await ctx.run();
 assert.equal(ctx.state.complete.status,3);
 assert.equal(ctx.calls.length,1);
 Object.assign(record.status,{phase:'Failed',message:'提交失败'});
 await ctx.run();
 assert.equal(ctx.state.complete.status,2);
 assert.equal(ctx.state.complete.message,'提交失败');
 assert.equal(ctx.state.complete.items.length,0);
});

test('result header shows only icons for success and failure but explains blocked and unknown states', async () => {
 const {compile, createSSRApp} = require('vue');
 const {renderToString} = require('vue/server-renderer');
 const start = source.indexOf('<icon-check-circle-fill v-if="complete.status');
 const header = source.slice(start, source.indexOf('<a-tabs v-model:active-key="complete.activeKey"', start));
 const render = compile(header.slice(0, header.lastIndexOf('</div>')), {isCustomElement: () => true});
 const show = (status, message) => renderToString(createSSRApp({render, data: () => ({complete:{status,message}})}));
 for (const [status, label] of [[1,'安装成功'],[2,'安装失败']]) {
  const html = await show(status,'控制器消息');
  assert.ok(html.includes('aria-label="'+label+'"'));
  assert.equal(html.replace(/<[^>]*>/g,'').trim(),'');
 }
 assert.match(await show(3,'购买账号授权不可用'),/购买账号授权不可用/);
 assert.match(await show(4,''),/任务结果无法确认/);
});
