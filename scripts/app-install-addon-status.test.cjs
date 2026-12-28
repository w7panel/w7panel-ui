const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {groupPath,getAppGroupApi,getAppGroupNetworkStatus,appGroupIdentity} = require('../src/utils/appgroup.ts');
const source = fs.readFileSync(path.join(__dirname,'../src/components/store-install.vue'),'utf8');
const method = source.slice(source.indexOf('        async getStatus(name){'),source.indexOf('        async getStatusApp(){')).trim().replace(/,$/,'');
function setup(installation,group){
 if(group && !(group instanceof Error)){
  group={...group,metadata:{name:'tenant.requested',labels:{'w7panel.com/namespace':'tenant'},...group.metadata}};
 }
 const calls=[];let polls=0;
 const getStatus=vm.runInNewContext('({'+method+'}).getStatus',{groupPath,getAppGroupApi,getAppGroupNetworkStatus,appGroupIdentity,
  clearTimeout(){},setTimeout(){polls++;return 1},
  k8sproxy:{async get(url){calls.push(url);const data=url.startsWith('/apis/addon.w7panel.com/')?installation:group;if(data instanceof Error)throw data;return {data}}},
 });
 const state={namespaceActive:'tenant',installationName:'requested',complete:{job:null},is_component:true,identifie:'site',setAppManifestType(){},async getStatusApp(){},$emit(){}};
 return {state,calls,get polls(){return polls},run:()=>getStatus.call(state,'tenant.requested')};
}
const missing=()=>Object.assign(new Error('missing'),{response:{status:404}});
const readyGroup={spec:{install:{isHelm:true}},status:{install:{phase:'deployed'}}};
test('installation prefers the default entry and respects an explicit domain',async()=>{
 const entry={domains:['http://alt.test'],defaultDomain:'https://shop.test'};
 for(const [network,domain,expected] of [
  [{...entry,domains:[]},'',entry.defaultDomain],
  [entry,'',entry.defaultDomain],
  [{domains:entry.domains},'',entry.domains[0]],
  [undefined,'',''],
  [entry,'https://custom.test','https://custom.test'],
 ]){
  const ctx=setup(null,{...readyGroup,status:{...readyGroup.status,network}});
  Object.assign(ctx.state,{installationName:'',is_component:false,$route:{query:{domain}},domain});
  await ctx.run();
  assert.equal(ctx.state.domain,expected);
 }
});
test('waits for AppGroup creation after persisting Install',async()=>{
 const ctx=setup({metadata:{generation:1},status:{phase:'Pending'}},missing());await ctx.run();
 assert.equal(ctx.state.complete.status,3);assert.equal(ctx.polls,1);
 assert.ok(ctx.calls[1].endsWith('/appgroups/tenant.requested'));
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
 const ctx=setup({metadata:{generation:2},status:{observedGeneration:2,phase:'Ready',appGroup:{namespace:'tenant',name:'tenant.actual-site',releaseName:'actual-site'}}},{...readyGroup,metadata:{name:'tenant.actual-site'}});await ctx.run();
 assert.ok(ctx.calls[1].endsWith('/appgroups/tenant.actual-site'));assert.equal(ctx.state.appGroup,'tenant.actual-site');assert.equal(ctx.state.releaseName,undefined);assert.equal(ctx.state.isHelm,true);assert.equal(ctx.state.complete.status,1);assert.equal(ctx.polls,0);
});
test('deployment progress never accepts another group or namespace',async()=>{
 for(const metadata of [{name:'other'},{labels:{'w7panel.com/namespace':'default'}}]){
  const ctx=setup({metadata:{generation:2},status:{observedGeneration:2,phase:'Ready'}},{...readyGroup,metadata});
  await ctx.run();
  assert.equal(ctx.state.complete.status,3);
  assert.match(ctx.state.complete.message,/不匹配/);
 }
});
test('a declaration discovered through the group cannot redirect its progress to another group',async()=>{
 const ref={resource:'installs',namespace:'tenant',name:'requested',uid:'source-uid'};
 const group={metadata:{annotations:{'w7panel.com/addon-record':JSON.stringify(ref)}},status:{install:{phase:'deployed',job:{name:'old'}}}};
 for(const appGroup of [{name:'other'},{name:'tenant.requested',namespace:'default'}]){
  const ctx=setup({metadata:{generation:1,uid:ref.uid},status:{observedGeneration:1,phase:'Ready',appGroup}},group);
  ctx.state.installationName='';
  await ctx.run();
  assert.equal(ctx.state.complete.status,3);
  assert.match(ctx.state.complete.message,/不匹配/);
  assert.equal(ctx.state.complete.job,null);
 }
});
test('reports deleted declaration instead of waiting forever for AppGroup',async()=>{
 const ctx=setup(missing(),missing());await ctx.run();assert.equal(ctx.state.complete.status,2);assert.equal(ctx.state.complete.message,'安装记录已删除');assert.equal(ctx.polls,0);
});

test('AppGroup failure does not override current Addon Installing phase',async()=>{
 const ctx=setup({metadata:{generation:2},status:{observedGeneration:2,phase:'Installing'}},{status:{install:{phase:'failed'}}});await ctx.run();
 assert.equal(ctx.state.complete.status,3);assert.equal(ctx.polls,1);
});
test('Addon failure still loads AppGroup deployment details',async()=>{
 const ctx=setup({metadata:{generation:2},status:{observedGeneration:2,phase:'Failed',message:'执行失败'}},{status:{install:{phase:'failed',job:{namespace:'default',name:'failed'}}}});let details=0;ctx.state.getStatusApp=async()=>{details++};await ctx.run();
 assert.equal(ctx.state.complete.status,2);assert.equal(details,1);assert.equal(ctx.polls,1);
});
test('Addon Ready remains successful when a cleaned deployment Job has unknown state',async()=>{
 const ctx=setup({metadata:{generation:2},status:{observedGeneration:2,phase:'Ready'}},{status:{install:{phase:'unknown'}}});await ctx.run();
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
 const group={status:{install:{id:'old',job:{namespace:'default',name:'installer'}}}};
 const ctx=setup(record,group);
 let reads=0;ctx.state.getStatusApp=async()=>{reads++};
 ctx.state.complete={installId:'old',job:{namespace:'default',name:'installer',log:'old log'}};
 ctx.state.logs={show:true};
 await ctx.run();
 assert.equal(reads,0);assert.equal(ctx.state.complete.job,null);assert.equal(ctx.state.logs.show,false);
 Object.assign(record.status,{observedGeneration:2,phase:'Installing',installId:'new'});
 await ctx.run();assert.equal(reads,0);assert.equal(ctx.polls,2);
 group.status.install.id='new';
 await ctx.run();assert.equal(reads,1);assert.equal(ctx.state.complete.job.log,undefined);
 ctx.state.complete.job.log='current log';
 record.status.installId='retry';group.status.install.id='retry';
 await ctx.run();assert.equal(reads,2);assert.equal(ctx.state.complete.job.log,undefined);
});
test('a failed update keeps the error but never reads an older Job',async()=>{
 const ctx=setup({metadata:{generation:2},status:{observedGeneration:2,phase:'Failed',message:'提交失败',installId:'new'}},
 {status:{install:{id:'old',job:{namespace:'default',name:'old'}}}});
 let reads=0;ctx.state.getStatusApp=async()=>{reads++};await ctx.run();
 assert.equal(reads,0);assert.equal(ctx.state.complete.status,2);assert.equal(ctx.state.complete.message,'提交失败');
});
test('submission ignores a consistent but stale Install and AppGroup, then follows the new deployment without parsing Job names',async()=>{
 const record={metadata:{generation:2},status:{observedGeneration:2,phase:'Ready',installId:'old'}};
 const old={name:'legacy',namespace:'tenant'};
 const group={status:{install:{id:'old',job:old}}};
 const ctx=setup(record,group);
 Object.assign(ctx.state.complete,{previousGeneration:2,previousId:'old',previousJob:{namespace:'tenant',name:'legacy'}});
 const reads=[];
 ctx.state.getStatusApp=async()=>{reads.push(ctx.state.complete.job.name)};
 await ctx.run();
 assert.equal(ctx.state.complete.status,3);
 assert.equal(ctx.state.complete.job,null);
 assert.deepEqual(reads,[]);
 assert.equal(ctx.polls,1);
 record.metadata.generation=3;
 Object.assign(record.status,{observedGeneration:3,phase:'Installing'});
 await ctx.run();
 assert.deepEqual(reads,[]);
 record.status.installId='current';
 await ctx.run();
 assert.deepEqual(reads,[]);
 group.status.install.id='current';
 await ctx.run();
 assert.deepEqual(reads,[]);
 group.status.install.job={name:'custom-job',namespace:'default'};
 await ctx.run();
 assert.deepEqual(reads,['custom-job']);
 record.status.phase='Ready';
 await ctx.run();
 assert.equal(ctx.state.complete.status,1);
 assert.deepEqual(reads,['custom-job','custom-job']);
});
test('an automatic retry follows a new execution only for this submission',async()=>{
 const record={metadata:{generation:3},status:{observedGeneration:3,phase:'Installing',installId:'retry',retryCount:1}};
 const group={status:{install:{id:'retry',job:{namespace:'default',name:'site'}}}};
 const ctx=setup(record,group);
 Object.assign(ctx.state.complete,{previousGeneration:2,previousId:'old',previousJob:{namespace:'tenant',name:'legacy'}});
 await ctx.run();
 assert.equal(ctx.state.complete.installId,'retry');
 record.metadata.generation=4;
 await ctx.run();
 assert.equal(ctx.state.complete.status,3);
 assert.equal(ctx.state.complete.job,null);
 assert.equal(ctx.polls,2);
});
test('update snapshots the actual source before PUT and uses the unchanged backend response',async()=>{
 const fn=source.slice(source.indexOf('        async previousDeployment('),source.indexOf('        // 安装状态\n        async getStatus('));
 let query;
 const calls=[];
 const record={metadata:{generation:5},status:{installId:'old'}};
 const group={metadata:{annotations:{'w7panel.com/addon-record':JSON.stringify({resource:'installs',name:'record',namespace:'tenant'})}},
  status:{install:{id:'old',job:{name:'previous-job',namespace:'default'}}}};
 const state=vm.runInNewContext('({'+fn+'})',{groupPath,getAppGroupApi,
  k8sproxy:{async get(url){calls.push(url);return {data:url.endsWith('/appgroups/tenant.site')?group:record}}},
  panelApi:{async put(url){calls.push(url);return {data:{groupName:'tenant.site',installationName:'record',namespace:'tenant'}}}},
 });
 Object.assign(state,{crdNotice:{upgrade:true},$route:{query:{}},$router:{async push(route){query=route.query}},getStatus(){}});
 await state.submitInstall({releaseName:'site',namespace:'tenant'});
 assert.ok(calls[0].endsWith('/appgroups/tenant.site'));
 assert.ok(calls[1].endsWith('/namespaces/tenant/installs/record'));
 assert.equal(calls[2],'/zpk/install');
 assert.equal(query.completeName,'tenant.site');
 assert.equal(query.previousInstallId,'old');
 assert.equal(query.previousGeneration,5);
 assert.equal(state.complete.previousId,'old');
 group.status.install.id='previous-attempt';
 assert.equal((await state.previousDeployment({releaseName:'site',namespace:'tenant'})).previousId,'old');
 delete record.status.installId;
 assert.equal((await state.previousDeployment({releaseName:'site',namespace:'tenant'})).previousId,'previous-attempt');
 assert.equal(state.complete.previousJob.name,'previous-job');
 assert.equal(state.complete.previousJob.namespace,'default');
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
 assert.equal(ctx.state.complete.job,null);
});

test('result header shows only icons for success and failure but explains blocked and unknown states', async () => {
 const {compile, createSSRApp} = require('vue');
 const {renderToString} = require('vue/server-renderer');
 const start = source.indexOf('<icon-check-circle-fill v-if="complete.status');
 const header = source.slice(start, source.indexOf('<div class="task mt-20">', start));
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

test('only the selected Job retains logs across polls, including namesakes in another namespace',async()=>{
 const job={name:'setup',namespace:'tenant'};
 const group={status:{install:{id:'attempt',job,phase:'deploying'}}};
 const ctx=setup({metadata:{generation:2},status:{observedGeneration:2,phase:'Installing',installId:'attempt'}},group);
 const complete=ctx.state.complete;
 complete.previousJob={namespace:'default',name:'setup'};
 await ctx.run();
 assert.equal(complete.job.namespace,'tenant');
 complete.job.log='tenant output';
 await ctx.run();
 assert.equal(complete.job.log,'tenant output');
 group.status.install.job={namespace:'other',name:'setup'};
 await ctx.run();
 assert.equal(complete.job.log,undefined);
 group.status.install.job=complete.previousJob;
 await ctx.run();
 assert.equal(complete.job,null);
});

test('direct Helm installs use phase and never query runtime workloads for logs',async()=>{
 const group={status:{install:{phase:'deploying'},runtime:{ready:true,items:[{kind:'Job',namespace:'default',name:'shell'}]}}};
 const ctx=setup(null,group);
 ctx.state.installationName='';
 let reads=0;
 ctx.state.getStatusApp=async()=>{reads++};
 await ctx.run();
 assert.equal(ctx.state.complete.status,3);
 group.status.install.phase='deployed';
 await ctx.run();
 assert.equal(ctx.state.complete.status,1);
 assert.equal(ctx.state.complete.job,null);
 assert.equal(reads,0);
});

test('an obsolete annotation cannot select logs while the AppGroup status is stale',async()=>{
 const group={metadata:{annotations:{'w7panel.com/install-id':'new'}},status:{install:{id:'old',job:{name:'old',namespace:'default'}}}};
 const ctx=setup({metadata:{generation:3},status:{observedGeneration:3,phase:'Installing',installId:'new'}},group);
 let reads=0;
 ctx.state.getStatusApp=async()=>{reads++};
 await ctx.run();
 assert.equal(reads,0);
 delete group.status.install.id;
 await ctx.run();
 assert.equal(reads,0);
 group.status.install={id:'new',job:{name:'new',namespace:'default'}};
 await ctx.run();
 assert.equal(reads,1);
 assert.equal(ctx.state.complete.job.name,'new');
});

function installForm(panelApi, k8sproxy) {
 const part = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
 const methods = part('async init(reinstall = false){', 'getToken(){')
  + part('async rebuild(){', 'testInstallStatus(){')
  + part('createModuleForms(modules){', 'goBackList(){')
  + part('syncInheritedDomainGroups(){', 'validateDomainGroups(activeOnly=false){')
  + part('async getStorageClasses(){', 'getStorage(selectedName){')
  + part('buildConfigDraft(){', 'scheduleCRDPreview(){');
 const noop = () => {};
 const state = vm.runInNewContext('({'+methods+'})', {
  ...require('../src/utils/appgroup.ts'), panelApi, k8sproxy, clearInterval,
  ...require('../src/utils/app-install-params.ts'),
  createDomainGroups:()=>[], syncDefaultDomainGroups:noop, isResourceParam:()=>false,
  domainGroupEnvs:()=>[], window:{location:{origin:'https://panel.test'}},
 });
 return Object.assign(state, {
  namespaceActive:'tenant', appGroup:'tenant.shop-abc', path:'https://repo.test/shop',
  $route:{query:{}}, $router:{async push({query}){state.$route.query=query}},
  installInputParams:{}, configConsole:{}, form:{}, mirror:[], svAnnotations:{},
  getToken:noop, getWhiteList:noop, getStorage:noop, getMirror:noop, getIngressclassList:noop, nextStep:noop,
  isClusterInstallSupported:()=>true, applyDependencyReleaseBindings:noop, setAppManifestType:noop,
  startParamOverrides:()=>({}), capturedStartParamValues:()=>({}), capturedInstallOption:noop,
  moduleInstallParams:()=>({provided:false,enabled:false,values:{}}), syncConsoleDomainGroup:noop,
  hasOwn:Object.hasOwn, filterInstall:noop, testModuleNames:noop, applyStartParamOverrides:noop,
  syncModuleStartParams:noop, handleRepoNotice(err){throw err}, collectDependencyBindings:()=>[],
 });
}

test('升级按各模块的 Deployment 名读取原配置，未安装的子模块不复用主模块', async () => {
 const calls=[];
 const configs=['shop','worker'].map((identifie,i)=>({
  identifie, deployName:identifie+'-abc', releaseName:'shop-abc', requireInstall:i===0,
  requirePvc:true, isUpgrade:true, startParams:[{name:'MODULE',values_text:identifie}],
 }));
 const state=installForm({async get(path,{params}){
  if(path==='/zpk/config')return {data:configs};
  calls.push([path,params.namespace,params.groupName,params.name]);
  return {data:params.name==='shop-abc'?{replicas:1,pvcName:'shop-data',envs:{MODULE:'installed'}}:{installed:false}};
 }}, {async get(){return {}}});
 await state.getInfo();
 assert.deepEqual(calls,[
  ['/zpk/last-version/env','tenant','tenant.shop-abc','shop-abc'],
  ['/zpk/last-version/env','tenant','tenant.shop-abc','worker-abc'],
 ]);
 const [shop,worker]=state.buildInstallParams().installOptions;
 assert.equal(shop.pvcname,'shop-data');
 assert.equal(shop.envKv[0].value,'installed');
 assert.equal(worker.replicas,0);
 assert.notEqual(worker.pvcname,'shop-data');
 assert.equal(worker.envKv[0].value,'worker');
});

test('普通升级直接读取配置，安装空间优先于当前空间', async () => {
 for(const [groupName,installNamespace] of [['shop-abc',undefined],['tenant.shop-abc','tenant']]){
  const calls=[];
  const state=installForm({async get(path,{params}){
   calls.push([path,params.groupName,params.namespace]);
   return {data:[{identifie:'shop',releaseName:'shop-abc',requireInstall:true,isUpgrade:true}]};
  }}, {async get(path){
   if(path.includes('/appgroups/'))throw new Error('升级前不应预查 AppGroup');
   return {};
  }});
  state.namespaceActive='default';
  state.$route.query={path:state.path,groupName,installNamespace};
  assert.equal(await state.init(),true);
  assert.deepEqual(calls,[['/zpk/config',groupName,installNamespace || 'default']]);
  assert.equal(state.buildInstallParams().releaseName,'shop-abc');
 }
});

test('首次安装失败时原页和刷新后重新部署都直接读配置，沿用原安装空间和名称', async () => {
 for(const refreshed of [false,true]){
  const progress=setup({metadata:{generation:1},spec:{releaseName:'requested'},status:{observedGeneration:1,phase:'Failed'}},missing());
  await progress.run();
  assert.equal(progress.state.complete.status,2);
  const calls=[];
  const state=installForm({async get(path,options){
   if(path!=='/zpk/config')return {data:{}};
   const {namespace,groupName,releaseName}=options.params;
   calls.push([namespace,groupName,releaseName]);
   return {data:[{identifie:'shop',requireInstall:true}]};
  }}, {async get(path){if(path.includes('/appgroups/'))throw missing();return {}}});
  state.pendingReleaseName=progress.state.pendingReleaseName;
  state.appGroup=refreshed?'':'tenant.requested';
  state.$route.query={completeName:'tenant.requested',installationName:'requested',installNamespace:'tenant'};
  assert.equal(await state.rebuild(),true);
  assert.deepEqual(calls,[['tenant','tenant.requested','']]);
  assert.equal(state.buildInstallParams().releaseName,'requested');
 }
});
