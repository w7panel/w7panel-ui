const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../src/components/store-install.vue'),'utf8');
function harness(envs){
  const methods=source.slice(source.indexOf('        normalizeDependencyIdentifie(value){'),source.indexOf('        openLog('));
  const rely=source.slice(source.indexOf('        testRely(dependency){'),source.indexOf('        reloadInstallConfig(){'));
  const ctx=vm.runInNewContext('({'+methods+rely+'})',{clusterGroupName:require('../src/utils/appgroup.ts').clusterGroupName,panelApi:{get:async(url,opts)=>{ctx.request=opts.params;return {data:{installed:true,envs}}}}});
  ctx.namespaceActive='default';
  ctx.form={forms:[{identifie:'worker',requireInstall:true,startParams:[]}]};
  return ctx;
}
test('已安装依赖按占位符填充，支持用户名密码、组合模板和零值',async()=>{
  const ctx=harness({MYSQL_ROOT_USERNAME:'root',MYSQL_ROOT_PASSWORD:'test-password',HOST:'mysql.test',PORT:0,ENABLED:false});
  const params=[
    {name:'DB_USERNAME',values_text:'%MYSQL_ROOT_USERNAME%'},
    {name:'DB_PASSWORD',values_text:'%MYSQL_ROOT_PASSWORD%'},
    {name:'DB_URL',values_text:'mysql://%HOST%:%PORT%'},
    {name:'ENABLED',values_text:'%ENABLED%'},
    {name:'MISSING',values_text:'%MISSING%'},
    {name:'PLAIN',values_text:'plain'},
    {name:'CASE',values_text:'%mysql_root_username%'},
    {name:'FALLBACK',value:'%HOST%'},
    {name:'OTHER',module_name:'other',values_text:'%HOST%',value:'keep'},
  ].map(param=>({module_name:'w7_mysql',...param}));
  ctx.form.forms[0].startParams=params;
  ctx.namespaceActive='team';
  await ctx.testRely({identifie:'w7-mysql',releaseName:'mysql-installed'});
  assert.equal(ctx.request.groupName,'team.mysql-installed');
  assert.equal(ctx.request.releaseName,undefined);
  assert.deepEqual(params.map(p=>p.value),['root','test-password','mysql://mysql.test:0','false','%MISSING%','plain','%mysql_root_username%','mysql.test','keep']);
});
test('未指定实例的 Redis 依赖同时回填内网地址、端口和 Helm 密码',async()=>{
  const host='w7-redis-abc.default.svc.cluster.local';
  const ctx=harness({HOST:host,PORT:'6379',REDIS_PASSWORD:'from-helm'});
  const params=[
    {name:'REDIS_HOST',values_text:'%HOST%'},
    {name:'REDIS_PORT',values_text:'%PORT%'},
    {name:'REDIS_PASSWORD',values_text:'%REDIS_PASSWORD%'},
  ].map(param=>({...param,module_name:'w7_redis',value:param.values_text}));
  ctx.form.forms[0].startParams=params;
  const result=await ctx.testRely({identifie:'w7_redis'});
  assert.equal(ctx.request.groupName,'');
  assert.equal(ctx.request.namespace,'default');
  assert.equal(result.installed,true);
  assert.deepEqual(params.map(p=>p.value),[host,'6379','from-helm']);
});
test('未声明占位符时按同名参数读取，并保留 PVC 同步',()=>{
  const ctx=harness({});
  const params=[{name:'API_URL',module_name:'api',values_text:''},{name:'PVC_NAME',module_name:'api',values_text:'ignored'}];
  ctx.form.forms=[{identifie:'api',requireInstall:true,pvcname:'shared',startParams:[{name:'API_URL',value:'https://api.test'}]},{identifie:'worker',requireInstall:true,startParams:params}];
  assert.equal(ctx.syncModuleStartParams(false),true);
  assert.equal(params[0].value,'https://api.test');
  assert.equal(ctx.form.forms[1].pvcname,'shared');
});

test('module references read the explicit PVC parameter value before legacy selector state',()=>{
 const ctx=harness({});
 const form={pvcname:'legacy',startParams:[{name:'PVC_NAME',type:'pvc',value:'from-zpk-parameter'}]};
 assert.equal(ctx.getModuleStartParamValue(form,'PVC_NAME'),'from-zpk-parameter');
});


test('主子应用按存储占位符共享取值，允许目标使用不同的 Helm 参数名',()=>{
 const ctx=harness({});
 const source={identifie:'w7-zpkv2',requireInstall:true,startParams:[{type:'storage',form:{
  storageClassName:{name:'global.cluster.storageClassName',values_text:'%STORAGE_CLASS_NAME%',value:'fast-ssd'},
  storageSize:{name:'global.cluster.storageSize',values_text:'%STORAGE_SIZE%',value:'20Gi'},
  storageRwMode:{name:'global.cluster.storageRWmode',values_text:'%STORAGE_RW_MODE%',value:'ReadWriteOnce'},
 }}]};
 const target={identifie:'w7-zpkdocument',requireInstall:true,startParams:[{type:'storage',form:{
  storageClassName:{name:'persistence.storageClass',values_text:'%STORAGE_CLASS_NAME%',module_name:'w7-zpkv2',value:'default'},
  storageSize:{name:'persistence.size',values_text:'%STORAGE_SIZE%',module_name:'w7-zpkv2',value:'1'},
  storageRwMode:{name:'persistence.accessMode',values_text:'%STORAGE_RW_MODE%',module_name:'w7-zpkv2',value:'ReadOnlyMany'},
 }}]};
 ctx.form.forms=[source,target];
 assert.equal(ctx.syncModuleStartParams(false),true);
 const fields=target.startParams[0].form;
 assert.equal(fields.storageClassName.value,'fast-ssd');
 assert.equal(fields.storageSize.value,'20');
 assert.equal(fields.storageRwMode.value,'ReadWriteOnce');
 assert.equal(fields.storageClassName.name,'persistence.storageClass');
 assert.equal(fields.storageSize.name,'persistence.size');
 assert(Object.values(fields).every(param=>param.lock));
 source.startParams[0].form.storageClassName.value='another-ssd';
 source.startParams[0].form.storageSize.value='40';
 assert.equal(ctx.syncModuleStartParams(false),true);
 assert.equal(fields.storageClassName.value,'another-ssd');
 assert.equal(fields.storageSize.value,'40');
 assert.equal(String(fields.storageSize.value).replace(/Gi$/i,'')+'Gi','40Gi');
});

test('显式模板优先于同名参数，支持不同名称、组合模板及零值',()=>{
 const ctx=harness({});
 const params=[
  {name:'DB_USERNAME',values_text:'%MYSQL_ROOT_USERNAME%'},
  {name:'DB_URL',values_text:'mysql://%HOST%:%PORT%'},
  {name:'ENABLED',values_text:'%ENABLED%'},
 ].map(param=>({module_name:'database',...param}));
 ctx.form.forms=[{identifie:'database',requireInstall:true,startParams:[
  {name:'DB_USERNAME',value:'wrong-user'},
  {name:'MYSQL_ROOT_USERNAME',value:'root'},
  {name:'HOST',value:'mysql.test'},
  {name:'PORT',value:0},
  {name:'ENABLED',value:false},
 ]},{identifie:'worker',requireInstall:true,startParams:params}];
 assert.equal(ctx.syncModuleStartParams(false),true);
 assert.deepEqual(params.map(param=>param.value),['root','mysql://mysql.test:0','false']);
});

test('来源同名参数优先于占位符别名，不使用目标值代替缺失的来源值',()=>{
 const ctx=harness({});
 const source={identifie:'main',requireInstall:true,startParams:[
  {name:'STORAGE_CLASS_NAME',value:'named-class'},
  {name:'global.cluster.storageClassName',values_text:'%STORAGE_CLASS_NAME%',value:'marker-class'},
 ]};
 assert.equal(ctx.getModuleStartParamValue(source,'STORAGE_CLASS_NAME'),'named-class');
 const target={identifie:'child',requireInstall:true,startParams:[{name:'persistence.storageClass',module_name:'main',values_text:'%MISSING%',value:'keep'}]};
 ctx.form.forms=[source,target];
 assert.equal(ctx.syncModuleStartParams(false),false);
 assert.equal(target.startParams[0].value,'keep');
 source.requireInstall=false;
 target.startParams[0].values_text='%STORAGE_CLASS_NAME%';
 assert.equal(ctx.syncModuleStartParams(false),false);
});
