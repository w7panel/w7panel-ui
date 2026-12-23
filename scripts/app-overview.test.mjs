import test from 'node:test';
import assert from 'node:assert/strict';
import {
    batchPatch, collectResources, loadInstallConfig, loadLifecycle, formatResource, perPod, previewResource,
    quantity, quotaRows, quotaSummary, saveInstallConfig, workloadRow,
    groupQuotaFields, groupQuotaChanges, saveGroupQuotas, changeMemoryUnit, setInstallEnabled,
} from '../src/utils/app-overview.mjs';

function fixture(kind = 'Deployment', replicas = 2) {
    const app = {
        kind, apiVersion: 'apps/v1',
        metadata: { uid: 'id', resourceVersion: '12', name: 'api', namespace: 'team', annotations: {} },
        spec: { replicas, template: {
            metadata: { annotations: { 'kubernetes.io/egress-bandwidth': '20M', 'kubernetes.io/ingress-bandwidth': '20M' } },
            spec: { containers: [
                { name: 'api', resources: { limits: { cpu: '500m', memory: '1Gi' }, requests: { cpu: '250m' } } },
                { name: 'proxy', resources: { limits: { cpu: '500m', memory: '512Mi' } } },
            ] },
        } },
        status: { readyReplicas: replicas, desiredNumberScheduled: 4, numberReady: 3 },
    };
    const group = { spec: { scheduling: { resourceLimits: {
        coveredResources: ['cpu', 'memory', 'ingress-bandwidth', 'egress-bandwidth'],
        resources: { cpu: '4', memory: '8Gi', 'egress-bandwidth': '100M', 'ingress-bandwidth': '100M' },
    } } } };
    const row = workloadRow(collectResources([app], group, [], 'team')[0], app, group);
    return { row, app, group };
}

async function resourceEditor(row, group, apps = [row]) {
    const {group: installGroup, client, record, calls} = installFixture();
    record.spec.installOptions = [{replicas:2}];
    const parameters = {cpu:'W7_RESOURCE_CPU',memory:'W7_RESOURCE_MEMORY',gpu:'W7_RESOURCE_GPU',bandwidth:'W7_RESOURCE_BANDWIDTH'};
    const config = await loadInstallConfig(client,{...group,metadata:installGroup.metadata},row,{resourceConfig:{parameters}},apps);
    return {config,client,calls};
}

test('memory uses GB starting at 1024 MB for binary quantities and raw chart bytes', () => {
    for (const [raw, text] of [['512Mi','512 MB'], ['1023Mi','1023 MB'], ['1024Mi','1 GB'],
        ['1048576Ki','1 GB'], ['1Gi','1 GB'], ['1073741824','1 GB'],
        ['1025Mi','1.001 GB'], ['1610612736','1.5 GB'], ['2Gi','2 GB'], ['2048Mi','2 GB']]) {
        assert.equal(formatResource('memory', quantity(raw)), text);
    }
    assert.equal(quantity('1G'), 1e9);
    assert.equal(quantity('2e3'), 2000);
    assert.equal(formatResource('memory', quantity('unknown')), '—');
    assert.equal(formatResource('cpu', quantity('250m')), '0.25 核');
});

test('resource editor opens a 1024 MB limit as 1 GB without changing its byte value', async () => {
    const { app, row, group } = fixture();
    app.spec.template.spec.containers[0].resources.limits.memory = '512Mi';
    const {config} = await resourceEditor(row, group);
    const field = config.fields.find(f => f.key === 'memory');
    assert.equal(field.unit, 'GB');
    assert.equal(field.value, '1');
    assert.equal(previewResource(field, row).number, quantity('1024Mi'));
});

test('quota summary only shows configured limits and ignores allocation and usage', () => {
    const { group } = fixture();
    const summary = quotaSummary(group);
    assert.deepEqual(summary.map(item => [item.name, item.total == null ? null : formatResource(item.key, item.total)]),
        [['CPU', '4 核'], ['内存', '8 GB'], ['GPU', null], ['带宽', '100 Mbps']]);
    group.status = { scheduling: { resources: {
        allocated: { memory: '1Gi', 'egress-bandwidth': '8M' }, used: { cpu: '500m' },
    } } };
    assert.deepEqual(quotaSummary(group), summary);
    assert.ok(summary.every(item => !('used' in item) && !('computed' in item)));
    assert.equal(quotaSummary(group).filter(r => r.key.includes('bandwidth')).length, 1);
});

test('missing and disabled limits are not displayed as zero or inferred from replicas', () => {
    assert.ok(quotaSummary({ spec: {} }).every(item => item.total === null));
    const limits = { coveredResources: ['memory'], resources: { cpu: '4' } };
    assert.ok(quotaSummary({ spec: { scheduling: { resourceLimits: limits } } }).every(item => item.total === null));
});

test('namespace-aware manifest, status and live services merge without duplicate rows', () => {
    const { app } = fixture();
    const service = { apiVersion: 'v1', kind: 'Service', metadata: { name: 'test' } };
    const group = { status: { runtime: { items: [{ kind: 'deployment', name: 'api' }, { kind: 'StatefulSet', name: 'db' }] } } };
    const rows = collectResources([service, app, null], group, [service, {metadata:{name:'api',namespace:'other'}}], 'team');
    assert.deepEqual(rows.map(r => r.name), ['api','db','test','api']);
    assert.equal(rows[1].path, '/apis/apps/v1/namespaces/team/statefulsets/db');
    assert.equal(rows.at(-1).namespace, 'other');
});

test('per-pod and scheduler totals include init containers, replicas and independent bandwidth', async () => {
    const { app, row, group } = fixture();
    app.spec.template.spec.initContainers = [{ resources: { limits: { memory: '512Mi' } } }];
    group.status = { scheduling: { resources: { allocated: { memory: '5Gi', cpu: '3000m' } } } };
    group.spec.scheduling.resourceLimits.resources['ingress-bandwidth'] = '60M';
    const quotas = quotaRows(group, [row]);
    const mem = quotas.find(f => f.key === 'memory');
    assert.equal(mem.used, quantity('5Gi'));
    assert.equal(mem.computed, quantity('4Gi'));
    assert.equal(perPod(app, 'cpu'), 1);
    assert.equal(quotas.filter(f => f.key.includes('bandwidth')).length, 2);
    const {config,client} = await resourceEditor(row, group);
    const fields = config.fields;
    const field = fields.find(f => f.key === 'memory');
    assert.equal(field.unit,'GB');
    assert.equal(field.value,'1.5');
    field.value = '3.5';
    assert.equal(previewResource(field,row).after, quantity('8Gi'));
    field.value = '4';
    assert.equal(previewResource(field, row).error, '超额');
    await assert.rejects(saveInstallConfig(client, config), { message: '内存：超额' });
});

test('resource editor patches only the matching Install module with totals and per-pod GPU', async () => {
    const {row, group, client, calls, record} = installFixture();
    const option = record.spec.installOptions[1];
    option.replicas = 2;
    option.envkv[6].value = '3';
    option.envkv.push({name:'CUSTOM_RAM', value:'2048'});
    const chart = { app:{identify:'seller'}, resourceConfig:{parameters:{memory:'ROOT_MEMORY'}},
        'seller-api':{resourceConfig:{parameters:{cpu:'W7_RESOURCE_CPU',memory:'CUSTOM_RAM',gpu:'CARDS',bandwidth:'SPEED'}}} };
    const config = await loadInstallConfig(client, group, row, chart, [row]);
    assert.deepEqual(config.fields.map(f => [f.param,f.value,f.unit]), [
        ['W7_RESOURCE_CPU','1.5','核'], ['CUSTOM_RAM','1','GB'], ['CARDS','','个'], ['SPEED','20','Mbps'],
    ]);
    await saveInstallConfig(client, config);
    assert.equal(calls.length,1);
    config.fields.forEach((f,i)=>{ f.value = ['1.001','2','1','25'][i]; });
    await saveInstallConfig(client, config);
    assert.equal(calls.length,2);
    assert.equal(calls[1].path,'/apis/addon.w7panel.com/v1alpha1/namespaces/team/installs/store-config');
    assert.equal(calls[1].options.headers['Content-Type'],'application/json-patch+json');
    assert.deepEqual(calls[1].body, [
        {op:'test',path:'/metadata/uid',value:'install-id'},
        {op:'test',path:'/metadata/resourceVersion',value:'98'},
        {op:'test',path:'/spec/installOptions/1/envkv/6/name',value:'W7_RESOURCE_CPU'},
        {op:'add',path:'/spec/installOptions/1/envkv/6/value',value:'2.002'},
        {op:'test',path:'/spec/installOptions/1/envkv/8/name',value:'CUSTOM_RAM'},
        {op:'add',path:'/spec/installOptions/1/envkv/8/value',value:'4096'},
        {op:'add',path:'/spec/installOptions/1/envkv/-',value:{name:'CARDS',value:'1'}},
        {op:'add',path:'/spec/installOptions/1/envkv/-',value:{name:'SPEED',value:'50'}},
    ]);
});

test('resource edit uses the Install replica count after scaling and preserves unedited remainders', async () => {
    const {row, group, client, calls, record} = installFixture();
    row.app.metadata.annotations = {};
    record.spec.installOptions = [{identifie:'seller-api', replicas:3,envKv:[
        {name:'W7_RESOURCE_CPU',value:'1'}, {name:'W7_RESOURCE_MEMORY',value:'3072'},
    ]}];
    const config = await loadInstallConfig(client, group, row, null, [row]);
    assert.deepEqual(config.fields.map(f => f.value),['0.333','1']);
    config.fields[1].value = '2';
    await saveInstallConfig(client, config);
    assert.equal(calls[1].body.length,4);
    assert.deepEqual(calls[1].body.at(-1),{op:'add',path:'/spec/installOptions/0/envKv/1/value',value:'6144'});
});

test('resource edits support new arrays, unlimited values and Install conflicts without workload writes', async () => {
    const {row, group, client, calls, record} = installFixture();
    record.spec.installOptions = [{identifie:'seller-api', replicas:1}];
    row.app.metadata.annotations['w7.cc/start-params'] = JSON.stringify([{type:'resource-memory',name:'RAM'}]);
    delete group.spec.scheduling;
    const config = await loadInstallConfig(client, group, row, null, [row]);
    assert.equal(config.fields.length,1);
    config.fields[0].value = '';
    await saveInstallConfig(client, config);
    assert.deepEqual(calls[1].body.at(-1),{op:'add',path:'/spec/installOptions/0/envkv',value:[{name:'RAM',value:''}]});
    client.patch = async path => { calls.push({path}); throw {response:{status:409}}; };
    await assert.rejects(saveInstallConfig(client,config),err=>err.response.status===409);
    assert.deepEqual(calls.map(c=>c.path),Array(3).fill(config.path));
});

test('resource editor does not invent undeclared inputs for a child module', async () => {
    const {row,group,client,calls,record} = installFixture();
    record.spec.installOptions[1].envkv = [{name:'PORT',value:'80'}];
    row.app.metadata.annotations = {};
    group.metadata.annotations['w7.cc/start-params'] = JSON.stringify([{type:'resource-cpu',name:'ROOT_CPU'}]);
    const config = await loadInstallConfig(client,group,row,
        {app:{identify:'seller'},resourceConfig:{parameters:{memory:'ROOT_RAM'}}}, [row]);
    assert.deepEqual(config.fields,[]);
    await saveInstallConfig(client,config);
    assert.equal(calls.length,1);
});

test('DaemonSet writes one per-node value and respects explicit Helm overrides', async () => {
    const {row} = fixture('DaemonSet');
    const {group,client,calls,record} = installFixture();
    record.spec.installOptions = [{replicas:4,helmValues:{W7_RESOURCE_CPU:'0.5'}}];
    const config = await loadInstallConfig(client,group,row,{resourceConfig:{parameters:{cpu:'W7_RESOURCE_CPU'}}}, [row]);
    assert.equal(config.fields[0].value,'0.5');
    config.fields[0].value='1';
    await saveInstallConfig(client,config);
    assert.deepEqual(calls[1].body.at(-1),{op:'replace',path:'/spec/installOptions/0/helmValues/W7_RESOURCE_CPU',value:'1'});
});

test('unconfigured limits stay editable and invalid CPU, GPU and bandwidth cannot be saved', async () => {
    const { row } = fixture();
    const {config,client,calls} = await resourceEditor(row, {});
    const [cpu,,gpu,bw] = config.fields;
    assert.equal(cpu.total,null);
    cpu.value='0.0001';
    await assert.rejects(saveInstallConfig(client,config), /三位/);
    cpu.value='1';
    gpu.value='1.5';
    await assert.rejects(saveInstallConfig(client,config), /整数/);
    gpu.value='1';
    bw.value='0.0000001';
    await assert.rejects(saveInstallConfig(client,config), /六位/);
    bw.value='1.000001';
    assert.equal(previewResource(bw,row).error,'');
    assert.equal(previewResource(bw,row).installValue,'2.000002');
    assert.equal(calls.length,1);
});

test('a single bandwidth parameter enforces both ingress and egress quotas', async () => {
    const { row, group } = fixture();
    group.spec.scheduling.resourceLimits.resources['ingress-bandwidth']='60M';
    const {config,client,calls} = await resourceEditor(row, group);
    const up=config.fields.find(f=>f.key==='egress-bandwidth');
    assert.deepEqual(config.fields.filter(f=>f.key.includes('bandwidth')).map(f=>[f.name,f.param,f.unit]),
        [['带宽','W7_RESOURCE_BANDWIDTH','Mbps']]);
    assert.equal(up.down.total,60e6);
    assert.equal(config.fields.length,4);
    up.value='31';
    assert.equal(previewResource(up, row).error, '超额');
    await assert.rejects(saveInstallConfig(client,config), { message:'带宽：超额' });
    assert.equal(calls.length,1);
    up.value='30';
    await saveInstallConfig(client,config);
    assert.deepEqual(calls[1].body.at(-1).value,[{name:'W7_RESOURCE_BANDWIDTH',value:'60'}]);
});

test('different live bandwidth directions are accounted for independently', async () => {
    const { row, group } = fixture();
    const other = fixture().row;
    row.app.spec.template.metadata.annotations['kubernetes.io/ingress-bandwidth'] = '10M';
    other.app.spec.template.metadata.annotations['kubernetes.io/egress-bandwidth'] = '10M';
    const {config} = await resourceEditor(row, group, [row,other]);
    const up = config.fields.find(f => f.key === 'egress-bandwidth');
    up.value = '35';
    assert.equal(previewResource(up,row).error,'超额');
    up.value = '30';
    assert.equal(previewResource(up,row).error,'');
});

test('runtime status matches the detail tab by namespace, kind and name regardless of replica progress', () => {
    const {row, app, group} = fixture('Deployment', 1);
    group.metadata = {labels:{'w7panel.com/namespace':'team'}};
    const item = {kind:'deployment',name:'api',ready:true,isZeroReplicas:false};
    group.status = {runtime:{items:[
        {...item,namespace:'other',ready:false}, {...item,kind:'StatefulSet',ready:false},
        {...item,name:'another',ready:false}, item,
    ]}};
    app.status.readyReplicas = 0;
    app.status.updatedReplicas = 1;
    const running = workloadRow(row,app,group);
    assert.equal(running.status,'运行中');
    assert.equal(running.ready,0);
    assert.equal(running.targetReplicas,1);
    item.ready = false;
    app.status.readyReplicas = 1;
    assert.equal(workloadRow(row,app,group).status,'未就绪');
    item.ready = item.isZeroReplicas = true;
    assert.equal(workloadRow(row,app,group).status,'已停用');
    group.status.runtime.items.pop();
    assert.equal(workloadRow(row,app,group).status,'未知');
    assert.equal(workloadRow(row,app,null).status,'未知');
});

test('queued replicas with zero admission cannot reclaim another workload’s allocation', async () => {
    const { row, app, group } = fixture('Deployment', 0);
    group.status = { scheduling: {
        items: [{ name: 'api', uid: 'id', phase: 'Queued', desiredReplicas: 2 }],
        resources: { allocated: { memory: '5Gi' } },
    } };
    group.status.runtime = {items:[{kind:'Deployment',name:'api',namespace:'team',ready:false}]};
    const queued = workloadRow(row, app, group);
    assert.equal(queued.status, '未就绪');
    assert.equal(queued.targetReplicas, 2);
    const {config,client} = await resourceEditor(queued, group);
    const fields = config.fields;
    const memory = fields.find(f => f.key === 'memory');
    assert.equal(previewResource(memory, queued).after, quantity('8Gi'));
    memory.value = '2';
    await assert.rejects(saveInstallConfig(client, config), { message: '内存：超额' });
});

test('stopped workloads preview pod limits using the saved replica count', async () => {
    const { row: base, app, group } = fixture('Deployment', 0);
    app.metadata.annotations['w7panel.com/replicas-before-stop'] = '4';
    const row = workloadRow(base, app, group);
    app.spec.template.spec.initContainers = [{ resources: { limits: { memory: '512Mi' } } }];
    const {config,client} = await resourceEditor(row, group);
    const fields = config.fields;
    const memory = fields.find(f => f.key === 'memory');
    assert.equal(memory.used, 0);
    assert.equal(previewResource(memory, row).after, quantity('6Gi'));
    memory.value = '2.5';
    await assert.rejects(saveInstallConfig(client, config), { message: '内存：超额' });
});

test('stopping and starting restores scale, skips daemon scaling and restarts via template annotations', () => {
    const { row, app, group } = fixture('StatefulSet', 4);
    const stop = batchPatch(row,'stop');
    assert.equal(stop.spec.replicas,0);
    Object.assign(app.metadata.annotations, stop.metadata.annotations);
    app.spec.replicas=0;
    const stopped = workloadRow(row,app,group);
    assert.equal(stopped.targetReplicas, 4);
    assert.equal(stopped.replicas, 0);
    assert.equal(batchPatch(stopped,'start').spec.replicas,4);
    assert.equal(batchPatch(stopped,'restart'),null);
    const daemon = fixture('DaemonSet').row;
    assert.equal(daemon.replicas,4);
    assert.equal(daemon.ready,3);
    assert.equal(batchPatch(daemon,'stop'),null);
    assert.ok(batchPatch(daemon,'restart').spec.template.metadata.annotations['kubectl.kubernetes.io/restartedAt']);
});

function installFixture() {
    const { app, row, group } = fixture();
    const ref = { resource: 'installs', name: 'store-config', namespace: 'team', uid: 'install-id' };
    group.metadata = { name: 'team.store', labels: { 'w7panel.com/namespace': 'team' }, annotations: { 'w7panel.com/addon-record': JSON.stringify(ref) } };
    app.spec.template.metadata.labels = { 'w7panel.com/identifie': 'seller-api' };
    app.metadata.annotations['w7.cc/start-params'] = JSON.stringify([
        {name:'PORT', title:'端口', required:true}, {name:'LOCKED', lock:true},
        {name:'LIMIT', type:'resource-cpu'}, {name:'INTERNAL', hidden:true},
    ]);
    app.spec.template.spec.containers[0].env = [
        {name:'PORT', value:'80'}, {name:'KEY',valueFrom:{secretKeyRef:{}}}, {name:'OTHER'},
    ];
    const record = {
        metadata: { name: ref.name, namespace: ref.namespace, uid: ref.uid, resourceVersion: '98' },
        status: { appGroup: { name: group.metadata.name, namespace: ref.namespace } },
        spec: { releaseName: 'store', installOptions: [
            { identifie: 'seller', envkv: [{name:'PORT', value:'8080'}] },
            { identifie: 'Seller_API', domainGroups: [{param:'HOST'}], envkv: [
                {name:'INTERNAL'}, {name:'PORT', value:'8081'}, {name:'KEY'}, {name:'LOCKED'},
                {name:'HOST'}, {name:'LIMIT'}, {name:'W7_RESOURCE_CPU'}, {name:'PASSWORD'},
            ] },
        ] },
    };
    const calls = [];
    const client = {
        async get(path) { calls.push({method:'get', path}); return {data:record}; },
        async patch(path, body, options) { calls.push({method:'patch', path, body, options}); return {data:body}; },
    };
    return { row, group, client, calls, record };
}

test('startup inputs read and patch the matching Install module only, preserving other options', async () => {
    const { row, group, client, calls, record } = installFixture();
    const config = await loadInstallConfig(client, group, row, {startParams:{PORT:'',KEY:''}});
    const path = '/apis/addon.w7panel.com/v1alpha1/namespaces/team/installs/store-config';
    assert.deepEqual(calls, [{method:'get', path}]);
    assert.deepEqual(config.fields.map(f => f.name), ['PORT','PASSWORD']);
    assert.equal(config.fields[0].value, '8081');
    assert.equal(config.fields[1].password, true);
    await saveInstallConfig(client, config);
    assert.equal(calls.length, 1);
    config.fields[0].value = '';
    await assert.rejects(saveInstallConfig(client, config), /必填/);
    config.fields[0].value = '9000';
    await saveInstallConfig(client, config);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].method, 'patch');
    assert.equal(calls[1].path, path);
    assert.equal(calls[1].options.headers['Content-Type'], 'application/json-patch+json');
    assert.deepEqual(calls[1].body, [
        {op:'test',path:'/metadata/uid',value:'install-id'},
        {op:'test',path:'/metadata/resourceVersion',value:'98'},
        {op:'test',path:'/spec/installOptions/1/envkv/1/name',value:'PORT'},
        {op:'add',path:'/spec/installOptions/1/envkv/1/value',value:'9000'},
    ]);
    assert.equal(record.spec.installOptions[1].envkv[1].value, '8081');
});

test('startup editor uses store labels and control types for the matching module, keeping Install values', async () => {
    const { row, group, client, calls, record } = installFixture();
    const repoUrl = 'https://example.test/seller';
    record.spec.repoUrl = repoUrl;
    row.app.metadata.annotations = {};
    record.spec.installOptions[1].envkv = [
        {name:'TIMEOUT',value:'15'}, {name:'ROLES',value:'read,write'}, {name:'SCRIPT',value:'first\nsecond'},
        {name:'MODE',value:'blue'}, {name:'HIDDEN'}, {name:'LOCKED'}, {name:'REDIS_RELEASE_NAME'},
    ];
    const requests = [];
    const panel = { async get(path, {params}) {
        requests.push({path,params});
        return {data:[
            {identifie:'seller', startParams:[{name:'TIMEOUT',title:'主应用超时'}]},
            {identifie:'seller-api', startParams:[
                {name:'TIMEOUT',title:'超时时间',unit:'秒',description:'请求超时',required:true,values_text:'30'},
                {name:'ROLES',title:'权限',type:'multiselect',options:['read','write','admin']},
                {name:'SCRIPT',title:'脚本',type:'textarea'},
                {name:'MODE',title:'模式',values_text:'red|blue'},
                {name:'HIDDEN',hidden:true}, {name:'LOCKED',lock:true}, {name:'REDIS_RELEASE_NAME'},
            ]},
        ]};
    }};
    const config = await loadInstallConfig(client, group, row, null, null, panel);
    assert.deepEqual(requests, [{path:'/zpk/config',params:{repoUrl:repoUrl + '?configuration_only=true',namespace:'team'}}]);
    assert.deepEqual(config.fields.map(f=>[f.label,f.type,f.value]), [
        ['超时时间','text','15'], ['权限','multiselect','read,write'], ['脚本','textarea','first\nsecond'], ['模式','select','blue'],
    ]);
    assert.equal(config.fields[0].unit,'秒');
    assert.equal(config.fields[0].description,'请求超时');
    assert.equal(config.fields[0].required,true);
    assert.deepEqual(config.fields[1].options,['read','write','admin']);
    assert.deepEqual(config.fields[3].options,['red','blue']);
    config.fields[1].value = 'read,admin';
    await saveInstallConfig(client,config);
    assert.deepEqual(calls[1].body.at(-1),{op:'add',path:'/spec/installOptions/1/envkv/1/value',value:'read,admin'});
    await loadInstallConfig(client, group, row, null, [row], panel);
    assert.equal(requests.length,1);
});

test('startup config adds configuration_only inside repoUrl without changing the stored URL', async () => {
    const { row, group, client } = installFixture();
    const requests = [];
    const panel = { async get(path, {params}) { requests.push(params); return {data:[]}; } };
    for (const query of ['version=2', 'version=2&configuration_only=false', 'version=2&configuration_only=true']) {
        const zpkUrl = 'https://example.test/seller?' + query + '#module';
        group.spec.install = {zpkUrl};
        await loadInstallConfig(client, group, row, null, null, panel);
        assert.deepEqual(requests.shift(), {
            repoUrl: 'https://example.test/seller?version=2&configuration_only=true#module', namespace: 'team',
        });
        assert.equal(group.spec.install.zpkUrl, zpkUrl);
    }
});

test('unavailable or ambiguous store definitions retain installed annotations and masked fields', async () => {
    const { row, group, client } = installFixture();
    group.spec.install = {zpkUrl:'https://example.test/seller'};
    const wrong = {identifie:'seller-api',startParams:[{name:'PASSWORD',hidden:true}]};
    for (const get of [async()=>{throw new Error('unavailable');}, async()=>({data:[wrong,wrong]})]) {
        const config = await loadInstallConfig(client,group,row,null,null,{get});
        assert.deepEqual(config.fields.map(f=>f.label),['端口','PASSWORD']);
        assert.equal(config.fields[1].password,true);
    }
});

test('startup editor hides _RELEASE_NAME suffixes without shifting Install patch indices', async () => {
    const { row, group, client, calls, record } = installFixture();
    record.spec.installOptions[1].envkv = [
        {name:'MYSQL_RELEASE_NAME', value:'mysql'},
        {name:'MYSQL_RELEASE_NAME_PREFIX', value:'db'},
    ];
    row.app.spec.template.spec.containers[0].env.push({name:'REDIS_RELEASE_NAME', value:'redis'});
    const config = await loadInstallConfig(client, group, row, {startParams:{REDIS_RELEASE_NAME:''}});
    assert.deepEqual(config.fields.map(f => f.name), ['MYSQL_RELEASE_NAME_PREFIX','PORT']);
    config.fields[0].value = 'new-db';
    await saveInstallConfig(client, config);
    assert.deepEqual(calls[1].body.slice(2), [
        {op:'test',path:'/spec/installOptions/1/envkv/1/name',value:'MYSQL_RELEASE_NAME_PREFIX'},
        {op:'add',path:'/spec/installOptions/1/envkv/1/value',value:'new-db'},
    ]);
});

test('legacy same-name lookup and missing Install envkv allow a declared default to be overridden', async () => {
    const { row, group, client, calls, record } = installFixture();
    group.metadata.annotations = {};
    record.metadata.name = group.metadata.name;
    record.spec.installOptions = [{identifie:'seller-api'}];
    const config = await loadInstallConfig(client, group, row);
    assert.equal(calls[0].path, '/apis/addon.w7panel.com/v1alpha1/namespaces/team/installs/team.store');
    assert.equal(config.fields[0].value, '80');
    config.fields[0].value = '81';
    await saveInstallConfig(client, config);
    assert.deepEqual(calls[1].body.at(-1), {op:'add',path:'/spec/installOptions/0/envkv',value:[{name:'PORT',value:'81'}]});
});

test('Install configuration follows the exact group receipt even if the requested release differs', async () => {
    const { group, record, row, client } = installFixture();
    group.metadata.name = 'custom.app.v2';
    record.status.appGroup.name = group.metadata.name;
    record.spec.releaseName = 'requested';
    assert.equal((await loadLifecycle(client, group)).configurable, true);
    assert.equal((await loadInstallConfig(client, group, row)).module, 'Seller_API');
    record.status.appGroup.name = 'app.v2';
    assert.equal(await loadLifecycle(client, group), null);
    await assert.rejects(loadInstallConfig(client, group, row), /不匹配/);
});

test('missing, ambiguous or stale Install records never fall back to a workload patch', async () => {
    for (const modify of [
        f => { f.record.metadata.uid = 'other'; },
        f => { f.record.status.appGroup.name = 'other'; },
        f => { f.record.status.appGroup.namespace = 'other'; },
        f => { delete f.record.status; },
        f => { f.record.metadata.namespace = 'other'; },
        f => { f.group.metadata.annotations['w7panel.com/addon-record'] = '{"resource":"bootstrapinstalls"}'; },
        f => { f.record.spec.installOptions[0].identifie = 'seller-api'; },
        f => { f.record.spec.installOptions[1].identifie = 'unrelated'; },
        f => { f.record.spec.installOptions[1].envkv.push({name:'PORT'}); },
        f => { f.client.get = async () => { throw new Error('404'); }; },
    ]) {
        const f = installFixture();
        modify(f);
        await assert.rejects(loadInstallConfig(f.client, f.group, f.row));
        assert.equal(f.calls.some(c => c.method === 'patch'), false);
    }
});

test('concurrent Install update is surfaced without retrying against the workload', async () => {
    const { row, group, client, calls } = installFixture();
    const config = await loadInstallConfig(client, group, row);
    config.fields[0].value = '1234';
    client.patch = async path => { calls.push({method:'patch', path}); throw new Error('409'); };
    await assert.rejects(saveInstallConfig(client, config), /409/);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].path, calls[0].path);
});

test('only active spec.scheduling limits are shown, including pod-wide CPU and memory limits', () => {
    const { group, app } = fixture();
    group.spec.scheduling.resourceLimits.coveredResources = ['memory'];
    const summary = quotaSummary(group);
    assert.equal(summary.find(q => q.key === 'cpu').total, null);
    assert.equal(summary.find(q => q.key === 'memory').total, quantity('8Gi'));
    delete group.spec.scheduling.resourceLimits.coveredResources;
    assert.ok(quotaSummary(group).every(q => q.total === null));
    app.spec.template.spec.resources = {limits:{memory:'2Gi'}};
    assert.equal(perPod(app, 'memory'), quantity('2Gi'));
    assert.equal(perPod(app, 'cpu'), 1);
});

test('runtime namespaces disambiguate same-name workloads without creating a local phantom row', () => {
    const item = { name: 'api', kind: 'Deployment' };
    const group = { status: { runtime: { items: ['a','b'].map(namespace => ({...item, namespace})) } } };
    const manifest = [{apiVersion:'apps/v1', kind:item.kind, metadata:{name:item.name}}];
    const rows = collectResources(manifest, group, [], 'team');
    assert.deepEqual(rows.map(r => r.path), ['/apis/apps/v1/namespaces/a/deployments/api','/apis/apps/v1/namespaces/b/deployments/api']);
    assert.notEqual(rows[0].id, rows[1].id);
});

test('Helm child without panel labels edits its own Install option in both dialogs', async () => {
    const {row, group, record, client, calls} = installFixture();
    group.spec.identifie = record.spec.releaseName = 'w7-zpkv2';
    record.status.appGroup.name = group.metadata.name = 'team.w7-zpkv2';
    record.spec.installOptions[0].identifie = 'w7-zpkv2';
    record.spec.installOptions[1].identifie = 'w7-zpkdocument';
    row.name = row.app.metadata.name = 'w7-zpkdocument';
    row.app.metadata.labels = {'app.kubernetes.io/name':'w7-zpkdocument'};
    row.app.spec.template.metadata.labels = {...row.app.metadata.labels};
    const config = await loadInstallConfig(client, group, row);
    assert.equal(config.module, 'w7-zpkdocument');
    assert.equal(config.fields[0].value, '8081');
    config.fields[0].value = '8181';
    await saveInstallConfig(client, config);
    assert.equal(calls.at(-1).body.at(-1).path, '/spec/installOptions/1/envkv/1/value');
    const resources = await loadInstallConfig(client, group, row, null, [row]);
    assert.equal(resources.optionPath, '/spec/installOptions/1');

    row.name = row.app.metadata.name = 'w7-zpkv2';
    row.app.metadata.labels['app.kubernetes.io/name'] = 'zpk';
    row.app.spec.template.metadata.labels = {...row.app.metadata.labels};
    assert.equal((await loadInstallConfig(client, group, row)).module, 'w7-zpkv2');
});

test('a bundled Helm dependency without its own Install option cannot edit the parent', async () => {
    const {row, group, record, client, calls} = installFixture();
    group.spec.identifie = 'seller';
    row.name = row.app.metadata.name = 'store-registry';
    row.app.spec.template.metadata.labels = {'app.kubernetes.io/name':'registry'};
    for (const [count, label] of [[2,'registry'], [1,'registry'], [1,'seller']]) {
        record.spec.installOptions.length = count;
        row.app.spec.template.metadata.labels['app.kubernetes.io/name'] = label;
        await assert.rejects(loadInstallConfig(client, group, row), /没有对应的 Install 模块/);
    }
    assert.ok(calls.every(c => c.method === 'get'));
});

test('Install is edited in the AppGroup namespace and selected by status.install.items resources', async () => {
    const { row, group, client, calls } = installFixture();
    delete row.app.spec.template.metadata.labels;
    row.app.metadata.labels = {'app.kubernetes.io/name':'seller'};
    row.namespace = row.app.metadata.namespace = 'worker-space';
    group.status = {install:{items:[
        {identifie:'seller', resources:[{kind:'Deployment',name:'api',namespace:'team'}]},
        {identifie:'seller-api', resources:[{kind:'Deployment',name:'api',namespace:'worker-space'}]},
    ]}};
    const config = await loadInstallConfig(client, group, row);
    assert.equal(config.namespace, 'team');
    assert.equal(config.module, 'Seller_API');
    config.fields[0].value = '8181';
    await saveInstallConfig(client, config);
    assert.equal(calls[1].path, '/apis/addon.w7panel.com/v1alpha1/namespaces/team/installs/store-config');
    assert.equal(calls[1].body.at(-1).path, '/spec/installOptions/1/envkv/1/value');
});

test('Install-suspended workloads cannot be resumed via a replica patch', () => {
    const { row, app, group } = fixture('Deployment', 0);
    group.status = {scheduling:{items:[{name:'api',uid:'id',phase:'Suspended',desiredReplicas:3}]}};
    group.status.runtime = {items:[{kind:'Deployment',name:'api',namespace:'team',isZeroReplicas:true}]};
    const suspended = workloadRow(row, app, group);
    assert.equal(suspended.status, '已停用');
    assert.equal(suspended.targetReplicas, 3);
    assert.equal(suspended.replicas, 0);
    for (const action of ['start','stop','restart']) assert.equal(batchPatch(suspended, action), null);
});

async function overviewFixture(auth = {}) {
    const { readFileSync } = await import('node:fs');
    const { parse } = await import('vue/compiler-sfc');
    const { default: ts } = await import('typescript');
    const groupApi = await import('../src/utils/appgroup.ts');
    const overview = await import('../src/utils/app-overview.mjs');
    const { group, app } = fixture();
    group.metadata = {name:'team.store',labels:{'w7panel.com/namespace':'team'},uid:'g-id',resourceVersion:'11'};
    group.spec.info = {title:'商店'};
    group.spec.install = {isHelm:true,version:'2.0'};
    group.status = { install:{version:'1.0'}, runtime:{items:[{kind:'Deployment',name:'api',namespace:'worker-space'}]} };
    app.metadata.namespace = 'worker-space';
    app.metadata.annotations = {'meta.helm.sh/release-name':'store','meta.helm.sh/release-namespace':'team'};
    const groupPath = '/apis/w7panel.com/v1alpha1/appgroups/team.store';
    const workloadPath = '/apis/apps/v1/namespaces/worker-space/deployments/api';
    const requests = [], patches = [], routes = [], events = [];
    const k8sproxy = {
        async get(path) {
            requests.push(path);
            if (path === groupPath) return {data:group};
            if (path === workloadPath) return {data:app};
            if (path === '/apis/w7panel.com/v1alpha1/namespaces/team/microapps') return {data:{items:[]}};
            throw new Error(path);
        },
        async patch(path, body) {
            patches.push({path,body});
            return {data:{...group,spec:{...group.spec,...body.spec}}};
        },
    };
    const panelApi = {async get(path, opts) {
        if (path.endsWith('/services')) {
            requests.push([path]);
            return {data:[]};
        }
        requests.push([path,opts.params.namespace]);
        return {data:{manifest:''}};
    }};
    const deps = {
        vue:{defineAsyncComponent:()=>({})}, '@/utils/appgroup':groupApi, '@/utils/auth':{getK8sinfo:()=>auth},
        '@/utils/app-overview.mjs':overview, '@/utils/api':{k8sproxy,panelApi},
        '@/utils/w7panel-resource':{RESOURCE_GROUP_LABEL:'w7panel.com/group-name'},
        'js-yaml':{default:await import('js-yaml')},
    };
    const file = new URL('../src/views/app/pages/helm-detail.vue', import.meta.url);
    const source = parse(readFileSync(file,'utf8')).descriptor.script.content;
    const output = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}});
    const mod = {};
    new Function('require','exports',output.outputText)(id=>deps[id] || {},mod);
    const component = mod.default;
    const ctx = {
        ...component.methods, request:0, tab:'resources', editable:false,
        $modal:{confirm(dialog) { ctx.dialog = dialog; }},
        $route:{params:{group:'team.store'}, query:{}},
        groupIdentity: groupApi.appGroupIdentity(group,group.metadata.name),
        $router:{push:r=>routes.push(r)}, $message:{success(){},error(msg){ctx.error = msg;}}, $emit:(...args)=>events.push(args),
    };
    for (const [name,get] of Object.entries(component.computed)) Object.defineProperty(ctx,name,{get});
    return {ctx, group, app, requests, patches, routes, events, groupPath, workloadPath, k8sproxy, panelApi};
}

test('group quota editor converts units and merges only edited Install limits, including explicit clears', async () => {
    const {group, client, record, calls} = installFixture();
    record.spec.scheduling = {resourceLimits:{resources:{
        memory:'1024Mi', cpu:'1500m', 'egress-bandwidth':'50M', 'ingress-bandwidth':'50M', 'vendor.io/device':'2', pods:'3',
    }}};
    const lifecycle = await loadLifecycle(client,group);
    const fields = groupQuotaFields(group,lifecycle.quotaResources);
    const byKey = Object.fromEntries(fields.map(f=>[f.key,f]));
    assert.equal(byKey.memory.unit,'GB');
    assert.equal(byKey.memory.value,'1');
    assert.equal(byKey.cpu.value,'1.5');
    assert.deepEqual(fields.filter(f=>f.key.includes('bandwidth')).map(f=>[f.name,f.value,f.unit]), [['带宽','50','Mbps']]);
    changeMemoryUnit(byKey.memory, 'MB');
    assert.equal(byKey.memory.value,'1024');
    await saveGroupQuotas(client,lifecycle,fields);
    assert.equal(calls.length,1);
    byKey.memory.value='512';
    byKey.cpu.value='0.75';
    byKey['egress-bandwidth'].value='12.5';
    byKey.pods.value='0';
    byKey['nvidia.com/gpu'].value='2';
    await saveGroupQuotas(client,lifecycle,fields);
    assert.equal(calls[1].path,'/apis/addon.w7panel.com/v1alpha1/namespaces/team/installs/store-config');
    assert.equal(calls[1].options.headers['Content-Type'],'application/merge-patch+json');
    assert.deepEqual(calls[1].body,{
        metadata:{uid:'install-id',resourceVersion:'98'},
        spec:{scheduling:{resourceLimits:{resources:{
            cpu:'750m', memory:'512Mi', 'nvidia.com/gpu':'2', pods:'0', 'ingress-bandwidth':'12500000', 'egress-bandwidth':'12500000',
        }}}},
    });
});

test('one bandwidth input sets and clears both group quotas without changing other resources', async () => {
    const {group, client, calls} = installFixture();
    const lifecycle = await loadLifecycle(client,group);
    for (const [value, expected] of [['25','25M'],['','0'],['0','0']]) {
        const fields = groupQuotaFields(group,lifecycle.quotaResources);
        fields.find(f=>f.name==='带宽').value=value;
        await saveGroupQuotas(client,lifecycle,fields);
        const resources = calls.at(-1).body.spec.scheduling.resourceLimits.resources;
        assert.deepEqual(resources,{'egress-bandwidth':expected,'ingress-bandwidth':expected});
        const bandwidth = quotaSummary(group,resources).filter(q=>q.name==='带宽');
        assert.deepEqual(bandwidth.map(q=>q.total), [expected==='0' ? null : 25e6]);
    }
});

test('invalid quota fields cannot issue a partial patch', async () => {
    const {group, client, calls} = installFixture();
    const lifecycle = await loadLifecycle(client,group);
    const fields = groupQuotaFields(group, lifecycle.quotaResources);
    const values = {cpu:'0.0001',memory:'-1','nvidia.com/gpu':'1.2','egress-bandwidth':'0.0000001'};
    for (const field of fields) field.value=values[field.key];
    assert.equal(Object.keys(groupQuotaChanges(fields).errors).length,4);
    await assert.rejects(saveGroupQuotas(client,lifecycle,fields),/配额输入/);
    await assert.rejects(saveGroupQuotas(client,{kind:'workload'},fields),/配额来源/);
    assert.equal(calls.length,1);
});

test('quota editing requires founder, edit permission and a verified target, including at submit', async () => {
    const auth = {'w7.cc/role':'founder'};
    const {ctx, group, k8sproxy, patches} = await overviewFixture(auth);
    const source = installFixture();
    group.metadata.annotations = source.group.metadata.annotations;
    ctx.editable = true;
    await ctx.load();
    ctx.openQuota();
    assert.equal(ctx.canEditQuota,false);
    const get = k8sproxy.get;
    k8sproxy.get = async path => path.endsWith('/installs/store-config') ? {data:source.record} : get(path);
    await ctx.load();
    ctx.editable = false;
    ctx.openQuota();
    assert.equal(ctx.canEditQuota,false);
    ctx.editable = true;
    auth['w7.cc/role']='normal';
    ctx.openQuota();
    assert.equal(ctx.canConfigure,true);
    assert.equal(ctx.canEditQuota,false);
    assert.equal(ctx.editQuota,null);
    auth['w7.cc/role']='founder';
    ctx.openQuota();
    assert.equal(ctx.canEditQuota,true);
    assert.equal(ctx.quotaChanged,false);
    ctx.editQuota.fields[0].value='5';
    auth['w7.cc/role']='normal';
    assert.equal(await ctx.saveQuota(),false);
    assert.equal(patches.length,0);
    auth['w7.cc/role']='founder';
    ctx.openQuota();
    ctx.editQuota.fields[0].value='5';
    await ctx.saveQuota();
    assert.deepEqual(patches[0].body.spec,{scheduling:{resourceLimits:{resources:{cpu:'5'}}}});
    assert.equal(ctx.editQuota,null);
});

function bootstrapFixture(group) {
    const ref = {resource:'bootstrapinstalls',name:'platform-store',uid:'boot-id'};
    group.metadata.annotations = {'w7panel.com/addon-record':JSON.stringify(ref)};
    return {
        metadata:{name:ref.name,uid:ref.uid,resourceVersion:'33'},
        status:{appGroup:{name:group.metadata.name, namespace:'team'}},
        spec:{enabled:false,target:{namespace:'team',releaseName:'store'},scheduling:{resourceLimits:{resources:{cpu:'2'}}}},
    };
}

test('BootstrapInstall controls total quotas and the switch without exposing module configuration', async () => {
    const {ctx, group, k8sproxy, patches} = await overviewFixture({'w7.cc/role':'founder'});
    const record = bootstrapFixture(group);
    const path = '/apis/addon.w7panel.com/v1alpha1/bootstrapinstalls/platform-store';
    const get = k8sproxy.get;
    k8sproxy.get = async url => url === path ? {data:record} : get(url);
    ctx.editable = true;
    await ctx.load();
    ctx.openQuota();
    assert.equal(ctx.canConfigure,false);
    assert.equal(ctx.canBatch('start'),true);
    assert.equal(ctx.canBatch('stop'),false);
    assert.equal(ctx.canEditQuota,true);
    assert.equal(ctx.quotaSummary[0].total,2);
    assert.equal(ctx.editQuota.fields[0].value,'2');
    await ctx.checkQuotas();
    ctx.editQuota.fields[0].value='';
    ctx.editQuota.fields.find(f=>f.name==='带宽').value='15';
    assert.equal(await ctx.saveQuota(),true);
    assert.deepEqual(patches,[{path,body:{
        metadata:{uid:'boot-id',resourceVersion:'33'},
        spec:{scheduling:{resourceLimits:{resources:{cpu:'0','egress-bandwidth':'15M','ingress-bandwidth':'15M'}}}},
    }}]);
});

test('bootstrap default namespace, resolved release and CRD pruning are checked', async () => {
    const {group,client,calls} = installFixture();
    const record = bootstrapFixture(group);
    group.metadata.name='store';
    group.metadata.labels['w7panel.com/namespace']='default';
    delete record.spec.target.namespace;
    record.spec.target.releaseName='requested';
    record.status={appGroup:{name:'store',namespace:'default',releaseName:'store'}};
    client.get = async () => ({data:record});
    const target = await loadLifecycle(client,group,true);
    assert.equal(target.kind,'BootstrapInstall');
    assert.equal(target.enabled,false);
    client.patch = async () => undefined;
    await assert.rejects(setInstallEnabled(client,target,true),/未确认 BootstrapInstall 启停结果/);
    const fields=groupQuotaFields(group,target.quotaResources);
    fields[0].value='3';
    client.patch = async (path,body,options) => {
        calls.push({path,options});
        return {data:{spec:{target:record.spec.target}}};
    };
    await assert.rejects(saveGroupQuotas(client,target,fields),/BootstrapInstall CRD/);
    assert.equal(calls.length,1);
    assert.equal(calls[0].options.params.fieldValidation,'Strict');
});

test('a stale or unreadable declaration cannot redirect a quota write to AppGroup', async () => {
    for (const change of [
        r=>r.metadata.uid='replacement', r=>r.metadata.deletionTimestamp='now', r=>r.metadata.resourceVersion='',
        r=>r.spec.target.namespace='other', r=>delete r.status, r=>r.status={appGroup:{name:'team.other'}},
        r=>r.metadata.namespace='team',
        ()=>{throw {response:{status:404}};}, ()=>{throw {response:{status:403}};}, ()=>{throw new Error('offline');},
    ]) {
        const {group,client,calls} = installFixture();
        const record=bootstrapFixture(group);
        const get=async path=>{
            assert.ok(path.endsWith('/bootstrapinstalls/platform-store'));
            change(record);
            return {data:record};
        };
        const target=await loadLifecycle({...client,get},group,true);
        assert.equal(target,null);
        await assert.rejects(saveGroupQuotas(client,target,[]),/配额来源/);
        assert.equal(calls.length,0);
    }
});

function legacyQuotaClient(proxy, installs=[], bootstrap=[]) {
    const get=proxy.get;
    proxy.get=async path=>{
        if (path.endsWith('/installs/team.store')) throw {response:{status:404}};
        if (path.endsWith('/namespaces/team/installs')) return {data:{items:installs}};
        if (path.endsWith('/bootstrapinstalls')) return {data:{items:bootstrap}};
        return get(path);
    };
}

test('unmanaged groups edit only the changed limits and covered keys on the existing AppGroup', async () => {
    const {ctx,group,k8sproxy,patches,groupPath}=await overviewFixture({'w7.cc/role':'founder'});
    const policy=group.spec.scheduling;
    policy.queueingStrategy='Disabled';
    policy.nodeLabels={pool:'reserved'};
    policy.resourceLimits.coveredResources.push('vendor.io/device');
    Object.assign(policy.resourceLimits.resources,{'vendor.io/device':'2',pods:'5'});
    const before=structuredClone(policy);
    legacyQuotaClient(k8sproxy);
    ctx.editable=true;
    ctx.refreshQuotaRole();
    await ctx.load();
    ctx.openQuota();
    assert.equal(ctx.canConfigure,false);
    assert.equal(ctx.editQuota.record.kind,'AppGroup');
    const fields=Object.fromEntries(ctx.editQuota.fields.map(f=>[f.key,f]));
    fields.cpu.value='1.5';
    fields.memory.value='';
    fields['egress-bandwidth'].value='0';
    fields['nvidia.com/gpu'].value='1';
    assert.equal(await ctx.saveQuota(),true);
    assert.deepEqual(patches,[{path:groupPath,body:{
        metadata:{uid:'g-id',resourceVersion:'11'},
        spec:{scheduling:{resourceLimits:{
            coveredResources:['cpu','vendor.io/device','nvidia.com/gpu'],
            resources:{cpu:'1500m',memory:null,'nvidia.com/gpu':'1','egress-bandwidth':null,'ingress-bandwidth':null},
        }}},
    }}]);
    assert.deepEqual(policy,before);
});

test('an AppGroup without scheduling activates the two bandwidth keys on first edit', async () => {
    const {group,k8sproxy,patches}=await overviewFixture();
    delete group.spec.scheduling;
    legacyQuotaClient(k8sproxy);
    const target=await loadLifecycle(k8sproxy,group,true);
    await assert.rejects(setInstallEnabled(k8sproxy,target,false),/安装声明启停参数无效/);
    assert.equal(patches.length,0);
    const fields=groupQuotaFields(group);
    fields.find(f=>f.name==='带宽').value='50';
    await saveGroupQuotas(k8sproxy,target,fields);
    assert.deepEqual(patches[0].body.spec.scheduling,{
        queueingStrategy:'BestEffortFIFO',placementStrategy:'spread',
        resourceLimits:{coveredResources:['egress-bandwidth','ingress-bandwidth'],
            resources:{'egress-bandwidth':'50M','ingress-bandwidth':'50M'}},
    });
});

test('without a source annotation only a unique migrated declaration can receive the quota', async () => {
    const {group,k8sproxy}=await overviewFixture();
    const boot=bootstrapFixture(group);
    delete group.metadata.annotations;
    const {record}=installFixture();
    const installs=[],bootstrap=[boot];
    legacyQuotaClient(k8sproxy,installs,bootstrap);
    assert.equal((await loadLifecycle(k8sproxy,group,true)).kind,'BootstrapInstall');
    installs.push(record);
    assert.equal(await loadLifecycle(k8sproxy,group,true),null);
    boot.spec.target.namespace='elsewhere';
    const target=await loadLifecycle(k8sproxy,group,true);
    assert.equal(target.configurable,undefined);
    assert.equal(target.kind,'Install');
    assert.equal(target.path,'/apis/addon.w7panel.com/v1alpha1/namespaces/team/installs/store-config');
    k8sproxy.get=async()=>{throw {response:{status:403}};};
    assert.equal(await loadLifecycle(k8sproxy,group,true),null);
});

test('quota version conflict keeps changes visible and never retries against AppGroup', async () => {
    const {ctx, group, k8sproxy} = await overviewFixture({'w7.cc/role':'founder'});
    const source = installFixture();
    group.metadata.annotations = source.group.metadata.annotations;
    const get = k8sproxy.get;
    k8sproxy.get = async path => path.endsWith('/installs/store-config') ? {data:source.record} : get(path);
    const writes = [];
    k8sproxy.patch = async path => {writes.push(path); throw {response:{status:409}};};
    ctx.editable=true;
    await ctx.load();
    ctx.openQuota();
    ctx.editQuota.fields[0].value='5';
    assert.equal(await ctx.saveQuota(),false);
    assert.equal(ctx.editQuota.stale,true);
    assert.equal(ctx.editQuota.fields[0].value,'5');
    assert.equal(await ctx.saveQuota(),false);
    assert.deepEqual(writes,['/apis/addon.w7panel.com/v1alpha1/namespaces/team/installs/store-config']);
});

test('overview shows AppGroup runtime status even if workload details are unavailable', async () => {
    const {ctx, group, k8sproxy, workloadPath} = await overviewFixture();
    const runtime = group.status.runtime;
    runtime.ready = true;
    runtime.items[0].ready = true;
    const get = k8sproxy.get;
    k8sproxy.get = async path => {
        if (path === workloadPath) throw {response:{status:403}};
        return get(path);
    };
    await ctx.load();
    assert.equal(ctx.apps[0].status,'运行中');
    assert.equal(ctx.apps[0].app,null);
    assert.equal(ctx.readyText,'—');
    assert.equal(ctx.groupStatus,'运行中');
    runtime.isZeroReplicas = runtime.items[0].isZeroReplicas = true;
    await ctx.load();
    assert.equal(ctx.apps[0].status,'已停用');
    assert.equal(ctx.groupStatus,'已停用');
});

test('per-replica limits collapse only the two unrestricted values', async () => {
    const {ctx, app} = await overviewFixture();
    const limits = {};
    app.spec.template.spec.containers = [{resources:{limits}}];
    assert.equal(ctx.limitsText({app}), '不限制');
    limits.cpu = '500m';
    assert.equal(ctx.limitsText({app}), '0.5 核 · 不限制');
    limits.memory = '2Gi';
    assert.equal(ctx.limitsText({app}), '0.5 核 · 2 GB');
    delete limits.cpu;
    assert.equal(ctx.limitsText({app}), '不限制 · 2 GB');
    assert.equal(ctx.limitsText({app:null}), '—');
});

test('overview loads and edits the cluster group, keeps the release namespace and opens remote workloads', async () => {
    const {ctx, group, app, requests, patches, routes, events, groupPath, workloadPath} = await overviewFixture();
    await ctx.load();
    assert.equal(ctx.warning, '');
    assert.deepEqual(requests, [groupPath, ['/helm/releases/store','team'],
        ['/namespaces/team/appgroups/team.store/services'], '/apis/w7panel.com/v1alpha1/namespaces/team/microapps', workloadPath,
        '/apis/addon.w7panel.com/v1alpha1/namespaces/team/installs/team.store']);
    assert.equal(ctx.info.当前版本, '1.0');
    assert.equal(ctx.info.目标版本, '2.0');
    assert.equal(ctx.info.应用标题, '商店');
    assert.equal(ctx.apps[0].app, app);
    ctx.navigate(ctx.apps[0], 'files');
    assert.deepEqual(routes[0].query, {resourceNamespace:'worker-space'});
    assert.equal(routes[0].params.group, 'team.store');
    ctx.openInfo();
    ctx.editInfo.title = '新标题';
    await ctx.saveInfo();
    assert.deepEqual(patches, [{path:groupPath, body:{metadata:{resourceVersion:'11',uid:'g-id'},spec:{info:{title:'新标题'}}}}]);
    assert.equal(events[0][0], 'group-info-saved');
    assert.equal(events[0][1].spec.info.title, '新标题');
    app.metadata.labels = {'w7panel.com/group-name':'team.store'};
    app.metadata.annotations['meta.helm.sh/release-name'] = 'different';
    await ctx.load();
    assert.equal(ctx.apps[0].app, app);
    app.metadata.labels['w7panel.com/group-name'] = 'store';
    await ctx.load();
    assert.equal(ctx.apps[0].app, null);
    app.metadata.labels['w7panel.com/group-name'] = 'team.store';
    app.metadata.annotations['meta.helm.sh/release-namespace'] = 'someone-else';
    await ctx.load();
    assert.equal(ctx.apps[0].app, null);
});

test('overview uses live group membership for Services and MicroApps, including Helm lists', async () => {
    const {ctx, panelApi, k8sproxy} = await overviewFixture();
    const labels = {'w7panel.com/group-name':'team.store'};
    const web = {metadata:{name:'web',namespace:'shared',labels,uid:'web-1'}};
    const menu = {metadata:{name:'ui',namespace:'team',labels,uid:'ui-1'}};
    const manifest = JSON.stringify({kind:'List',items:[
        {apiVersion:'v1',kind:'Service',metadata:{name:'old-svc'}},
        {apiVersion:'w7panel.com/v1alpha1',kind:'MicroApp',metadata:{name:'old-menu'}},
        {apiVersion:'v1',kind:'ConfigMap',metadata:{name:'config'}},
    ]});
    panelApi.get = async path => path === '/namespaces/team/appgroups/team.store/services'
        ? {data:{data:[web]}} : {data:{manifest}};
    const get = k8sproxy.get;
    let selector;
    k8sproxy.get = async (path, opts) => {
        if (!path.endsWith('/microapps')) return get(path);
        selector = opts.params.labelSelector;
        return {data:{items:[menu,{metadata:{name:'store'}},{metadata:{name:'old-menu',labels:{'w7panel.com/group-name':'other'}}}]}};
    };
    await ctx.load();
    assert.equal(selector, 'w7panel.com/group-name=team.store');
    assert.deepEqual(ctx.resources.map(r => r.namespace + '/' + r.name), ['worker-space/api','team/config','shared/web','team/ui']);
    assert.equal(ctx.release.manifest, manifest);
    ctx.apis = {core:{v1:{Service:{resource:'services',scope:'Namespaced'}}}};
    ctx.$message.warning = msg => { ctx.warning = msg; };
    k8sproxy.get = async () => ({data:{metadata:{...web.metadata,uid:'replacement'}}});
    await ctx.openYaml(ctx.resources.find(row => row.kind === 'Service'));
    assert.match(ctx.warning, /资源归属/);
    assert.ok(!ctx.yamlData);
});

test('overview reuses the resolved AppGroup and preserves a dotted release name', async () => {
    const {ctx, group, requests} = await overviewFixture();
    const {appGroupIdentity} = await import('../src/utils/appgroup.ts');
    group.metadata.name = 'team.team.store';
    ctx.groupIdentity = {...appGroupIdentity(group,group.metadata.name),resource:group};
    assert.equal(ctx.releaseName, 'team.store');
    assert.equal(ctx.groupPath, '/apis/w7panel.com/v1alpha1/appgroups/team.team.store');
    await ctx.load();
    assert.deepEqual(requests[0], ['/helm/releases/team.store','team']);
    assert.equal(requests.filter(path=>typeof path === 'string' && path.includes('/appgroups/')).length, 0);
});

test('read-only overview reads Install resources without coveredResources and keeps group-only limits', async () => {
    const {ctx, group, k8sproxy} = await overviewFixture();
    const source = installFixture();
    group.metadata.annotations = source.group.metadata.annotations;
    group.status.scheduling = {resources:{allocated:{cpu:'800m'}}};
    source.record.spec.scheduling = {resourceLimits:{resources:{
        cpu:'2500m', memory:'1024Mi', 'nvidia.com/gpu':'2', 'egress-bandwidth':'40M', 'ingress-bandwidth':'40M', pods:5,
    }}};
    let reads = 0;
    const get = k8sproxy.get;
    k8sproxy.get = async path => {
        if (!path.endsWith('/installs/store-config')) return get(path);
        reads++;
        return {data:source.record};
    };
    await ctx.load();
    assert.equal(ctx.canConfigure, false);
    assert.deepEqual(ctx.quotaSummary.map(q => [q.name, formatResource(q.key, q.total)]), [
        ['CPU','2.5 核'], ['内存','1 GB'], ['GPU','2 个'], ['带宽','40 Mbps'], ['副本','5 个'],
    ]);
    assert.equal(ctx.quotas[0].total, 2.5);
    assert.equal(ctx.quotas[0].used, 0.8);
    assert.equal(reads, 1);
});

test('explicit zero clears an Install limit even before AppGroup reconciliation', async () => {
    const {group, row, client, record} = installFixture();
    record.spec.scheduling = {resourceLimits:{resources:{cpu:'0m',memory:0,'ingress-bandwidth':'0','egress-bandwidth':0}}};
    const lifecycle = await loadLifecycle(client,group);
    assert.ok(quotaSummary(group,lifecycle.quotaResources).every(q=>q.total===null));
    assert.ok(quotaRows(group,[row],lifecycle.quotaResources).every(q=>q.total===null));
    assert.equal(quotaSummary(group)[0].total,4);
});

test('resource dialog reads current Install quotas and rechecks them before saving', async () => {
    const {ctx, group, app, k8sproxy, patches} = await overviewFixture();
    const source = installFixture();
    group.metadata.annotations = source.group.metadata.annotations;
    app.metadata.labels = {'w7panel.com/identifie':'seller-api'};
    source.record.spec.scheduling = {resourceLimits:{resources:{cpu:'3'}}};
    const get = k8sproxy.get;
    k8sproxy.get = async path => path.endsWith('/installs/store-config') ? {data:structuredClone(source.record)} : get(path);
    ctx.editable = true;
    await ctx.load();
    assert.equal(ctx.quotaSummary[0].total,3);
    source.record.spec.scheduling.resourceLimits.resources.cpu = '2';
    const config = await loadInstallConfig(k8sproxy,group,ctx.apps[0],null,ctx.apps);
    const cpu = config.fields.find(f=>f.key==='cpu');
    assert.equal(cpu.total,2);
    cpu.value='1.5';
    assert.equal(previewResource(cpu,ctx.apps[0]).error,'超额');
    await assert.rejects(saveInstallConfig(k8sproxy,config),/超额/);
    cpu.value='1';
    group.spec.scheduling.resourceLimits.resources.cpu = '2';
    await ctx.checkQuotas(config);
    source.record.spec.scheduling.resourceLimits.resources.cpu = '1';
    await assert.rejects(ctx.checkQuotas(config),/配额或工作负载已变化/);
    k8sproxy.get = get;
    await assert.rejects(ctx.checkQuotas(config),/配额或工作负载已变化/);
    assert.equal(patches.length,0);
});

test('both configuration dialogs require edit access and a verified Install regardless of enabled state', async () => {
    const {ctx, group, k8sproxy} = await overviewFixture();
    const source = installFixture();
    group.metadata.annotations = source.group.metadata.annotations;
    const get = k8sproxy.get;
    k8sproxy.get = async path => path.endsWith('/installs/store-config') ? {data:source.record} : get(path);
    ctx.editable = true;
    assert.equal(ctx.canConfigure, false);
    for (const enabled of [true, false]) {
        source.record.spec.enabled = enabled;
        await ctx.load();
        assert.equal(ctx.canConfigure, true);
        for (const resources of [false, true]) {
            ctx.configure(ctx.apps[0], resources);
            assert.deepEqual(ctx.config, {record:ctx.apps[0], resources});
            ctx.config = null;
        }
    }
    ctx.editable = false;
    assert.equal(ctx.canConfigure, false);
    ctx.configure(ctx.apps[0]);
    ctx.configure(ctx.apps[0], true);
    assert.equal(ctx.config, null);
});

for (const kind of ['Install','BootstrapInstall']) {
    test(kind + ' lifecycle follows enabled and changes only that field, even with suspended or missing workloads', async () => {
        const {ctx, group, app, k8sproxy, patches} = await overviewFixture();
        const bootstrap = kind === 'BootstrapInstall';
        const source = installFixture();
        group.metadata.annotations = source.group.metadata.annotations;
        const record = bootstrap ? bootstrapFixture(group) : source.record;
        delete record.spec.enabled;
        const path = '/apis/addon.w7panel.com/v1alpha1/' + (bootstrap ? 'bootstrapinstalls/platform-store' : 'namespaces/team/installs/store-config');
        const get = k8sproxy.get;
        k8sproxy.get = async url => url === path ? {data:record} : get(url);
        k8sproxy.patch = async (url, body, options) => {
            patches.push({url, body, options});
            record.spec.enabled = body.at(-1).value;
            record.metadata.resourceVersion = '99';
            return {data:record};
        };
        await ctx.load();
        assert.equal(ctx.canBatch('stop'),false);
        ctx.editable = true;
        await ctx.load();
        assert.equal(ctx.canBatch('start'), false);
        assert.equal(ctx.canBatch('stop'), true);
        assert.equal(ctx.canBatch('restart'), true);
        ctx.confirmBatch('stop');
        assert.ok(ctx.dialog.content.includes(bootstrap ? 'BootstrapInstall「platform-store」' : 'Install「team/store-config」'));
        await ctx.dialog.onOk();
        assert.equal(ctx.error, undefined);
        assert.equal(ctx.groupStatus, '停用中');
        assert.ok(ctx.lifecycleTimer);
        assert.equal(ctx.canBatch('restart'), false);
        assert.equal(ctx.canBatch('stop'), false);
        assert.equal(ctx.canBatch('start'), true);
        app.metadata.annotations['addon.w7panel.com/resume'] = '{"0":2}';
        await ctx.load();
        assert.equal(ctx.groupStatus, '已停用');
        assert.equal(ctx.apps[0].suspended, true);
        assert.equal(ctx.canBatch('start'), true);
        group.status.runtime.items = [];
        await ctx.load();
        assert.equal(ctx.apps.length, 0);
        ctx.confirmBatch('start');
        await ctx.dialog.onOk();
        assert.equal(ctx.canBatch('stop'), true);
        assert.equal(ctx.canConfigure,!bootstrap);
        assert.equal(patches.length, 2);
        for (const [i, patch] of patches.entries()) {
            assert.equal(patch.url, path);
            assert.equal(patch.options.headers['Content-Type'], 'application/json-patch+json');
            assert.deepEqual(patch.body, [
                {op:'test',path:'/metadata/uid',value:bootstrap ? 'boot-id' : 'install-id'},
                {op:'test',path:'/metadata/resourceVersion',value:i ? '99' : bootstrap ? '33' : '98'},
                {op:'add',path:'/spec/enabled',value:i === 1},
            ]);
        }
    });
}

test('legacy Install is matched by name, while BootstrapInstall never targets a namespaced Install', async () => {
    const {group, client, record, calls} = installFixture();
    group.metadata.annotations = {};
    record.metadata.name = group.metadata.name;
    record.spec.enabled = false;
    const state = await loadLifecycle(client, group);
    assert.equal(state.kind, 'Install');
    assert.equal(state.enabled, false);
    assert.equal(state.path, '/apis/addon.w7panel.com/v1alpha1/namespaces/team/installs/team.store');
    group.metadata.annotations['w7panel.com/addon-record'] = JSON.stringify({resource:'bootstrapinstalls',name:'store',uid:'bootstrap'});
    assert.equal(await loadLifecycle(client,group),null);
    assert.equal(calls[1].path, '/apis/addon.w7panel.com/v1alpha1/bootstrapinstalls/store');
});

test('an Install conflict refreshes the switch without retrying, and restart still uses the workload', async () => {
    const {ctx, group, k8sproxy, workloadPath} = await overviewFixture();
    const source = installFixture();
    group.metadata.annotations = source.group.metadata.annotations;
    const get = k8sproxy.get;
    k8sproxy.get = async path => path.endsWith('/installs/store-config') ? {data:source.record} : get(path);
    const writes = [];
    k8sproxy.patch = async (path, body) => {
        writes.push({path,body});
        if (path !== workloadPath) {
            source.record.spec.enabled = false;
            throw {response:{status:409}};
        }
    };
    ctx.editable = true;
    await ctx.load();
    ctx.confirmBatch('restart');
    await ctx.dialog.onOk();
    assert.equal(writes[0].path, workloadPath);
    assert.ok(writes[0].body.spec.template.metadata.annotations['kubectl.kubernetes.io/restartedAt']);
    ctx.confirmBatch('stop');
    await ctx.dialog.onOk();
    assert.match(ctx.error, /Install 已变化/);
    assert.equal(writes.length, 2);
    assert.equal(ctx.canBatch('start'), true);
    assert.equal(ctx.canBatch('stop'), false);
    ctx.confirmBatch('start');
    await ctx.load();
    await ctx.dialog.onOk();
    assert.equal(writes.length, 2);
});

test('unmanaged groups use replica start and stop in the workload namespace', async () => {
    const {ctx, k8sproxy, patches, workloadPath, app} = await overviewFixture();
    legacyQuotaClient(k8sproxy);
    ctx.editable = true;
    await ctx.load();
    assert.equal(ctx.warning, '');
    assert.equal(ctx.canConfigure, false);
    assert.equal(ctx.canBatch('stop'), true);
    ctx.confirmBatch('stop');
    await ctx.dialog.onOk();
    assert.equal(patches[0].path, workloadPath);
    assert.equal(patches[0].body.spec.replicas, 0);
    app.spec.replicas = 0;
    Object.assign(app.metadata.annotations, patches[0].body.metadata.annotations);
    await ctx.load();
    assert.equal(ctx.canBatch('start'), true);
    ctx.confirmBatch('start');
    await ctx.dialog.onOk();
    assert.equal(ctx.error, undefined);
    assert.equal(patches.length, 2);
    assert.equal(patches[1].path, workloadPath);
    assert.equal(patches[1].body.spec.replicas, 2);
});

test('a migrated BootstrapInstall can start without founder quota access and without a source annotation', async () => {
    const {ctx,group,app,k8sproxy,patches} = await overviewFixture({'w7.cc/role':'normal'});
    const record = bootstrapFixture(group);
    delete group.metadata.annotations;
    legacyQuotaClient(k8sproxy,[],[record]);
    app.metadata.annotations['addon.w7panel.com/resume']='{"0":2}';
    ctx.editable = true;
    ctx.refreshQuotaRole();
    k8sproxy.patch = async (path,body) => {
        patches.push({path,body});
        record.spec.enabled = body.at(-1).value;
        return {data:record};
    };
    await ctx.load();
    assert.equal(ctx.canEditQuota,false);
    assert.equal(ctx.canConfigure,false);
    assert.equal(ctx.groupStatus,'已停用');
    ctx.confirmBatch('start');
    await ctx.dialog.onOk();
    assert.equal(patches.length,1);
    assert.equal(patches[0].path,'/apis/addon.w7panel.com/v1alpha1/bootstrapinstalls/platform-store');
    assert.deepEqual(patches[0].body.at(-1),{op:'add',path:'/spec/enabled',value:true});
    assert.equal(ctx.groupStatus,'启动中');
    delete app.metadata.annotations['addon.w7panel.com/resume'];
    await ctx.load();
});

test('BootstrapInstall conflicts refresh the switch and permission failures never retry on a workload', async () => {
    const {ctx,group,k8sproxy,patches,workloadPath} = await overviewFixture();
    const record = bootstrapFixture(group);
    record.spec.enabled = true;
    const path = '/apis/addon.w7panel.com/v1alpha1/bootstrapinstalls/platform-store';
    const get = k8sproxy.get;
    k8sproxy.get = async url => url === path ? {data:record} : get(url);
    let status = 403;
    k8sproxy.patch = async url => {
        patches.push(url);
        if (url === workloadPath) return;
        if (status === 409) record.spec.enabled = false;
        throw {response:{status}};
    };
    ctx.editable = true;
    await ctx.load();
    ctx.confirmBatch('restart');
    await ctx.dialog.onOk();
    ctx.confirmBatch('stop');
    await ctx.dialog.onOk();
    assert.match(ctx.error,/没有修改 BootstrapInstall 的权限/);
    status = 409;
    ctx.confirmBatch('stop');
    await ctx.dialog.onOk();
    assert.match(ctx.error,/BootstrapInstall 已变化/);
    assert.equal(ctx.canBatch('start'),true);
    assert.equal(ctx.canBatch('restart'),false);
    assert.deepEqual(patches,[workloadPath,path,path]);
});

for (const scenario of ['forbidden', 'missing reference', 'UID mismatch', 'invalid annotation', 'network failure']) {
    test(scenario + ' never redirects a declared switch to replica patches', async () => {
        const {ctx, group, k8sproxy, patches} = await overviewFixture();
        const get = k8sproxy.get;
        ctx.editable = true;
        for (const bootstrap of [false,true]) {
            const source = installFixture();
            group.metadata.annotations = source.group.metadata.annotations;
            const record = bootstrap ? bootstrapFixture(group) : source.record;
            if (scenario === 'invalid annotation') group.metadata.annotations['w7panel.com/addon-record'] = '{';
            k8sproxy.get = async path => {
                if (!path.includes('/addon.w7panel.com/')) return get(path);
                if (scenario === 'network failure') throw new Error('Network Error');
                if (scenario === 'UID mismatch') {
                    record.metadata.uid = 'other';
                    return {data:record};
                }
                throw {response:{status:scenario === 'forbidden' ? 403 : 404}};
            };
            await ctx.load();
            assert.match(ctx.warning,/无法确认应用来源/);
            assert.equal(ctx.canConfigure,false);
            assert.deepEqual(ctx.quotaSummary,quotaSummary(group));
            ctx.config = null;
            ctx.configure(ctx.apps[0]);
            ctx.configure(ctx.apps[0],true);
            assert.equal(ctx.config,null);
            for (const action of ['start','stop']) {
                assert.equal(ctx.canBatch(action),false);
                ctx.confirmBatch(action);
                assert.equal(ctx.dialog,undefined);
            }
            assert.equal(patches.length,0);
        }
    });
}

test('legacy default Install without a receipt requires a verified source UID', async () => {
    const { group, row, client, record } = installFixture();
    group.metadata.name = 'legacy.v2';
    group.metadata.labels['w7panel.com/namespace'] = 'default';
    const ref = JSON.parse(group.metadata.annotations['w7panel.com/addon-record']);
    record.metadata.namespace = ref.namespace = 'default';
    group.metadata.annotations['w7panel.com/addon-record'] = JSON.stringify(ref);
    delete record.status;
    assert.equal((await loadLifecycle(client, group))?.configurable, true);
    assert.equal((await loadInstallConfig(client, group, row)).module, 'Seller_API');
    record.metadata.uid = 'replaced';
    assert.equal(await loadLifecycle(client, group), null);
    record.metadata.uid = ref.uid;
    record.status = {appGroup:{name:'other', namespace:'default'}};
    assert.equal(await loadLifecycle(client, group), null);
    delete group.metadata.annotations;
    record.metadata.name = group.metadata.name;
    delete record.status;
    record.spec.releaseName = 'other';
    assert.equal(await loadLifecycle(client, group), null);
    assert.equal(await loadLifecycle(client, group, true), null);
    await assert.rejects(loadInstallConfig(client, group, row), /不匹配/);
    record.status = {appGroup:{name:group.metadata.name, namespace:'default'}};
    assert.equal((await loadLifecycle(client, group))?.name, 'legacy.v2');
    record.metadata.name = 'other';
    assert.equal(await loadLifecycle(client, group), null);
});
