const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const source=fs.readFileSync(require('node:path').join(__dirname,'../src/utils/application-manager.js'),'utf8');
const { getAppGroupApi, helmReleaseName, appGroupIdentity } = require('../src/utils/appgroup.ts');
const check = new Function('getAppGroupApi', 'appGroupIdentity', source.replace(/^import .*$/gm, '').replace('export async function','async function') + ';return checkApplicationManager')(getAppGroupApi, appGroupIdentity);
test('checks the exact installed platform namespace without changing resources',async()=>{
 const calls=[];
 const status=await check({async get(path){calls.push(path);return {data:{metadata:{name:'founder.platform',labels:{'w7panel.com/namespace':'founder'}},status:{runtime:{ready:true},install:{phase:'deployed'}}}}}},{appgroup:'founder.platform',namespace:'founder'});
 assert.equal(status.state,'ready');assert.deepEqual(calls,['/apis/w7panel.com/v1alpha1/appgroups/founder.platform']);
});
test('a same-named manager in a different namespace cannot be opened or reinstalled',async()=>{
 const data={metadata:{name:'founder.platform',labels:{'w7panel.com/namespace':'default'}},status:{runtime:{ready:true},install:{phase:'deployed'}}};
 const status=await check({async get(){return {data}}},{appgroup:'founder.platform',namespace:'founder'});
 assert.equal(status.state,'error');
});
test('missing application can be installed, access failures are not reported as missing',async()=>{
 for(const code of [404,403,500]){
  const status=await check({async get(){throw {response:{status:code}}}},{appgroup:'platform'});
  assert.equal(status.state,code===404?'missing':'error');
 }
});
test('deleted, stopped or pending platform applications do not look ready',async()=>{
 for(const data of [{metadata:{deletionTimestamp:'2026-12-10'}},{metadata:{},status:{runtime:{ready:true,isZeroReplicas:true},install:{phase:'deployed'}}},{metadata:{},status:{runtime:{ready:false},install:{phase:'deploying'}}}]){
  Object.assign(data.metadata,{name:'platform',labels:{'w7panel.com/namespace':'default'}});
  const status=await check({async get(){return {data}}},{appgroup:'platform'});
  assert.equal(status.state,data.metadata.deletionTimestamp?'deleting':'pending');
 }
});

test('install action opens the existing drawer at the associated name and namespace',async()=>{
 const vue=require('vue');
 const paths=[require('node:path').dirname(require.resolve('vue/package.json'))];
 const {compile}=require(require.resolve('@vue/compiler-dom',{paths}));
 const text=fs.readFileSync(require('node:path').join(__dirname,'../src/components/application-manager-notice.vue'),'utf8');
 const script=text.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/^import .*$/gm,'').replace('export default','return');
 const drawer={props:['show','params','path'],render(){return null}};
 const component=new Function('helmReleaseName','k8sproxy','getK8sinfo','checkApplicationManager','StoreInstallDrawer',script)(
  helmReleaseName,{},()=>({'w7.cc/role':'founder'}),async()=>({state:'missing',message:'missing'}),drawer);
 component.render=new Function('Vue',compile(text.match(/<template>([\s\S]*?)<\/template>/)[1]).code)(vue);
 let drawerInstance;
 drawer.setup=(props)=>{drawerInstance=props;return ()=>null};
 const renderer=vue.createRenderer({
  createElement:()=>({}),createText:()=>({}),createComment:()=>({}),
  insert(){},remove(){},setText(){},setElementText(){},patchProp(){},parentNode(){},nextSibling(){},
 });
 const app=renderer.createApp(component,{manager:{appgroup:'founder.platform',namespace:'founder',addonUrl:'https://example.test/platform'}});
 app.config.warnHandler=()=>{};
 for(const name of ['a-alert','a-space','a-button'])app.component(name,{setup:(_,ctx)=>()=>ctx.slots.default?.()});
 const vm=app.mount({});
 await vue.nextTick();
 assert.equal(drawerInstance.show,false);
 vm.installVisible=true;
 await vue.nextTick();
 assert.equal(drawerInstance.show,true);
 assert.deepEqual({...drawerInstance.params},{namespace:'founder',releaseName:'platform'});
 assert.equal(drawerInstance.path,'https://example.test/platform');
 app.unmount();
});
