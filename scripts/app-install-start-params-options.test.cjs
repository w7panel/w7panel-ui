const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { parse, compileTemplate } = require('vue/compiler-sfc');
const { installParamDefaults } = require('../src/utils/app-install-params.ts');
const source = fs.readFileSync(path.join(__dirname, '../src/components/store-install.vue'), 'utf8');
function params(input, overrides = {}, capturedValues = {}) {
 const start = source.indexOf('let startParams = [];');
 const end = source.indexOf('let pvcname =', start);
 const context = { input, overrides, capturedValues, installParamDefaults, result: null };
 vm.runInNewContext(`(function(){const i={startParams:input};const hasOwn=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);${source.slice(start,end)};result=startParams;}).call({hasOwn:(o,k)=>Object.prototype.hasOwnProperty.call(o,k)})`, context);
 return JSON.parse(JSON.stringify(context.result));
}
test('legacy choices still select the first entry', () => {
 const [p] = params([{name:'MODE',type:'text',values_text:'a|b'}]);
 assert.equal(p.type,'select');assert.equal(p.value,'a');assert.deepEqual(p.options,['a','b']);
});
test('new choices use explicit defaults, preserve pipes, and restore comma strings', () => {
 const [multi,text,area] = params([
  {name:'FEATURES',type:'multiselect',options:['a','b'],values_text:'a,b',unit:'项'},
  {name:'TEXT',type:'text',options:[],values_text:'a|b'},
  {name:'BODY',type:'textarea',values_text:'a\nb'}
 ]);
 assert.equal(multi.value,'a,b');assert.equal(multi.unit,'项');assert.equal(text.value,'a|b');assert.equal(area.value,'a\nb');
 const [restored] = params([{name:'FEATURES',type:'multiselect',options:['a','b'],values_text:'a,b'}],{}, {FEATURES:'b'});
 assert.equal(restored.value,'b');
 const [empty] = params([{name:'FEATURES',type:'multiselect',options:['a','b'],values_text:'a,b'}],{FEATURES:''});
 assert.equal(empty.value,'');assert.equal(empty.lock,true);
});
test('install template compiles with textarea, multiselect and unit', () => {
 const {descriptor, errors} = parse(source);assert.deepEqual(errors,[]);
 const compiled = compileTemplate({source:descriptor.template.content,filename:'store-install.vue',id:'start-params-test'});
 assert.deepEqual(compiled.errors,[]);
});

test('PVC marker renders a selector without changing supplied parameter metadata', () => {
 const [p] = params([{name:'DATA_CLAIM', title:'数据分区', values_text:'%PVC_NAME%', required:true, hidden:true, lock:true}], {DATA_CLAIM:'existing-pvc'});
 assert.equal(p.type,'pvc'); assert.equal(p.name,'DATA_CLAIM'); assert.equal(p.value,'existing-pvc');
 assert.equal(p.values_text,'%PVC_NAME%'); assert.equal(p.hidden,true); assert.equal(p.required,true); assert.equal(p.lock,true);
 const optional=params([{name:'OPTIONAL',title:'可选分区',values_text:'%PVC_NAME%',required:false,hidden:false}]);
 assert.equal(optional.length,1); assert.equal(optional[0].required,false); assert.equal(optional[0].hidden,false); assert.equal(optional[0].value,'');
});
