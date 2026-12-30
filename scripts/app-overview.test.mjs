import test from 'node:test';
import assert from 'node:assert/strict';
import {
    batchPatch, collectResources, readInstall, loadAppInstallation, loadDetailInstallRows, matchInstallConfigs, bindInstalledModules, capturedConfigs, installChanges, loadLifecycle, formatResource, perPod, previewResource,
    observeGroupUsage, quantity, quotaRows, quotaSummary, quotaAfterStart, podResourcePatch, saveInstallConfig, workloadRow,
    loadClusterTotals, podSliderMaxima, loadPodQuotaContext, previewPodResources, savePodResources, quotaUsage,
    groupQuotaForm, groupQuotaChanges, saveGroupQuotas, setInstallEnabled,
} from '../src/utils/app-overview.mjs';
import { podResourceMinima, resourceForm } from '../src/utils/workload-resources.mjs';

const sellerParams = [
    {name:'PORT', title:'端口', required:true}, {name:'LOCKED', lock:true},
    {name:'LIMIT', type:'resource-cpu'}, {name:'INTERNAL', hidden:true},
];

function configSource(startParams) {
    return {repoUrl:'https://example.test/seller',panel:{async get(path) {
        if (path !== '/zpk/config') throw new Error(path);
        return {data:[{identifie:'seller-api',startParams}]};
    }}};
}

async function snapshotFor(client, group, panel) {
    const snapshot = await readInstall(client, group);
    if (panel) {
        const params = { repoUrl: snapshot.repoUrl, namespace: snapshot.record.namespace };
        snapshot.modules = (await panel.get('/zpk/config', { params })).data;
    } else {
        // Minimal store fixtures for the path, quota and matching tests.
        snapshot.modules = snapshot.spec.installOptions.map(option => {
            const entries = option.envkv || option.envKv || [];
            const names = new Set(Array.isArray(entries) ? entries.map(e => e.name) : []);
            const sellerApi = option.identifie?.toLowerCase().replaceAll('_', '-') === 'seller-api';
            if (sellerApi) names.add('PORT');
            const startParams = [...names].map(name => (sellerApi && sellerParams.find(p => p.name === name)) || {name});
            return { identifie: option.identifie, startParams };
        });
    }
    return snapshot;
}

async function loadInstallConfig(client, group, row, chart, apps, panel) {
    const items = await loadInstallConfigs(client, group, apps || [row], chart, panel);
    const item = items.find(entry => entry.row === row);
    if (!item) throw new Error('该工作负载没有对应的 Install 模块');
    const config = apps ? item.resources : item.startup;
    if (item.error || config.error) throw new Error(item.error || config.error);
    return config;
}

async function loadInstallConfigs(client, group, apps, chart, panel) {
    return matchInstallConfigs(await snapshotFor(client, group, panel), group, apps, chart);
}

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

async function resourceEditor(row, group, apps = [row], memory = '3072') {
    const {group: installGroup, client, record, calls} = installFixture();
    record.spec.installOptions = [{replicas:2,envkv:[
        {name:'W7_RESOURCE_CPU',value:'2'}, {name:'W7_RESOURCE_MEMORY',value:memory},
        {name:'W7_RESOURCE_GPU',value:''}, {name:'W7_RESOURCE_BANDWIDTH',value:'40'},
    ]}];
    const config = await loadInstallConfig(client,{...group,metadata:installGroup.metadata},row,null,apps);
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
    assert.equal(formatResource('memory', quantity('unknown')), '-');
    assert.equal(formatResource('cpu', quantity('250m')), '0.25 核');
});

test('resource editor opens a 1024 MB limit as 1 GB without changing its byte value', async () => {
    const { row, group } = fixture();
    const {config} = await resourceEditor(row, group, [row], '2048');
    const field = config.fields.find(f => f.key === 'memory');
    assert.equal(field.unit, 'GB');
    assert.equal(field.value, '1');
    assert.equal(previewResource(field, row).number, quantity('1024Mi'));
});

test('quota summary only shows configured limits and ignores allocation and usage', () => {
    const { group } = fixture();
    const summary = quotaSummary(group);
    assert.deepEqual(summary.map(item => [item.name, item.total == null ? null : formatResource(item.key, item.total)]),
        [['CPU', '4 核'], ['内存', '8 GB'], ['带宽', '100 Mbps'], ['系统盘', null], ['并发数', null]]);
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

test('Pod sliders use enabled group quotas, the stricter bandwidth direction and per-resource defaults', () => {
    const defaults = { cpu: 16, memory: quantity('64Gi'), up: 2000e6, disk: quantity('2048Gi') };
    assert.deepEqual(podSliderMaxima({}), defaults);
    const { group } = fixture();
    const limits = group.spec.scheduling.resourceLimits;
    limits.coveredResources.push('rootfs-disk-size');
    Object.assign(limits.resources, {
        cpu: '750m', memory: '512Mi', 'rootfs-disk-size': '10Gi', 'ingress-bandwidth': '50M',
    });
    assert.deepEqual(podSliderMaxima(group), { cpu: 0.75, memory: quantity('512Mi'), up: 50e6, disk: quantity('10Gi') });
    limits.coveredResources = ['memory', 'ingress-bandwidth', 'rootfs-disk-size'];
    Object.assign(limits.resources, { memory: '0', 'ingress-bandwidth': '3G', 'rootfs-disk-size': 'invalid' });
    assert.deepEqual(podSliderMaxima(group), { ...defaults, up: 3e9 });
    limits.coveredResources = ['egress-bandwidth'];
    assert.deepEqual(podSliderMaxima(group), { ...defaults, up: 100e6 });
});

test('Pod prediction reuses the edited allocation and compares both bandwidth directions without scaling', async () => {
    const { group, app, row } = fixture();
    const limits = group.spec.scheduling.resourceLimits;
    limits.coveredResources.push('pods');
    Object.assign(limits.resources, { cpu: '8', memory: '16Gi', pods: '12', 'egress-bandwidth': '300M', 'ingress-bandwidth': '220M' });
    group.status = { scheduling: { resources: { allocated: { cpu: '4', memory: '5Gi', pods: '2',
        'egress-bandwidth': '60M', 'ingress-bandwidth': '60M' } } } };
    app.spec.template.spec.containers = [];
    app.spec.template.spec.resources = { limits: { cpu: '500m', memory: '1Gi' } };
    const original = structuredClone(app);
    const form = resourceForm(app.spec.template.spec.resources, app.spec.template.metadata.annotations);
    const context = await loadPodQuotaContext(null, group, app, [row]);
    assert.equal(context.replicaMax, 12);
    assert.deepEqual(context.remaining, { cpu: 5, memory: quantity('13Gi'), up: 280e6, down: 200e6, pods: 12 });
    const current = previewPodResources(context, form);
    assert.equal(current.fields.cpu.total, 1);
    assert.deepEqual(current.exceeded, []);
    const fit = previewPodResources(context, form, 10);
    assert.deepEqual(fit.exceeded, []);
    assert.equal(fit.fields.down.status, '正常');
    form.cpu = '400';
    const forecast = previewPodResources(context, form, 12);
    assert.equal(forecast.fields.memory.total, quantity('12Gi'));
    assert.equal(forecast.fields.up.status, '正常');
    assert.equal(forecast.fields.down.total, 240e6);
    assert.deepEqual(forecast.exceeded, ['带宽']);
    assert.deepEqual(forecast.actualExceeded, []);
    assert.deepEqual(app, original);
    assert.deepEqual(podResourcePatch(row, form, quotaRows(group, [row])), {
        spec: { template: { spec: { resources: { limits: { cpu: '400m' } } } } },
    });
    form.down = '';
    assert.match(previewPodResources(context, form).error, /大于 0 的带宽/);
});

test('Pod forecast distinguishes desired, admitted and hypothetical replicas', async () => {
    const { group, app, row } = fixture('Deployment', 0);
    group.spec.scheduling.resourceLimits.coveredResources.push('pods');
    group.spec.scheduling.resourceLimits.resources.pods = '3';
    group.status = { scheduling: {
        items: [{ name: 'api', uid: 'id', phase: 'Queued', desiredReplicas: 2 }],
        resources: { allocated: { memory: '5Gi', pods: '1' } },
    } };
    const form = resourceForm(undefined, app.spec.template.metadata.annotations);
    const context = await loadPodQuotaContext(null, group, app, [row]);
    assert.equal(context.remaining.memory, quantity('3Gi'));
    assert.equal(context.replicaMax, 3);
    assert.equal(context.remaining.pods, 2);
    const current = previewPodResources(context, form);
    assert.equal(current.fields.memory.total, quantity('3Gi'));
    assert.deepEqual(current.exceeded, []);
    assert.deepEqual(previewPodResources(context, form, 3).exceeded, ['内存', '副本']);
    form.memory = '2';
    const smaller = previewPodResources(context, form, 1);
    assert.deepEqual(smaller.exceeded, []);
    assert.deepEqual(smaller.actualExceeded, ['内存']);
    assert.throws(() => podResourcePatch(context.row, form, quotaRows(group, [context.row])), /内存将超出配额/);
    form.memory = '1';
    assert.match(previewPodResources(context, form).error, /内存.*容器限制之和/);
});

test('detail quota preview reads only siblings, counts same names in other namespaces and flags an unreadable one', async () => {
    const { group, app, other, k8sproxy, otherPath } = await selectionFixture(['app/apps/edit']);
    const paths = [];
    const client = { get(path, options) { paths.push(path); return k8sproxy.get(path, options); } };
    const context = await loadPodQuotaContext(client, group, app);
    assert.deepEqual(paths, [otherPath]);
    assert.equal(context.remaining.cpu, 4 - perPod(other, 'cpu') * other.spec.replicas);
    const form = resourceForm(undefined, app.spec.template.metadata.annotations);
    const unreadable = await loadPodQuotaContext({ get() { throw new Error('forbidden'); } }, group, app);
    assert.equal(previewPodResources(unreadable, form).unknown, true);
    group.spec.scheduling.resourceLimits.coveredResources = [];
    const unlimited = await loadPodQuotaContext(null, group, app, []);
    assert.equal(unlimited.replicaMax, undefined);
    assert.deepEqual(unlimited.remaining, {});
    assert.deepEqual(previewPodResources(unlimited, form, 500).exceeded, []);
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
    group.status = { scheduling: { resources: { allocated: { memory: '5Gi', cpu: '3000m' }, used: { memory: '12Gi' } } } };
    group.spec.scheduling.resourceLimits.resources['ingress-bandwidth'] = '60M';
    const quotas = quotaRows(group, [row]);
    const mem = quotas.find(f => f.key === 'memory');
    assert.equal(mem.allocated, quantity('5Gi'));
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
    record.spec.repoUrl = 'https://example.test/seller';
    const panel = {async get() { return {data:[{identifie:'seller-api',startParams:[
        {type:'resource-memory',name:'CUSTOM_RAM'}, {type:'resource-gpu',name:'CARDS'},
        {type:'resource-bandwidth',name:'SPEED'},
    ]}]}; }};
    const chart = {'seller-api':{resourceConfig:{parameters:{cpu:'WRONG_CPU',memory:'WRONG_RAM'}}}};
    const config = await loadInstallConfig(client, group, row, chart, [row], panel);
    assert.deepEqual(config.fields.map(f => [f.param,f.value,f.unit]), [
        ['W7_RESOURCE_CPU','1.5','核'], ['CUSTOM_RAM','1','GB'], ['CARDS','','个'], ['SPEED','','Mbps'],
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

test('ZPK-only resources start blank and support new arrays and Install conflicts without workload writes', async () => {
    const {row, group, client, calls, record} = installFixture();
    record.spec.installOptions = [{identifie:'seller-api', replicas:1}];
    record.spec.repoUrl = 'https://example.test/seller';
    const panel = {async get() { return {data:[{identifie:'seller-api',startParams:[{type:'resource-memory',name:'RAM'}]}]}; }};
    delete group.spec.scheduling;
    const config = await loadInstallConfig(client, group, row, null, [row], panel);
    assert.equal(config.fields.length,1);
    assert.equal(config.fields[0].value,'');
    config.fields[0].value = '512';
    await saveInstallConfig(client, config);
    assert.deepEqual(calls[1].body.at(-1),{op:'add',path:'/spec/installOptions/0/envkv',value:[{name:'RAM',value:'512'}]});
    client.patch = async path => { calls.push({path}); throw {response:{status:409}}; };
    await assert.rejects(saveInstallConfig(client,config),err=>err.response.status===409);
    assert.deepEqual(calls.map(c=>c.path),Array(3).fill(config.path));
});

test('resource inputs ignore Chart declarations and workload or AppGroup start-params', async () => {
    const {row,group,client,calls,record} = installFixture();
    const option = record.spec.installOptions[1];
    option.envkv = [{name:'PORT',value:'80'},{name:'LIMIT',value:'10'}];
    group.metadata.annotations['w7.cc/start-params'] = JSON.stringify([{type:'resource-cpu',name:'ROOT_CPU'}]);
    row.app.metadata.annotations['w7.cc/start-params'] = JSON.stringify([{type:'resource-cpu',name:'LIMIT'}]);
    const {panel} = configSource([{name:'PORT',title:'端口'},{name:'LIMIT'}]);
    const chart = {app:{identify:'seller'},resourceConfig:{parameters:{memory:'ROOT_RAM'}},
        'seller-api':{resourceConfig:{parameters:{memory:'CHILD_RAM'}}}};
    const config = await loadInstallConfig(client,group,row,chart,[row],panel);
    assert.deepEqual(config.fields,[]);
    await saveInstallConfig(client,config);
    assert.equal(calls.length,1);
    row.app.metadata.annotations['w7.cc/start-params'] = 'invalid';
    option.helmValues = {W7_RESOURCE_CPU:'2'};
    const [item] = await loadInstallConfigs(client,group,[row],chart,panel);
    assert.equal(item.startup.error,undefined);
    assert.equal(item.startup.fields[0].title,'端口');
    assert.deepEqual(item.resources.fields.map(f=>[f.param,f.value]),[['W7_RESOURCE_CPU','2']]);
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
    await assert.rejects(saveInstallConfig(client,config), /CPU 精度最多为 0\.001 核/);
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

test('batch can add the first resource limits from the matching ZPK schema without any group quota', async () => {
    const {row,group,record,client,calls} = installFixture();
    delete group.spec.scheduling;
    row.app.metadata.annotations = {};
    record.spec.repoUrl = 'https://example.test/shop';
    record.spec.installOptions[1] = {identifie:'Seller_API',replicas:2};
    const panel = {async get() {
        return {data:[
            {identifie:'seller',startParams:[{type:'resource-cpu',name:'ROOT_CPU'}]},
            {identifie:'seller-api',startParams:[
                {type:'resource-cpu',name:'CORES'}, {type:'resource-memory',name:'RAM'},
                {type:'resource-gpu',name:'CARDS'}, {type:'resource-bandwidth',name:'SPEED'},
            ]},
        ]};
    }};
    const [{resources}] = await loadInstallConfigs(client,group,[row],null,panel);
    assert.deepEqual(resources.fields.map(field=>field.param),['CORES','RAM','CARDS','SPEED']);
    assert.ok(resources.fields.every(field=>field.total===null && field.value===''));
    resources.fields.forEach((field,i)=>{ field.value=['16','32768','2','200'][i]; });
    await saveInstallConfig(client,[resources]);
    assert.deepEqual(calls[1].body.at(-1),{op:'add',path:'/spec/installOptions/1/envkv',value:[
        {name:'CORES',value:'32'}, {name:'RAM',value:'65536'},
        {name:'CARDS',value:'2'}, {name:'SPEED',value:'400'},
    ]});
});

test('zero and missing group quotas allow setting or clearing limits while positive quotas still apply', async () => {
    const {row, group} = fixture();
    const limits = group.spec.scheduling.resourceLimits;
    limits.resources = {cpu:'0m',memory:'8Gi','egress-bandwidth':0,'ingress-bandwidth':'0M'};
    const {config,client,calls} = await resourceEditor(row,group);
    const [cpu, memory, gpu, bandwidth] = config.fields;
    assert.deepEqual(quotaSummary(group).map(q=>q.total),[null,quantity('8Gi'),null,null,null]);
    cpu.value='100';
    memory.value='5';
    gpu.value='2';
    bandwidth.value='';
    assert.deepEqual(installChanges([config]).map(c=>c.error),['','超额','','']);
    await assert.rejects(saveInstallConfig(client,config), /内存：超额/);
    memory.value=memory.initial;
    await saveInstallConfig(client,config);
    assert.deepEqual(calls[1].body.filter(op=>op.op==='add').map(op=>[op.path,op.value]),[
        ['/spec/installOptions/0/envkv/0/value','200'], ['/spec/installOptions/0/envkv/2/value','2'],
        ['/spec/installOptions/0/envkv/3/value',''],
    ]);
});

test('a single bandwidth parameter enforces both ingress and egress quotas', async () => {
    const { row, group } = fixture();
    group.spec.scheduling.resourceLimits.resources['ingress-bandwidth']='60M';
    group.spec.scheduling.resourceLimits.resources['egress-bandwidth']='0';
    assert.deepEqual(quotaSummary(group).filter(q=>q.name.includes('带宽')).map(q=>[q.name,q.total]), [['上行带宽',null],['下行带宽',60e6]]);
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
    assert.deepEqual(calls[1].body.at(-1),{op:'add',path:'/spec/installOptions/0/envkv/3/value',value:'60'});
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
    assert.equal(memory.allocated, 0);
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

test('workload detail selects the matching Install module and does not mix in stale environment values', async () => {
    const { group, client, row, record } = installFixture();
    const option = record.spec.installOptions[1];
    option.envkv = [
        {name:'PORT',value:'8081'}, {name:'INTERNAL',value:'hidden'}, {name:'KEY',value:'reference'},
        {name:'PASSWORD',value:'sensitive'}, {name:'COUNT',value:'0'}, {name:'EMPTY',value:''},
    ];
    option.helmValues = {PORT:'9090', unrelated:'not-a-param'};
    const {installOptions} = await loadAppInstallation(client, group);
    const rows = await loadDetailInstallRows(row.app, {group, installOptions, ...configSource(sellerParams)});
    assert.deepEqual(rows.map(f => [f.title,f.value,f.copyValue]), [
        ['端口','9090','9090'], ['KEY','引用值',''], ['PASSWORD','••••••',''], ['COUNT','0','0'], ['EMPTY','',''],
    ]);
    assert.doesNotMatch(JSON.stringify(rows), /sensitive|reference|not-a-param|hidden/);
    assert.equal(rows[2].readSecret(), 'sensitive');
    assert.equal(rows[1].readSecret, undefined);
});

test('only placeholders fall back to the deployed value and copying uses the resolved result', async () => {
    const {group, row:{app}, record:{spec:{installOptions}}} = installFixture();
    const config = configSource([
        {name:'SITE', module_name:'db', values_text:'default.invalid'},
        {name:'URL', module_name:'db', values_text:'mysql://%HOST%:%PORT%'},
        {name:'AUTH', module_name:'db', type:'password', values_text:'%PASSWORD%'},
    ]);
    app.spec.template.spec.containers[0].env = [
        {name:'SITE',value:'db.team.svc.cluster.local'}, {name:'URL',value:'mysql://db.team.svc.cluster.local:3306'}, {name:'AUTH',value:'actual-secret'},
        {name:'EMPTY',value:'old'}, {name:'SAVED',value:'old'},
    ];
    installOptions[1].envkv = [
        {name:'SITE',value:'%HOST%'}, {name:'URL',value:'mysql://%HOST%:%PORT%'},
        {name:'AUTH',value:'%PASSWORD%'}, {name:'EMPTY'}, {name:'SAVED',value:'current'},
    ];
    for (const separateUnit of [true, false]) {
        const rows = await loadDetailInstallRows(app,{group,installOptions,...config,separateUnit});
        assert.deepEqual(rows.map(r=>r.value), ['db.team.svc.cluster.local','mysql://db.team.svc.cluster.local:3306','••••••','','current']);
        assert.equal(rows[1].copyValue,rows[1].value);
        assert.equal(rows[2].readSecret(),'actual-secret');
        assert.doesNotMatch(JSON.stringify(rows),/actual-secret|%HOST%/);
    }
});

test('overview and detail recover missing dependency declarations without importing artifact defaults', async () => {
    const { group, row:{app}, record, client } = installFixture();
    record.spec.repoUrl = 'https://example.test/seller?version=1';
    const env = [{name:'REDIS_HOST',value:'%HOST%'}, {name:'REDIS_PORT',value:'%PORT%'},
        {name:'AUTH',value:'%PASSWORD%'}, {name:'EMPTY'}, {name:'HIDDEN',value:'%HOST%'}];
    record.spec.installOptions[1].envkv = env;
    app.spec.template.spec.containers[0].env = env;
    const installation = await loadAppInstallation(client,group);
    const calls = [];
    const panel = {async get(path, { params }) {
        calls.push([path, params]);
        if (path === '/zpk/config') return {data:[
            {identifie:'seller',startParams:[{name:'REDIS_HOST',module_name:'wrong'}]},
            {identifie:'seller-api',startParams:[
                {name:'REDIS_HOST',module_name:'w7_redis'}, {name:'REDIS_PORT',module_name:'w7_redis'},
                {name:'AUTH',module_name:'w7_redis'}, {name:'EMPTY',values_text:'default'},
                {name:'HIDDEN',module_name:'w7_redis',hidden:true}, {name:'EXTRA',values_text:'default'},
            ]},
        ]};
        return {data:{installed:true, envs:{HOST:'redis.internal',PORT:'6379',PASSWORD:'private-value'}}};
    }};
    const options = {...installation, group, panel, cache:new Map()};
    const [overview, detail] = await Promise.all([
        loadDetailInstallRows(app,{...options,separateUnit:true}),
        loadDetailInstallRows(app,options),
    ]);
    for (const rows of [overview, detail]) {
        assert.deepEqual(rows.map(r=>[r.title,r.value,r.copyValue]),[
            ['REDIS_HOST','redis.internal','redis.internal'], ['REDIS_PORT','6379','6379'],
            ['AUTH','••••••',''], ['EMPTY','',''],
        ]);
        assert.equal(rows[2].readSecret(),'private-value');
        assert.doesNotMatch(JSON.stringify(rows),/private-value/);
    }
    assert.deepEqual(calls,[
        ['/zpk/config',{repoUrl:'https://example.test/seller?version=1&configuration_only=true',namespace:'team'}],
        ['/zpk/out-depends/env',{identifie:'w7_redis',namespace:'team',groupName:''}],
    ]);
    assert.equal(env[1].value,'%PORT%');
});

test('overview and detail use config definitions despite conflicting workload annotations', async () => {
    const {group, row:{app}, record:{spec:{installOptions}}} = installFixture();
    const option = installOptions[1];
    const calls = [];
    const panel = {async get(path, {params}) {
        calls.push([path,params]);
        return {data:[
            {identifie:'seller',startParams:[{name:'MODE',title:'其他模块'}]},
            {identifie:'seller-api',startParams:[
                {name:'PORT',title:'制品端口'}, {name:'MODE',title:'运行模式',description:'模式说明',value:'dev'},
                {name:'EMPTY',title:'备注',values_text:'default'}, {name:'KEY',title:'引用密钥'},
                {name:'AUTH',title:'认证信息',type:'password'}, {name:'HIDDEN',hidden:true}, {name:'EXTRA',value:'default'},
            ]},
        ]};
    }};
    app.metadata.annotations['w7.cc/start-params'] = JSON.stringify([
        {name:'PORT', title:'旧端口', hidden:true}, {name:'MODE',title:'旧标题'}, {name:'EMPTY',value:'旧默认值'},
    ]);
    const options = {group,installOptions,panel,repoUrl:'https://example.test/seller',cache:new Map()};
    option.envkv = [{name:'PORT',value:'8181'}];
    assert.equal((await loadDetailInstallRows(app,options))[0].title,'制品端口');
    assert.equal(calls.length,1);
    option.envkv.push({name:'MODE',value:'prod'},{name:'EMPTY'},{name:'KEY'},{name:'AUTH',value:'private-value'},{name:'HIDDEN',value:'internal'});
    const results = await Promise.all([loadDetailInstallRows(app,{...options,separateUnit:true}),loadDetailInstallRows(app,options)]);
    for (const rows of results) {
        assert.deepEqual(rows.map(r=>[r.title,r.value]),[
            ['制品端口','8181'],['运行模式','prod'],['备注',''],['引用密钥','引用值'],['认证信息','••••••'],
        ]);
        assert.equal(rows[1].description,'模式说明');
        assert.doesNotMatch(JSON.stringify(rows),/private-value|internal|default/);
    }
    assert.deepEqual(calls,[['/zpk/config',{repoUrl:'https://example.test/seller?configuration_only=true',namespace:'team'}]]);
});

test('schema fallback preserves concrete and referenced values on missing or ambiguous modules', async () => {
    const {group, row:{app}, record:{spec:{installOptions}}} = installFixture();
    group.spec.install = {zpkUrl:'https://example.test/seller'};
    const option = installOptions[1];
    option.envkv = [{name:'HOSTNAME',value:'db.test'}, {name:'KEY',value:'%HOST%'}, {name:'EMPTY'}];
    const calls = [];
    const schema = {identifie:'Seller_API',startParams:[{name:'REDIS_PORT',module_name:'redis'}]};
    let modules;
    const panel = {async get(path) {
        calls.push(path);
        if (!modules) throw new Error('unavailable');
        return {data:modules};
    }};
    const load = () => loadDetailInstallRows(app,{group,installOptions,panel});
    assert.deepEqual((await load()).map(r=>r.value),['db.test','引用值','']);
    assert.deepEqual(calls,['/zpk/config']);
    option.envkv.push({name:'REDIS_PORT',value:'%PORT%'});
    for (modules of [null, [schema,schema], [{...schema,identifie:'different'}]]) {
        const rows = await load();
        assert.deepEqual(rows.map(r=>r.value),['db.test','引用值','','']);
        assert.equal(rows[3].copyValue,'');
    }
    assert.deepEqual(calls,Array(4).fill('/zpk/config'));
});

test('workload detail resolves external dependencies once per binding and refreshes without keeping stale values', async () => {
    const {detailFields, setConfig, group, panelApi} = await overviewFixture();
    group.spec.dependencies = [{identifie:'w7-mysql', namespace:'database', name:'database.primary'}];
    setConfig([
        {name:'HOSTNAME', values_text:'%HOST%'}, {name:'URL', values_text:'mysql://%HOST%:%PORT%/test'},
        {name:'DB_PASSWORD', values_text:'%PASSWORD%'}, {name:'FLAG',values_text:'%ENABLED%'},
        {name:'MISSING',values_text:'%HOST%:%UNKNOWN%'},
    ].map(field => ({...field,module_name:'w7_mysql'})));
    const get = panelApi.get;
    const calls = [];
    panelApi.get = async (url, options) => {
        if (url !== '/zpk/out-depends/env') return get(url,options);
        calls.push(options.params);
        if (calls.length > 1) throw new Error('unavailable');
        return {data:{installed:true,envs:{HOST:'mysql.db', PORT:0, PASSWORD:'actual-secret', ENABLED:false}}};
    };
    const rows = await detailFields();
    assert.deepEqual(calls,[{identifie:'w7-mysql',namespace:'database',groupName:'database.primary'}]);
    assert.deepEqual(rows.map(r=>r.copyValue),['mysql.db','mysql://mysql.db:0/test','','false','']);
    assert.equal(rows[2].readSecret(),'actual-secret');
    assert.doesNotMatch(JSON.stringify(rows),/actual-secret|%HOST%|%UNKNOWN%/);
    const next = await detailFields();
    assert.equal(calls.length,2);
    assert.ok(next.every(r=> !r.value && !r.copyValue && !r.readSecret));
});

test('internal module placeholders never borrow another release, hidden fields or Secret references', async () => {
    const {group, row:{app}, record:{spec:{installOptions}}} = installFixture();
    const source = installOptions[0];
    source.envkv = [{name:'HOST',value:'db.internal'}, {name:'PORT',value:'3306'}];
    installOptions[1].envkv = [{name:'URL',value:'%HOST%:%PORT%'},{name:'KEY',value:'%HOST%'},{name:'PRIVATE',value:'%HOST%'}];
    const config = configSource([
        {name:'URL',module_name:'Seller'}, {name:'KEY',module_name:'other'}, {name:'PRIVATE',module_name:'other',hidden:true},
    ]);
    const fields = () => loadDetailInstallRows(app,{group,installOptions,...config});
    assert.deepEqual((await fields()).map(r=>[r.value,r.copyValue]),[['db.internal:3306','db.internal:3306'],['引用值','']]);
    source.envkv = [];
    group.spec.suffix = 'abc';
    group.status = {runtime:{items:[{kind:'Deployment',name:'seller-abc',namespace:'worker'}]}};
    const calls = [];
    const panel = {async get(path, {params}) {
        if (path === '/zpk/config') return config.panel.get(path);
        calls.push([path,params]);
        return {data:{installed:true,envs:{HOST:'seller-abc.worker.svc.example',PORT:'5432'}}};
    }};
    const options = {group,installOptions,repoUrl:config.repoUrl,panel};
    const rows = await loadDetailInstallRows(app,options);
    assert.equal(rows[0].value,'seller-abc.worker.svc.example:5432');
    assert.deepEqual(calls,[['/zpk/last-version/env',{name:'seller-abc',namespace:'worker',groupName:'team.store'}]]);
    installOptions.push({...source});
    assert.equal((await loadDetailInstallRows(app,options))[0].value,'');
    assert.equal(calls.length,1);
});

test('bound domains replace both saved URL variants only when a host is available', async () => {
    const {group, row:{app}, record:{spec:{installOptions}}} = installFixture();
    const option = installOptions[1];
    option.envkv = [{name:'DOMAIN_URL',value:'http://old.test'}, {name:'DOMAIN_SSL_URL',value:'https://old.test'},
        {name:'PORT',value:'8181'}];
    option.helmValues = {DOMAIN_URL:'http://override.test'};
    for (const param of ['default','DOMAIN_URL','DOMAIN_SSL_URL','SITE']) {
        option.domainGroups = [{param,host:'app.test',autoSSL:true}];
        for (const separateUnit of [false,true]) {
            const rows = await loadDetailInstallRows(app,{group,installOptions,separateUnit});
            assert.deepEqual(rows.map(r=>[r.value,r.autoSSL]),[['app.test',true],['8181',undefined]]);
        }
    }
    option.domainGroups = [{param:'SITE',host:''}];
    assert.deepEqual((await loadDetailInstallRows(app,{group,installOptions})).map(r=>r.value),['http://override.test','https://old.test','8181']);
});

test('each domain keeps its own SSL status on the same row and omits hidden bindings', async () => {
    const {group, row:{app}, record:{spec:{installOptions}}} = installFixture();
    installOptions[1] = {identifie:'seller-api',domainGroups:[
        {param:'WEB',host:'web.test',autoSSL:true}, {param:'API',host:'api.test',autoSSL:false},
        {param:'PRIVATE',host:'private.test',autoSSL:true},
    ],envkv:[{name:'DOMAIN_URL',value:'http://web.test'}, {name:'DOMAIN_SSL_URL',value:'https://web.test'}]};
    const panel = {async get() { return {data:[{identifie:'seller-api',startParams:[
        {name:'WEB',title:'网站域名'}, {name:'API',title:'接口域名'}, {name:'PRIVATE',hidden:true},
    ]}]}; }};
    const rows = await loadDetailInstallRows(app,{group,installOptions,panel,repoUrl:'https://example.test/seller'});
    assert.deepEqual(rows.map(r=>[r.title,r.value,r.autoSSL]),[
        ['网站域名','web.test',true], ['接口域名','api.test',false],
    ]);
});

test('Install without a workload annotation still supplies its saved startup, domain and storage values', async () => {
    const { group, client, row, record } = installFixture();
    record.spec.installOptions[1] = {identifie:'seller-api',envKv:[{name:'PORT',value:'8181'}],
        domainGroups:[{param:'default',host:'app.example.com',autoSSL:true}],pvcname:'app-data'};
    const {installOptions} = await loadAppInstallation(client, group);
    assert.deepEqual((await loadDetailInstallRows(row.app,{group,installOptions})).map(f=>[f.title,f.value,f.autoSSL]), [
        ['域名','app.example.com',true], ['PORT','8181',undefined], ['存储','app-data',undefined],
    ]);
});

test('the default domain replaces derived fields and hides dependency release names', async () => {
    const { group, row:{app}, record:{spec:{installOptions}} } = installFixture();
    const config = configSource([
        {name:'DOMAIN_URL',title:'default',description:'绑定域名'},
        {name:'SITE',values_text:'%DOMAIN_HOST%'}, {name:'W7PANEL_SYSBOX_RELEASE_NAME'},
    ]);
    installOptions[1] = {identifie:'seller-api',domainGroups:[{param:'default',host:'site.test',autoSSL:false}],envkv:[
        {name:'DOMAIN_URL',value:'https://old.test'}, {name:'SITE',value:'old.test'},
        {name:'W7PANEL_SYSBOX_RELEASE_NAME',value:'w7panel-sysbox'}, {name:'DB_RELEASE_NAME_PREFIX',value:'db'},
    ]};
    const rows = await loadDetailInstallRows(app,{group,installOptions,...config});
    assert.deepEqual(rows.map(r=>[r.title,r.value,r.autoSSL,r.description]),[
        ['域名','site.test',false,'绑定域名'], ['DB_RELEASE_NAME_PREFIX','db',undefined,undefined],
    ]);
    const release = {name:'W7PANEL_SYSBOX_RELEASE_NAME',value:'w7panel-sysbox'};
    installOptions[1] = {identifie:'seller-api',envkv:[release]};
    assert.deepEqual(await loadDetailInstallRows(app,{group,installOptions}),[]);
    assert.deepEqual(await loadDetailInstallRows(app,{group,...configSource([release])}),[]);
});

test('installer storage and resource fields stay grouped without losing help text or masking', async () => {
    const { group, row:{app}, record:{spec:{installOptions}} } = installFixture();
    const config = configSource([
        {name:'CLASS',values_text:'%STORAGE_CLASS_NAME%',description:'数据存储类'},
        {name:'SIZE',values_text:'%STORAGE_SIZE%'}, {name:'ACCESS',values_text:'%STORAGE_RW_MODE%'},
        {name:'CORES',type:'resource-cpu',title:'CPU',unit:'核'},
        {name:'RAM',type:'resource-memory',title:'内存',unit:'Mi',password:true},
    ]);
    installOptions[1].envkv = [
        {name:'CLASS',value:'local'}, {name:'CORES',value:'2'}, {name:'SIZE',value:'10Gi'},
        {name:'ACCESS',value:'ReadWriteMany'}, {name:'RAM',value:'2048'}, {name:'PVC_NAME',value:'app-data'},
    ];
    const rows = await loadDetailInstallRows(app,{group,installOptions,...config});
    assert.deepEqual(rows.map(r=>r.title),['存储设备','资源配置','存储']);
    assert.deepEqual(rows[0].parts.map(r=>[r.title,r.value]),[
        ['存储类','local'], ['容量','10Gi'], ['读写模式','ReadWriteMany'],
    ]);
    assert.equal(rows[0].parts[0].description,'数据存储类');
    assert.deepEqual(rows[1].parts.map(r=>[r.title,r.value]),[['CPU','2 核'],['内存','••••••']]);
    assert.doesNotMatch(JSON.stringify(rows),/2048/);
    assert.equal(rows[1].parts[1].readSecret(),'2048');
});

test('missing config never reads obsolete annotation values, titles or hidden flags', async () => {
    const {group, row:{app}, record:{spec:{installOptions}}} = installFixture();
    app.metadata.annotations['w7.cc/start-params'] = JSON.stringify([
        {name:'PORT',title:'旧端口',hidden:true}, {name:'ONLY_OLD',value:'old'},
    ]);
    installOptions[1].envkv = [{name:'PORT',value:'8081'}];
    const panel = {async get() {throw new Error('unavailable');}};
    const options = {group, repoUrl:'https://example.test/seller', panel};
    assert.deepEqual(await loadDetailInstallRows(app,options),[]);
    const rows = await loadDetailInstallRows(app,{...options,installOptions});
    assert.deepEqual(rows.map(r=>[r.title,r.value]),[['PORT','8081']]);
});

test('config-only declarations read workload values without importing defaults or other modules', async () => {
    const {group, row:{app}, record:{spec:{installOptions}}} = installFixture();
    const config = configSource([{name:'PORT',title:'端口'},{name:'EMPTY',value:'default',values_text:'default'}]);
    for (const separateUnit of [false,true]) {
        const rows = await loadDetailInstallRows(app,{group,...config,separateUnit});
        assert.deepEqual(rows.map(r=>[r.title,r.value]),[['端口','80'],['EMPTY','']]);
    }
    for (const options of [[installOptions[0]],[installOptions[1],installOptions[1]]]) {
        assert.deepEqual(await loadDetailInstallRows(app,{group,installOptions:options,...config}),[]);
    }
});

test('workload detail shows only config-declared environment values and masks secrets', async () => {
    const { group, row: {app} } = installFixture();
    const config = configSource([
        {name:'PORT',title:'端口'}, {name:'KEY'}, {name:'API_KEY'}, {name:'INTERNAL', hidden:true},
        {name:'AUTH', type:'password'}, {name:'TIMEOUT', title:'超时', unit:'秒'},
    ]);
    app.spec.template.spec.containers[0].env.push({name:'API_KEY',value:'private-value'},
        {name:'AUTH',value:'private-value'}, {name:'TIMEOUT',value:'0'}, {name:'OTHER_ENV',value:'private-value'});
    const rows = await loadDetailInstallRows(app,{group,...config});
    assert.deepEqual(rows.map(({title,value}) => [title,value]), [
        ['端口','80'], ['KEY','引用值'], ['API_KEY','••••••'], ['AUTH','••••••'], ['超时','0 秒'],
    ]);
    assert.ok(!JSON.stringify(rows).includes('private-value'));
    assert.equal(rows[2].readSecret(), 'private-value');
    assert.equal(rows[3].readSecret(), 'private-value');
});

function batchFixture() {
    const source = installFixture();
    const { group, record, row } = source;
    group.spec.identifie = 'seller';
    record.spec.repoUrl = 'https://example.test/shop';
    const root = structuredClone(row);
    root.name = root.app.metadata.name = 'store';
    root.id = 'apps/v1/Deployment/team/store';
    root.app.metadata.uid = 'root';
    delete root.app.spec.template.metadata.labels;
    const [main, child] = record.spec.installOptions;
    main.replicas = child.replicas = 2;
    main.envkv.push({name:'W7_RESOURCE_CPU',value:'2'});
    child.envkv.find(f => f.name === 'W7_RESOURCE_CPU').value = '2';
    return {...source, apps:[root, row]};
}

test('captured values are matched by module and key, without replacing replicas or hidden settings', async () => {
    const {group, apps, client, calls, record} = batchFixture();
    delete group.spec.scheduling;
    record.spec.installOptions[0].helmValues = { W7_RESOURCE_MEMORY: '2048' };
    const items = await loadInstallConfigs(client, group, apps);
    const params = bindInstalledModules(items);
    const [root, child] = params.installOptions;
    assert.equal(root.replicas, 2);
    assert.equal(root.envKv.find(f => f.name === 'W7_RESOURCE_MEMORY').value, '1');
    assert.ok(!child.envKv.some(f => ['INTERNAL','KEY','HOST'].includes(f.name)));
    assert.deepEqual(installChanges(capturedConfigs(items, params.installOptions)), []);
    const options = [
        {identifie: child.identifie, replicas: 1, envKv: [{name:'INTERNAL',value:'x'},{name:'PORT',value:'8090'}]},
        {identifie: root.identifie, replicas: 1, envKv: [{name:'W7_RESOURCE_MEMORY',value:'2'}, {name:'W7_RESOURCE_CPU',value:'1.25'}]},
    ];
    await saveInstallConfig(client, capturedConfigs(items, options));
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].body.slice(2), [
        {op:'test', path:'/spec/installOptions/0/envkv/1/name', value:'W7_RESOURCE_CPU'},
        {op:'add', path:'/spec/installOptions/0/envkv/1/value', value:'2.5'},
        {op:'replace', path:'/spec/installOptions/0/helmValues/W7_RESOURCE_MEMORY', value:'4096'},
        {op:'test', path:'/spec/installOptions/1/envkv/1/name', value:'PORT'},
        {op:'add', path:'/spec/installOptions/1/envkv/1/value', value:'8090'},
    ]);
});

test('unlimited resources clear Install limits even with AppGroup quotas and leave the snapshot intact', async () => {
    const {group, apps, client, calls, record} = batchFixture();
    record.spec.installOptions[0].helmValues = { W7_RESOURCE_MEMORY: '2048' };
    record.spec.installOptions[0].envkv.push({name:'W7_RESOURCE_BANDWIDTH',value:'40'});
    const items = await loadInstallConfigs(client, group, apps);
    const fields = items[0].resources.fields;
    assert.ok(fields.every(field => field.total > 0));
    const envKv = fields.map(field => ({name:field.param, value:''}));
    const configs = capturedConfigs(items, [{identifie:'seller',envKv}]);
    await saveInstallConfig(client, configs);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].body.slice(2), [
        {op:'test', path:'/spec/installOptions/0/envkv/1/name', value:'W7_RESOURCE_CPU'},
        {op:'add', path:'/spec/installOptions/0/envkv/1/value', value:''},
        {op:'replace', path:'/spec/installOptions/0/helmValues/W7_RESOURCE_MEMORY', value:''},
        {op:'test', path:'/spec/installOptions/0/envkv/2/name', value:'W7_RESOURCE_BANDWIDTH'},
        {op:'add', path:'/spec/installOptions/0/envkv/2/value', value:''},
    ]);
    assert.deepEqual(fields.map(field => field.value), ['1','1','20']);
});

test('a blank resource stays unrestricted while other inputs still report excess usage', async () => {
    const {row, group} = fixture();
    const {config} = await resourceEditor(row, group);
    const [cpu, memory] = config.fields;
    cpu.value = '';
    memory.value = '5';
    assert.deepEqual(installChanges([config]).map(change => [change.name, change.error]), [
        ['W7_RESOURCE_CPU', ''], ['W7_RESOURCE_MEMORY', '超额'],
    ]);
});

test('batch uses one Install snapshot, one schema request and one guarded patch across modules and tabs', async () => {
    const {group, apps, client, calls, record} = batchFixture();
    const [main, child] = record.spec.installOptions;
    delete main.envkv;
    child.envkv = child.envkv.filter(f => f.name !== 'W7_RESOURCE_CPU');
    child.helmValues = {LIMIT:'2'};
    const chart = {resourceConfig:{parameters:{cpu:'CHART_CPU'}}};
    const requests = [];
    const panel = {async get(path, {params}) {
        requests.push({path,params});
        return {data:[
            {identifie:'seller',startParams:[{name:'PORT',title:'主服务端口'},{name:'W7_RESOURCE_CPU',type:'resource-cpu'}]},
            {identifie:'seller-api',startParams:[{name:'PORT',required:true},{name:'LIMIT',type:'resource-cpu'}]},
        ]};
    }};
    const items = await loadInstallConfigs(client, group, apps, chart, panel);
    assert.equal(calls.length,1);
    assert.deepEqual(requests,[{path:'/zpk/config',params:{repoUrl:record.spec.repoUrl+'?configuration_only=true',namespace:'team'}}]);
    const [root, api] = items;
    const configs = items.flatMap(item => [item.startup,item.resources]);
    assert.equal(root.startup.fields[0].title,'主服务端口');
    await saveInstallConfig(client,configs);
    assert.equal(calls.length,1);
    root.startup.fields[0].value = '8088';
    root.resources.fields[0].value = '1.5';
    api.resources.fields[0].value = '0.5';
    api.startup.fields[0].value = '';
    await assert.rejects(saveInstallConfig(client,configs), /必填/);
    assert.equal(calls.length,1);
    api.startup.fields[0].value = '8089';
    await saveInstallConfig(client,configs);
    assert.equal(calls.length,2);
    assert.equal(calls[1].method,'patch');
    assert.equal(calls[1].path,calls[0].path);
    assert.deepEqual(calls[1].body,[
        {op:'test',path:'/metadata/uid',value:'install-id'},
        {op:'test',path:'/metadata/resourceVersion',value:'98'},
        {op:'test',path:'/spec/installOptions/1/envkv/1/name',value:'PORT'},
        {op:'add',path:'/spec/installOptions/1/envkv/1/value',value:'8089'},
        {op:'replace',path:'/spec/installOptions/1/helmValues/LIMIT',value:'1'},
        {op:'add',path:'/spec/installOptions/0/envkv',value:[{name:'PORT',value:'8088'},{name:'W7_RESOURCE_CPU',value:'3'}]},
    ]);
});

test('batch validates final usage across all edited replicas and never writes a partial set', async () => {
    const {group, apps, client, calls} = batchFixture();
    group.spec.scheduling.resourceLimits.resources.cpu = '5';
    const configs = (await loadInstallConfigs(client,group,apps)).map(item=>item.resources);
    const [first, second] = configs.map(config=>config.fields[0]);
    first.value = second.value = '1.5';
    assert.equal(previewResource(first,apps[0]).error,'');
    assert.equal(previewResource(second,apps[1]).error,'');
    assert.deepEqual(installChanges(configs).map(c=>c.error),['超额','超额']);
    await assert.rejects(saveInstallConfig(client,configs), /超额/);
    first.value = '2';
    second.value = '0.5';
    assert.equal(previewResource(first,apps[0]).error,'超额');
    assert.deepEqual(installChanges(configs).map(c=>c.error),['','']);
    await saveInstallConfig(client,configs);
    assert.equal(calls.length,2);
    assert.deepEqual(calls[1].body.filter(op=>op.op==='add').map(op=>op.value), ['4','1']);
});

test('batch hides non-Install dependencies but keeps workloads sharing an Install option', async () => {
    const {group, apps, client, calls} = batchFixture();
    const dependency = structuredClone(apps[1]);
    dependency.app.spec.template.metadata.labels = {'app.kubernetes.io/name':'registry'};
    const duplicate = structuredClone(apps[0]);
    duplicate.name = 'worker';
    duplicate.app.spec.template.metadata.labels = {'w7panel.com/identifie':'seller'};
    const items = await loadInstallConfigs(client,group,[dependency,duplicate,...apps]);
    assert.deepEqual(items.map(item=>item.row),[duplicate,...apps]);
    const [worker, root, api] = items;
    assert.equal(root.resources.fields[0].computed,8);
    assert.match(worker.error,/与「store」共用/);
    assert.equal(root.error,undefined);
    assert.equal(api.error,undefined);
    root.startup.fields[0].value = '8000';
    api.startup.fields[0].value = '8001';
    api.startup.resourceVersion = '99';
    await assert.rejects(saveInstallConfig(client,[root.startup,api.startup]), /不一致/);
    worker.startup.fields[0].value = '8089';
    await assert.rejects(saveInstallConfig(client,[root.startup,worker.startup]), /重复修改/);
    assert.equal(calls.length,1);
});

test('batch retains matched Install modules without editable fields or with malformed parameters', async () => {
    const {group, apps, record, client} = batchFixture();
    record.spec.installOptions[0].envkv = [];
    record.spec.installOptions[1].envkv = 'invalid';
    const [root, api] = await loadInstallConfigs(client,group,apps);
    assert.deepEqual(root.startup.fields,[]);
    assert.deepEqual(root.resources.fields,[]);
    assert.match(api.error,/启动参数格式错误/);
    record.spec.installOptions = [];
    assert.deepEqual(await loadInstallConfigs(client,group,apps),[]);
});

test('startup inputs read and patch the matching Install module only, preserving other options', async () => {
    const { row, group, client, calls, record } = installFixture();
    const config = await loadInstallConfig(client, group, row, {startParams:{PORT:'',KEY:''}});
    const path = '/apis/addon.w7panel.com/v1alpha1/namespaces/team/installs/store-config';
    assert.deepEqual(calls, [{method:'get', path}]);
    assert.deepEqual(config.fields.map(f => f.name), ['PORT','LOCKED','PASSWORD']);
    assert.equal(config.fields[0].value, '8081');
    assert.equal(config.fields[2].password, true);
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
    assert.deepEqual(config.fields.map(f=>[f.title,f.type,f.value]), [
        ['超时时间','text','15'], ['权限','multiselect','read,write'], ['脚本','textarea','first\nsecond'], ['模式','select','blue'], ['LOCKED','text',''],
    ]);
    assert.equal(config.fields[0].unit,'秒');
    assert.equal(config.fields[0].description,'请求超时');
    assert.equal(config.fields[0].required,true);
    assert.deepEqual(config.fields[1].options,['read','write','admin']);
    assert.deepEqual(config.fields[3].options,['red','blue']);
    config.fields[1].value = 'read,admin';
    await saveInstallConfig(client,config);
    assert.deepEqual(calls[1].body.at(-1),{op:'add',path:'/spec/installOptions/1/envkv/1/value',value:'read,admin'});
    const resources = await loadInstallConfig(client, group, row, null, [row], panel);
    assert.deepEqual(resources.fields,[]);
    assert.equal(requests.length,2);
});

test('editing unlocks visible inputs and preserves hidden values, replica counts and override paths', async () => {
    const {row, group, client, calls, record} = installFixture();
    record.spec.repoUrl = 'https://example.test/shop';
    const option = record.spec.installOptions[1];
    option.replicas = 3;
    option.helmValues = {PORT:'8082', W7_RESOURCE_CPU:'3', EXTRA:'untouched'};
    option.envkv.push({name:'MYSQL_RELEASE_NAME',value:'mysql'}, {name:'W7_RESOURCE_GPU',value:'1'});
    const before = structuredClone(record);
    const panel = {async get() {return {data:[{identifie:'seller-api', startParams:[
        {name:'PORT'}, {name:'LOCKED',lock:true}, {name:'NEW',title:'新增参数',values_text:'default',lock:true},
        {name:'W7_RESOURCE_CPU',type:'resource-cpu',lock:true},
        {name:'W7_RESOURCE_GPU',type:'resource-gpu',hidden:true},
        {name:'RAM',type:'resource-memory',lock:true},
        {name:'HIDDEN',hidden:true,lock:true}, {name:'URL',values_text:'%DOMAIN_URL%'},
    ]}]}; }};
    const [{startup,resources}] = await loadInstallConfigs(client, group, [row], null, panel);
    const fields = Object.fromEntries(startup.fields.map(f=>[f.name,f]));
    assert.deepEqual(Object.keys(fields),['PORT','LOCKED','NEW']);
    assert.equal(fields.PORT.value,'8082');
    assert.equal(fields.NEW.value,'default');
    assert.deepEqual(resources.fields.map(f=>[f.param,f.value]),[['W7_RESOURCE_CPU','1'],['RAM','']]);
    await saveInstallConfig(client,[startup,resources]);
    assert.equal(calls.length,1);
    fields.PORT.value='9000';
    fields.LOCKED.value='changed';
    fields.NEW.value='custom';
    resources.fields[0].value='0.5';
    resources.fields[1].value='1024';
    await saveInstallConfig(client,[startup,resources]);
    assert.equal(calls.length,2);
    const base='/spec/installOptions/1';
    assert.deepEqual(calls[1].body.slice(2),[
        {op:'replace',path:base+'/helmValues/PORT',value:'9000'},
        {op:'test',path:base+'/envkv/3/name',value:'LOCKED'},
        {op:'add',path:base+'/envkv/3/value',value:'changed'},
        {op:'replace',path:base+'/helmValues/W7_RESOURCE_CPU',value:'1.5'},
        {op:'add',path:base+'/envkv/-',value:{name:'NEW',value:'custom'}},
        {op:'add',path:base+'/envkv/-',value:{name:'RAM',value:'3072'}},
    ]);
    assert.deepEqual(record,before);
});

test('startup config adds configuration_only inside repoUrl without changing the stored URL', async () => {
    const { row, group, client } = installFixture();
    const requests = [];
    const panel = { async get(path, {params}) { requests.push(params); return {data:[{identifie:'seller-api'}]}; } };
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

test('unavailable or ambiguous store definitions never fall back to exposing installed values', async () => {
    const { row, group, client } = installFixture();
    group.spec.install = {zpkUrl:'https://example.test/seller'};
    const wrong = {identifie:'seller-api',startParams:[{name:'PASSWORD',hidden:true}]};
    for (const get of [async()=>{throw new Error('unavailable');}, async()=>({data:[wrong,wrong]})]) {
        await assert.rejects(loadInstallConfig(client,group,row,null,null,{get}), /unavailable|无法唯一匹配/);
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

test('Helm child without panel labels edits its own Install option in both tabs', async () => {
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
    const port = config.fields.find(f=>f.name === 'PORT');
    assert.equal(port.value, '8081');
    port.value = '8181';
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
    let config;
    function setConfig(params) {
        config = configSource(params);
        group.spec.install.zpkUrl = config.repoUrl;
        app.metadata.labels = {'w7panel.com/identifie':'seller-api'};
    }
    const panelApi = {async get(path, opts) {
        if (path === '/zpk/config' && config) return config.panel.get(path);
        if (path.endsWith('/services')) {
            requests.push([path]);
            return {data:[]};
        }
        requests.push([path,opts.params.namespace]);
        return {data:{manifest:''}};
    }};
    async function detailFields() {
        const installation = await loadAppInstallation(k8sproxy, group);
        return loadDetailInstallRows(app, {
            group, panel:panelApi, separateUnit:true, repoUrl:installation?.repoUrl, installOptions:installation?.installOptions,
        });
    }
    const deps = {
        vue:{defineAsyncComponent:()=>({})}, '@/utils/appgroup':groupApi, '@/utils/auth':{
            getK8sinfo:()=>auth, getPermission:()=>auth.permissions || [], getUserInfo:()=>auth, getWebshell:()=>'', getFileEditor:()=>'',
        },
        '@/utils/workload-resources.mjs':await import('../src/utils/workload-resources.mjs'),
        '@/utils/app-overview.mjs':overview, '@/utils/api':{k8sproxy,panelApi},
        '@/utils/w7panel-resource':{RESOURCE_GROUP_LABEL:'w7panel.com/group-name'},
        'js-yaml':{default:await import('js-yaml')},
    };
    function loadPage(name) {
        const file = new URL('../src/views/app/pages/' + name + '.vue', import.meta.url);
        const source = parse(readFileSync(file,'utf8')).descriptor.script.content;
        const output = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}});
        const mod = {};
        new Function('require','exports',output.outputText)(id=>deps[id] || {},mod);
        return mod.default;
    }
    const component = loadPage('helm-detail');
    const ctx = {
        ...component.data(), ...component.methods,
        $modal:{confirm(dialog) { ctx.dialog = dialog; }},
        $route:{params:{group:'team.store'}, query:{}},
        groupIdentity: groupApi.appGroupIdentity(group,group.metadata.name),
        $router:{push:r=>routes.push(r)}, $message:{success(){},error(msg){ctx.error = msg;}}, $emit:(...args)=>events.push(args),
    };
    for (const [name,get] of Object.entries(component.computed)) Object.defineProperty(ctx,name,{get});
    async function openReplicaDrawer() {
        const drawer = loadPage('replica-drawer');
        const instance = { app, ...drawer.data.call({ app }), ...drawer.methods, $message: ctx.$message, $emit: ctx.$emit };
        for (const [name,get] of Object.entries(drawer.computed)) Object.defineProperty(instance,name,{get});
        await drawer.created.call(instance);
        return instance;
    }
    return {ctx, group, app, requests, patches, routes, events, groupPath, workloadPath, k8sproxy, panelApi, setConfig, detailFields, openReplicaDrawer,
        watchAppGroup:component.watch.appGroup.bind(ctx)};
}

test('Install quota edits preserve untouched resources and only clear unchecked limits', async () => {
    const {group, client, calls} = installFixture();
    const resources = {memory:'1024Mi', cpu:'1500m', 'egress-bandwidth':'50M', 'ingress-bandwidth':'50M',
        'vendor.io/device':'2', 'nvidia.com/gpu':'2', pods:'1k'};
    group.spec.scheduling.resourceLimits = {coveredResources:Object.keys(resources), resources};
    const lifecycle = await loadLifecycle(client,group);
    const form = groupQuotaForm(group, lifecycle.kind);
    const q = form.quotas;
    assert.equal(q.memory.value,'1');
    assert.equal(q.cpu.value,'1.5');
    assert.equal(q.pods.value,'1000');
    assert.equal(q['nvidia.com/gpu'],undefined);
    assert.equal(form.splitBandwidth,false);
    await saveGroupQuotas(client,lifecycle,form);
    assert.equal(calls.length,1);
    q.memory.value='0.5';
    q.cpu.value='0.75';
    q['egress-bandwidth'].value='12.5';
    q.pods.checked=false;
    Object.assign(q['rootfs-disk-size'], {checked:true,value:'20'});
    await saveGroupQuotas(client,lifecycle,form);
    assert.equal(calls[1].path,'/apis/addon.w7panel.com/v1alpha1/namespaces/team/installs/store-config');
    assert.equal(calls[1].options.headers['Content-Type'],'application/merge-patch+json');
    assert.deepEqual(calls[1].body,{
        metadata:{uid:'install-id',resourceVersion:'98'},
        spec:{scheduling:{resourceLimits:{resources:{
            cpu:'0.75', memory:'0.5Gi', 'rootfs-disk-size':'20Gi', pods:'0', 'ingress-bandwidth':'12.5M', 'egress-bandwidth':'12.5M',
        }}}},
    });
    resources.pods = '0';
    const reopened = groupQuotaForm(group, lifecycle.kind);
    assert.equal(reopened.quotas.pods.checked,false);
    assert.equal(reopened.quotas.pods.value,'');
});

test('combined and split bandwidth edits preserve the other direction unless explicitly merged', async () => {
    const {group, client, calls} = installFixture();
    const lifecycle = await loadLifecycle(client,group);
    const form = groupQuotaForm(group, lifecycle.kind);
    form.quotas['egress-bandwidth'].checked=false;
    await saveGroupQuotas(client,lifecycle,form);
    assert.deepEqual(calls.at(-1).body.spec.scheduling.resourceLimits.resources,{'egress-bandwidth':'0','ingress-bandwidth':'0'});
    group.spec.scheduling.resourceLimits.resources['ingress-bandwidth']='25M';
    const split = groupQuotaForm(group, lifecycle.kind);
    assert.equal(split.splitBandwidth,true);
    split.quotas['ingress-bandwidth'].value='15';
    assert.deepEqual(groupQuotaChanges(split,lifecycle.kind),{resources:{'ingress-bandwidth':'15M'}});
    split.splitBandwidth=false;
    assert.deepEqual(groupQuotaChanges(split,lifecycle.kind),{resources:{'ingress-bandwidth':'100M'}});
});

test('empty split directions clear Install values and stay outside positive-only AppGroup coverage', () => {
    const {group} = fixture();
    const up = 'egress-bandwidth', down = 'ingress-bandwidth';
    const limits = group.spec.scheduling.resourceLimits;
    const form = groupQuotaForm(group, 'Install');
    form.splitBandwidth = true;
    form.quotas[down].value = '';
    assert.deepEqual(groupQuotaChanges(form, 'Install'), {resources:{[down]:'0'}});
    assert.deepEqual(groupQuotaChanges(form, 'AppGroup'), {
        resources:{[down]:'0'}, coveredResources:limits.coveredResources.filter(key => key !== down),
    });
    form.quotas[down].value = '-1';
    assert.match(groupQuotaChanges(form, 'Install').error, /非负数/);
    limits.resources[down] = '0';
    const install = groupQuotaForm(group, 'Install');
    assert.equal(install.quotas[down].checked, false);
    assert.deepEqual(groupQuotaChanges(install, 'Install'), {});
    install.quotas[down].checked = true;
    install.quotas[up].value = '20';
    assert.deepEqual(groupQuotaChanges(install, 'BootstrapInstall'), {resources:{[up]:'20M',[down]:'0'}});
});

test('invalid checked quotas cannot issue a partial patch', async () => {
    const {group, client, calls} = installFixture();
    const lifecycle = await loadLifecycle(client,group);
    const form = groupQuotaForm(group, lifecycle.kind);
    form.quotas.cpu.value='5';
    for (const [key,value] of [['pods','1.2'],['memory','-1'],['egress-bandwidth','0'],['rootfs-disk-size','']]) {
        Object.assign(form.quotas[key], {checked:true,value});
        await assert.rejects(saveGroupQuotas(client,lifecycle,form),/大于 0|正整数/);
        form.quotas[key].checked=false;
    }
    await assert.rejects(saveGroupQuotas(client,{kind:'workload'},form),/配额来源/);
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
    assert.equal(!!ctx.lifecycle?.configurable,true);
    assert.equal(ctx.canEditQuota,false);
    assert.equal(ctx.editQuota,null);
    auth['w7.cc/role']='founder';
    ctx.openQuota();
    assert.equal(ctx.canEditQuota,true);
    assert.equal(ctx.quotaChanged,false);
    ctx.editQuota.form.quotas.cpu.value='5';
    auth['w7.cc/role']='normal';
    assert.equal(await ctx.saveQuota(),false);
    assert.equal(patches.length,0);
    auth['w7.cc/role']='founder';
    ctx.openQuota();
    ctx.editQuota.form.quotas.cpu.value='5';
    await ctx.saveQuota();
    assert.deepEqual(patches[0].body.spec,{scheduling:{resourceLimits:{resources:{cpu:'5'}}}});
    assert.equal(ctx.editQuota,null);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(ctx.quotaSummary[0].total,4);
    assert.ok(ctx.lifecycleTimer);
    group.spec.scheduling.resourceLimits.resources.cpu = '5000m';
    await ctx.load();
    assert.equal(ctx.quotaSummary[0].total,5);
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

test('BootstrapInstall receives quota writes while the summary and editor use AppGroup limits', async () => {
    const {ctx, group, k8sproxy, patches} = await overviewFixture({'w7.cc/role':'founder'});
    const record = bootstrapFixture(group);
    const path = '/apis/addon.w7panel.com/v1alpha1/bootstrapinstalls/platform-store';
    const get = k8sproxy.get;
    k8sproxy.get = async url => url === path ? {data:record} : get(url);
    ctx.editable = true;
    await ctx.load();
    ctx.openQuota();
    assert.equal(!!ctx.lifecycle?.configurable,false);
    assert.equal(ctx.canBatch('start'),false);
    ctx.selectedKeys = [ctx.apps[0].id];
    assert.equal(ctx.canBatch('start'),true);
    assert.equal(ctx.canBatch('stop'),false);
    assert.equal(ctx.canEditQuota,true);
    assert.equal(ctx.quotaSummary[0].total,4);
    assert.equal(ctx.editQuota.form.quotas.cpu.value,'4');
    await ctx.checkQuotas();
    ctx.editQuota.form.quotas.cpu.checked=false;
    ctx.editQuota.form.quotas['egress-bandwidth'].value='15';
    assert.equal(await ctx.saveQuota(),true);
    await ctx.load();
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
    const fields=groupQuotaForm(group,target.kind);
    fields.quotas.cpu.value='3';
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
    assert.equal(!!ctx.lifecycle?.configurable,false);
    assert.equal(ctx.editQuota.record.kind,'AppGroup');
    const fields=ctx.editQuota.form.quotas;
    fields.cpu.value='1.5';
    fields.memory.checked=false;
    fields['egress-bandwidth'].checked=false;
    assert.equal(fields.pods.value,'5');
    assert.equal(fields.pods.checked,false);
    fields.pods.checked=true;
    assert.equal(await ctx.saveQuota(),true);
    assert.deepEqual(patches,[{path:groupPath,body:{
        metadata:{uid:'g-id',resourceVersion:'11'},
        spec:{scheduling:{resourceLimits:{
            coveredResources:['cpu','vendor.io/device','pods'],
            resources:{cpu:'1.5'},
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
    const fields=groupQuotaForm(group,target.kind);
    Object.assign(fields.quotas['egress-bandwidth'], {value:'50',checked:true});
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
    ctx.editQuota.form.quotas.cpu.value='5';
    assert.equal(await ctx.saveQuota(),false);
    assert.equal(ctx.editQuota.stale,true);
    assert.equal(ctx.editQuota.form.quotas.cpu.value,'5');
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
    assert.equal(ctx.filtered[0].disabled, true);
    assert.equal(ctx.groupStatus,'运行中');
    runtime.isZeroReplicas = runtime.items[0].isZeroReplicas = true;
    await ctx.load();
    assert.equal(ctx.apps[0].status,'已停用');
    assert.equal(ctx.groupStatus,'已停用');
});

test('only editable and scalable workloads expose replica changes in the overview', async () => {
    const { ctx, app } = await overviewFixture();
    await ctx.load();
    const row = ctx.filtered[0];
    assert.equal(ctx.canEditReplicas(row), false);
    ctx.editable = true;
    assert.equal(ctx.canEditReplicas(row), true);
    assert.equal(ctx.canEditReplicas({ ...row, kind: 'StatefulSet' }), true);
    assert.equal(ctx.canEditReplicas({ ...row, kind: 'DaemonSet' }), false);
    assert.equal(ctx.canEditReplicas({ ...row, suspended: true }), false);
    app.metadata.deletionTimestamp = 'deleting';
    assert.equal(ctx.canEditReplicas(ctx.filtered[0]), false);
    ctx.lifecycle = { enabled: false };
    assert.equal(ctx.canEditReplicas(row), false);
});

test('replica drawer scales in the workload namespace and can cancel a queued replica target', async () => {
    const { ctx, app, k8sproxy, workloadPath, patches, events, openReplicaDrawer } = await overviewFixture();
    app.metadata.annotations['w7panel.com/desired-replicas'] = '6';
    k8sproxy.get = async () => { throw { response: { status: 404 } }; };
    const drawer = await openReplicaDrawer();
    assert.equal(drawer.form.replicas, 2);
    drawer.form.replicas = -1;
    assert.equal(await drawer.submitReplicas(), false);
    assert.match(ctx.error, /非负整数/);
    assert.equal(patches.length, 0);
    drawer.form.replicas = 2;
    assert.equal(await drawer.submitReplicas(), true);
    assert.deepEqual(patches, [{ path: workloadPath, body: {
        metadata: { uid: 'id', resourceVersion: '12', annotations: { 'w7panel.com/desired-replicas': '2' } },
        spec: { replicas: 2 },
    } }]);
    assert.deepEqual(events, [['close'], ['saved']]);
});

test('replica drawer only edits the autoscaler of the selected workload', async () => {
    const { app, k8sproxy, patches, openReplicaDrawer } = await overviewFixture();
    const path = '/apis/autoscaling/v2/namespaces/worker-space/horizontalpodautoscalers/api';
    const hpa = {
        metadata: { uid: 'hpa-id', resourceVersion: '24' },
        spec: { minReplicas: 1, maxReplicas: 6, scaleTargetRef: { kind: 'Deployment', name: 'api' },
            metrics: [{ type: 'Resource', resource: { name: 'memory', target: { type: 'AverageValue', averageValue: '1Gi' } } },
                { type: 'Pods', pods: { metric: { name: 'requests' }, target: { type: 'AverageValue', averageValue: '10' } } }] },
    };
    k8sproxy.get = async url => { assert.equal(url, path); return { data: hpa }; };
    const drawer = await openReplicaDrawer();
    assert.equal(drawer.form.isAuto, true);
    assert.equal(drawer.form.list[0].value, '1024');
    drawer.form.max = '9';
    assert.equal(await drawer.submitReplicas(), true);
    assert.equal(patches[0].path, path);
    assert.equal(patches[0].body.spec.maxReplicas, 9);
    assert.equal(patches[0].body.spec.metrics[0].resource.target.averageValue, '1024Mi');
    assert.deepEqual(patches[0].body.spec.metrics[1], hpa.spec.metrics[1]);

    const removals = [];
    k8sproxy.delete = async (url, { data }) => removals.push([url, data.preconditions.uid]);
    const manual = await openReplicaDrawer();
    manual.form.isAuto = false;
    assert.equal(await manual.submitReplicas(), true);
    assert.deepEqual(removals, [[path, 'hpa-id']]);

    app.kind = 'StatefulSet';
    const other = await openReplicaDrawer();
    assert.equal(other.form.isAuto, false);
    assert.match(other.warning, /其他工作负载/);
    other.form.replicas = 0;
    assert.equal(await other.submitReplicas(), true);
    assert.equal(patches[2].path, '/apis/apps/v1/namespaces/worker-space/statefulsets/api');
    assert.equal(patches[2].body.spec.replicas, 0);
    assert.equal(removals.length, 1);
});

test('per-replica limits collapse only the two unrestricted values', async () => {
    const {ctx, app} = await overviewFixture();
    const limits = {};
    app.spec.template.spec.containers = [{resources:{limits}}];
    await ctx.load();
    const text = () => ctx.filtered[0].limits;
    assert.deepEqual(text(), { total: '不限制', formula: '' });
    limits.cpu = '500m';
    assert.deepEqual(text(), { total: '1核/不限制', formula: '0.5核/不限制 × 2' });
    limits.memory = '2Gi';
    assert.deepEqual(text(), { total: '1核/4Gi', formula: '0.5核/2Gi × 2' });
    delete limits.cpu;
    assert.deepEqual(text(), { total: '不限制/4Gi', formula: '不限制/2Gi × 2' });
    ctx.apps[0].app = null;
    assert.deepEqual(text(), { total: '-', formula: '' });
    assert.deepEqual(podResourceMinima(app.spec.template.spec), {
        cpu: 0, cpuRequest: 0, memory: quantity('2Gi'), memoryRequest: quantity('2Gi'),
    });
});

test('a single container sets independent Pod request and limit floors even with existing Pod values', () => {
    const { row, app } = fixture();
    const spec = app.spec.template.spec;
    spec.containers = [{ name: 'my-container', resources: {
        requests: { cpu: '100m', memory: '2Mi' }, limits: { cpu: '100m', memory: '2Mi' },
    } }];
    const current = { cpu: '500m', memory: '500Mi' };
    spec.resources = { requests: current, limits: current };
    const form = resourceForm(spec.resources, app.spec.template.metadata.annotations);
    assert.deepEqual(podResourceMinima(spec), {
        cpu: 0.1, cpuRequest: 0.1, memory: quantity('2Mi'), memoryRequest: quantity('2Mi'),
    });
    assert.equal(podResourcePatch(row, form, []), null);
    form.cpuRequest = '99';
    assert.throws(() => podResourcePatch(row, form, []), /CPU 预留.*0\.1 核/);
    form.cpuRequest = '100';
    form.memoryRequest = '1';
    assert.throws(() => podResourcePatch(row, form, []), /内存 预留.*2 Mi/);
    form.memoryRequest = '2';
    spec.containers[0].resources.limits.memory = '8Mi';
    form.memory = '7';
    assert.throws(() => podResourcePatch(row, form, []), /内存 上限.*8 Mi/);
    form.memory = '8';
    assert.deepEqual(podResourcePatch(row, form, []).spec.template.spec.resources, {
        requests: { cpu: '100m', memory: '2Mi' }, limits: { memory: '8Mi' },
    });
});

test('overview lists each container once and resolves CPU and memory independently per replica', async () => {
    const { ctx, app } = await overviewFixture();
    const spec = app.spec.template.spec;
    spec.initContainers = [{ name: 'migrate', resources: { limits: { cpu: '250m' } } }];
    spec.containers.push({ name: 'logs', resources: { requests: { memory: '2Gi' } } });
    spec.resources = { limits: { cpu: '0m', memory: '0' } };
    await ctx.load();
    const row = ctx.apps[0];
    assert.deepEqual(row.containerLimits, [
        { name: 'api', text: '500毫核/1Gi' }, { name: 'proxy', text: '500毫核/512Mi' },
        { name: 'logs', text: '不限制' }, { name: 'migrate', text: '250毫核/不限制' },
    ]);
    assert.deepEqual(ctx.filtered[0].limits, { total: '2500毫核/3Gi', formula: '1250毫核/1.5Gi × 2' });
    spec.resources.limits = { cpu: '1500m' };
    assert.deepEqual(ctx.filtered[0].limits, { total: '3000毫核/3Gi', formula: '1500毫核/1.5Gi × 2' });
    spec.resources.limits = { cpu: '2' };
    assert.deepEqual(ctx.filtered[0].limits, { total: '4核/3Gi', formula: '2核/1.5Gi × 2' });
    spec.resources.limits = { memory: '4Gi' };
    assert.deepEqual(ctx.filtered[0].limits, { total: '2.5核/8Gi', formula: '1.25核/4Gi × 2' });
    assert.deepEqual(podResourceMinima(spec), {
        cpu: 1.25, cpuRequest: 1, memory: quantity('1.5Gi'), memoryRequest: quantity('3.5Gi'),
    });
});

test('Pod minimum applies to edited limits only, with no implicit writes or replica multiplication', () => {
    const { app, row } = fixture();
    const { spec, metadata } = app.spec.template;
    spec.containers[0].resources.limits.cpu = '100m';
    spec.containers[0].resources.requests.cpu = '50m';
    spec.containers[1].resources.limits.cpu = '200m';
    spec.containers[1].resources.requests = { cpu: '50m' };
    const form = resourceForm(undefined, metadata.annotations);
    assert.equal(podResourcePatch(row, form, []), null);
    form.down = '10';
    assert.deepEqual(podResourcePatch(row, form, []).spec.template, {
        metadata: { annotations: { 'kubernetes.io/ingress-bandwidth': '10M' } },
    });
    form.cpu = '0.299';
    assert.throws(() => podResourcePatch(row, form, []), /CPU.*0\.3 核/);
    form.cpu = '0.3';
    form.cpuRequest = '0.1';
    form.memoryDw = 'Mi';
    form.memory = '1535';
    assert.throws(() => podResourcePatch(row, form, []), /内存.*1\.5 Gi/);
    form.memory = '1536';
    assert.deepEqual(podResourcePatch(row, form, []).spec.template.spec.resources, {
        requests: { cpu: '0.1' }, limits: { cpu: '0.3', memory: '1536Mi' },
    });
    spec.resources = { limits: { cpu: '1' } };
    const clear = resourceForm(spec.resources, metadata.annotations);
    clear.cpu = '';
    assert.deepEqual(podResourcePatch(row, clear, []).spec.template.spec.resources, { limits: { cpu: null } });
});

test('overview loads and edits the cluster group, keeps the release namespace and opens remote workloads', async () => {
    const {ctx, group, app, requests, patches, routes, events, groupPath, workloadPath} = await overviewFixture();
    await ctx.load();
    assert.equal(ctx.warning, '');
    assert.deepEqual(requests, [groupPath, ['/helm/releases/store','team'],
        ['/namespaces/team/appgroups/team.store/services'], '/apis/w7panel.com/v1alpha1/namespaces/team/microapps', workloadPath,
        '/apis/addon.w7panel.com/v1alpha1/namespaces/team/installs/team.store']);
    assert.equal(ctx.info.当前版本, '1.0');
    assert.equal(ctx.info.目标版本, undefined);
    assert.equal(ctx.info.应用名称, '商店');
    assert.equal(ctx.apps[0].app, app);
    ctx.navigate(ctx.apps[0], 'files');
    assert.deepEqual(routes[0].query, {resourceNamespace:'worker-space'});
    assert.equal(routes[0].params.group, 'team.store');
    ctx.editable = true;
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
    app.metadata.annotations['w7panel.com/group-name'] = 'team.store';
    await ctx.load();
    assert.equal(ctx.apps[0].app, app);
    app.metadata.labels['w7panel.com/group-name'] = 'team.store';
    app.metadata.annotations['w7panel.com/group-name'] = 'team.other';
    await ctx.load();
    assert.equal(ctx.apps[0].app, null);
    delete app.metadata.annotations['w7panel.com/group-name'];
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
        ? {data:{data:[web]}} : {data:{manifest,chart:{values:{replicas:2}}}};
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
    ctx.filter = 'all';
    assert.deepEqual(ctx.filtered.filter(row => !row.disabled).map(row => row.name), ['api']);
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

test('read-only overview ignores conflicting and additional Install quotas', async () => {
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
    assert.equal(ctx.canEditQuota, false);
    assert.deepEqual(ctx.quotaSummary.map(q => [q.name, formatResource(q.key, q.total)]), [
        ['CPU','4 核'], ['内存','8 GB'], ['带宽','100 Mbps'], ['系统盘','-'], ['并发数','-'],
    ]);
    assert.equal(ctx.quotas[0].total, 4);
    assert.equal(ctx.quotas[0].allocated, 0.8);
    assert.equal(reads, 1);
});

test('a pending Install clear cannot remove active AppGroup quotas or fill uncovered resources', async () => {
    const {group, row, client, record} = installFixture();
    record.spec.scheduling = {resourceLimits:{resources:{cpu:'0m',memory:'2Gi'}}};
    group.spec.scheduling.resourceLimits.coveredResources = ['cpu'];
    const config = await loadInstallConfig(client,group,row,null,[row]);
    assert.equal(config.quotas.find(q=>q.key==='cpu').total,4);
    assert.equal(config.quotas.find(q=>q.key==='memory').total,null);
    delete group.spec.scheduling;
    const [item] = await loadInstallConfigs(client,group,[row]);
    assert.ok(item.resources.quotas.every(q=>q.total===null));
});

test('batch config uses AppGroup totals, rechecks them and still verifies the Install before saving', async () => {
    const {ctx, group, app, k8sproxy, patches} = await overviewFixture({'w7.cc/role':'founder'});
    const source = installFixture();
    group.metadata.annotations = source.group.metadata.annotations;
    app.metadata.labels = {'w7panel.com/identifie':'seller-api'};
    source.record.spec.scheduling = {resourceLimits:{resources:{cpu:'8'}}};
    const get = k8sproxy.get;
    k8sproxy.get = async path => path.endsWith('/installs/store-config') ? {data:structuredClone(source.record)} : get(path);
    ctx.editable = true;
    await ctx.load();
    ctx.openQuota();
    assert.equal(ctx.quotaSummary[0].total,4);
    assert.equal(ctx.editQuota.form.quotas.cpu.value,'4');
    const [{resources:config}] = await loadInstallConfigs(k8sproxy,group,ctx.apps);
    const cpu = config.fields.find(f=>f.key==='cpu');
    assert.equal(cpu.total,4);
    cpu.value='2.5';
    assert.equal(previewResource(cpu,ctx.apps[0]).error,'超额');
    await assert.rejects(saveInstallConfig(k8sproxy,config),/超额/);
    cpu.value='1.5';
    source.record.spec.scheduling.resourceLimits.resources.cpu = '1';
    await ctx.checkQuotas([config]);
    group.spec.scheduling.resourceLimits.resources.cpu = '2';
    await assert.rejects(ctx.checkQuotas([config]),/配额或工作负载已变化/);
    group.spec.scheduling.resourceLimits.resources.cpu = '4';
    k8sproxy.get = get;
    await assert.rejects(ctx.checkQuotas([config]),/配额或工作负载已变化/);
    assert.equal(patches.length,0);
});

test('unlimited resource edits tolerate allocation changes and detect a newly applied quota', async () => {
    const {ctx, group, app, k8sproxy} = await overviewFixture();
    const source = installFixture();
    delete group.spec.scheduling;
    group.metadata.annotations = source.group.metadata.annotations;
    app.metadata.labels = {'w7panel.com/identifie':'seller-api'};
    const get = k8sproxy.get;
    k8sproxy.get = async path => path.endsWith('/installs/store-config') ? {data:source.record} : get(path);
    ctx.editable = true;
    await ctx.load();
    const [{resources}] = await loadInstallConfigs(k8sproxy,group,ctx.apps);
    resources.fields[0].value = '10';
    group.status.scheduling = {resources:{allocated:{cpu:'100'}}};
    await ctx.checkQuotas([resources]);
    group.spec.scheduling = {resourceLimits:{coveredResources:['cpu'],resources:{cpu:'2'}}};
    await assert.rejects(ctx.checkQuotas([resources]),/配额或工作负载已变化/);
});

test('batch rechecks every edited workload even when a replacement has identical resource limits', async () => {
    const {ctx, group, app, k8sproxy, patches} = await overviewFixture();
    const source = batchFixture();
    group.metadata.annotations = source.group.metadata.annotations;
    group.spec.identifie = 'seller';
    group.status.runtime.items.push({kind:'Deployment',name:'store',namespace:'team'});
    app.metadata.labels = {'w7panel.com/identifie':'seller-api'};
    const main = source.apps[0].app;
    main.metadata.generation = 2;
    const get = k8sproxy.get;
    k8sproxy.get = async path => {
        if (path.endsWith('/installs/store-config')) return {data:source.record};
        if (path.endsWith('/deployments/store')) return {data:structuredClone(main)};
        return get(path);
    };
    ctx.editable = true;
    await ctx.load();
    const configs = (await loadInstallConfigs(k8sproxy,group,ctx.apps)).map(item=>item.resources);
    assert.equal(configs[1].resourceRow.name,'store');
    await ctx.checkQuotas(configs);
    main.metadata.generation++;
    await assert.rejects(ctx.checkQuotas(configs), /工作负载已变化/);
    main.metadata.generation--;
    main.metadata.uid = 'replacement';
    await assert.rejects(ctx.checkQuotas(configs), /工作负载已变化/);
    assert.equal(patches.length,0);
});

test('workload detail reads Install once and clears stale values on refresh', async () => {
    const {detailFields, group, app, k8sproxy, setConfig} = await overviewFixture();
    const source = installFixture();
    group.metadata.annotations = source.group.metadata.annotations;
    setConfig([{name:'PORT',title:'端口',unit:'号'}]);
    app.spec.template.spec.containers[0].env = [{name:'PORT',value:'80'}];
    source.record.spec.installOptions[1].envkv = [{name:'PORT',value:'8081'}];
    const get = k8sproxy.get;
    let reads = 0;
    k8sproxy.get = async path => {
        if (!path.endsWith('/installs/store-config')) return get(path);
        reads++;
        assert.match(path,/namespaces\/team\/installs\//);
        return {data:source.record};
    };
    const rows = await detailFields();
    assert.equal(reads,1);
    assert.deepEqual(rows.map(f => [f.title,f.value,f.unit]), [['端口','8081','号']]);
    source.record.spec.installOptions = [];
    assert.equal((await detailFields())[0].value,'80');
    setConfig([]);
    assert.deepEqual(await detailFields(),[]);
});

test('workload detail leaves unconfigured fields blank even when startup parameters declare defaults', async () => {
    const {detailFields, app, setConfig} = await overviewFixture();
    setConfig([
        {name:'global.REGISTRY_NATIVE_PASSWORD', values_text:'default-password'},
        {name:'global.WEBHOOK_TOKEN', value:'default-token'},
        {name:'NOTE', type:'textarea', values_text:'example'},
        {name:'TIMEOUT', unit:'秒', values_text:'30'},
    ]);
    app.spec.template.spec.containers[0].env = [{name:'TIMEOUT', value:'0'}];
    assert.deepEqual((await detailFields()).map(f => [f.title, f.value, f.copyValue, f.unit]), [
        ['global.REGISTRY_NATIVE_PASSWORD','','',''], ['global.WEBHOOK_TOKEN','','',''],
        ['NOTE','','',''], ['TIMEOUT','0','0','秒'],
    ]);
});

test('workload configuration is read-only and keeps passwords masked by default', async () => {
    const {detailFields, app, setConfig} = await overviewFixture();
    setConfig([
        {name:'TIME', title:'超时', unit:'秒', description:'请求超时时间'}, {name:'PASSWORD'}, {name:'KEY'}, {name:'PRIVATE',hidden:true},
        {name:'NOTE',type:'textarea'}, {name:'LINES'},
    ]);
    app.spec.template.spec.containers[0].env = [
        {name:'TIME',value:'0'}, {name:'PASSWORD',value:'sensitive'}, {name:'KEY',valueFrom:{secretKeyRef:{}}},
        {name:'NOTE',value:'text'}, {name:'LINES',value:'a\nb'},
    ];
    const rows = await detailFields();
    assert.equal(rows[0].description, '请求超时时间');
    assert.deepEqual(rows.map(f => [f.title, f.value, f.unit, f.copyValue, f.multiline]), [
        ['超时','0','秒','0',false], ['PASSWORD','••••••','','',false], ['KEY','引用值','','',false],
        ['NOTE','text','','text',true], ['LINES','a\nb','','a\nb',true],
    ]);
    assert.equal(rows[1].readSecret(), 'sensitive');
    assert.equal(rows[2].readSecret, undefined);
});

test('configuration controls copy raw values independently of visibility and hide passwords on replacement', async () => {
    const { readFileSync } = await import('node:fs');
    const { parse, compileScript } = await import('vue/compiler-sfc');
    const { default: ts } = await import('typescript');
    const vue = await import('vue');
    const file = new URL('../src/views/app/pages/config-value.vue', import.meta.url);
    const {descriptor} = parse(readFileSync(file, 'utf8'));
    const script = compileScript(descriptor, { id:'config-value' });
    const output = ts.transpileModule(script.content, {compilerOptions:{module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2020}});
    const copied = [];
    const deps = {
        vue, '@vueuse/core':{useClipboard:()=>({copy:value=>copied.push(value)})},
        '@arco-design/web-vue':{Message:{success(){}, error:assert.fail}},
    };
    const mod = {};
    new Function('require','exports',output.outputText)(id=>deps[id],mod);
    const {group,row:{app}} = installFixture();
    const config = configSource([
        {name:'AUTH',type:'password'}, {name:'TOKEN'}, {name:'PASSWORD',values_text:'default'},
        {name:'KEY'}, {name:'COUNT',unit:'秒'},
    ]);
    app.spec.template.spec.containers[0].env = [
        {name:'AUTH',value:'first'}, {name:'TOKEN',value:'second'}, {name:'KEY',valueFrom:{secretKeyRef:{}}}, {name:'COUNT',value:'0'},
    ];
    const fields = await loadDetailInstallRows(app,{group,...config});
    const props = vue.reactive({field:fields[0]});
    const controls = mod.default.setup(props, {expose(){}});
    assert.equal(controls.displayValue.value, '••••••');
    await controls.copyConfig();
    assert.equal(controls.displayValue.value, '••••••');
    controls.masked.value = false;
    assert.equal(controls.displayValue.value, 'first');
    controls.masked.value = true;
    assert.equal(controls.displayValue.value, '••••••');
    controls.masked.value = false;
    props.field = fields[1];
    await vue.nextTick();
    assert.equal(controls.displayValue.value, '••••••');
    controls.masked.value = false;
    await controls.copyConfig();
    for (const field of fields.slice(2)) {
        props.field = field;
        await vue.nextTick();
        assert.equal(field.readSecret, undefined);
        await controls.copyConfig();
    }
    props.inline = true;
    props.field = fields[0];
    await vue.nextTick();
    assert.equal(controls.canCopy.value, false);
    controls.masked.value = false;
    assert.equal(controls.displayValue.value, 'first');
    await controls.copyConfig();
    assert.deepEqual(copied, ['first','second','0']);
});

test('shared bandwidth displays the configured quota out of 2000 Mbps independently of traffic', async () => {
    const {ctx,group} = await overviewFixture();
    group.status.scheduling = {resources:{allocated:{cpu:'2',pods:'3'},used:{
        cpu:'500m',memory:'0','egress-bandwidth':'150M','ingress-bandwidth':'20M',
    }}};
    await ctx.load();
    assert.ok(Number.isNaN(ctx.usage[0].used), 'ignore the historical AppGroup sample');
    assert.equal(ctx.usage[2].used,100e6);
    assert.equal(ctx.displayQuota(ctx.usage[2].key,ctx.usage[2].total), '2000 Mbps');
    ctx.liveUsage = group.status.scheduling.resources.used;
    assert.deepEqual(ctx.usage.map(q => [q.name,q.ratio]), [
        ['CPU',0.125],['内存',0],['带宽',0.05],['系统盘',null],['并发数',null],
    ]);
    assert.deepEqual(ctx.usage.slice(1, 3).map(({number, unit}) => [number, unit]),
        [['0', 'Mi'], ['100', 'Mbps']]);
    ctx.liveUsage['ingress-bandwidth'] = '180M';
    assert.equal(ctx.usage[2].used,100e6);
    assert.equal(ctx.usage.at(-1).used, 3);
    assert.ok(Number.isNaN(ctx.usage.at(-2).used));
});

test('the shared 2000 Mbps meter stacks both configured limits without using live samples', () => {
    const {group} = fixture();
    const limits = group.spec.scheduling.resourceLimits;
    limits.resources['ingress-bandwidth'] = '200M';
    const usage = () => quotaUsage(group, quotaSummary(group), {'egress-bandwidth':'20M','ingress-bandwidth':'20M'});
    assert.equal(usage().length, 5);
    assert.equal(usage()[2].total, 2000e6);
    assert.equal(usage()[2].used, 300e6);
    assert.equal(usage()[2].ratio, 0.15);
    assert.deepEqual(usage()[2].directions.map(line => line.number), ['100', '200']);
    assert.deepEqual(usage()[2].directions.map(line => [line.name,line.used,line.total,line.ratio]), [
        ['上行带宽',100e6,2000e6,0.05], ['下行带宽',200e6,2000e6,0.1],
    ]);
    limits.resources['ingress-bandwidth'] = '1G';
    assert.equal(usage()[2].directions[1].number, '1000');
    assert.equal(usage()[2].directions[1].ratio, 0.5);
    assert.equal(usage()[2].ratio, 0.55);
    limits.coveredResources = ['egress-bandwidth'];
    assert.equal(usage()[2].ratio, 0.05);
    assert.equal(usage()[2].directions[1].total, 2000e6);
    assert.equal(usage()[2].directions[1].used, 0);
    assert.equal(usage()[2].directions[1].ratio, 0);
});

test('overview rounds usage and limits to two decimals after unit conversion without rounding progress', async () => {
    const {ctx, group} = await overviewFixture();
    const resources = {'egress-bandwidth':'80.125M', 'ingress-bandwidth':'120.124M'};
    group.spec.scheduling.resourceLimits = {coveredResources:Object.keys(resources), resources};
    await ctx.load();
    ctx.clusterTotals = {cpu:7.875, memory:quantity('16001Mi'), 'rootfs-disk-size':quantity('100.125Gi'), pods:110};
    ctx.liveUsage = {cpu:'2125m', memory:'1025Mi', 'rootfs-disk-size':'1.2349Gi', pods:5};
    const cards = ctx.usage;
    assert.deepEqual(cards.map(card => ctx.displayQuota(card.key, card.total)),
        ['7.88 核', '15.63 Gi', '2000 Mbps', '100.13 Gi', '110 个']);
    assert.deepEqual(cards[2].directions.map(line => line.number), ['80.13', '120.12']);
    assert.deepEqual([cards[0].number, cards[1].number, cards[3].number, cards[4].number], ['2.13', '1', '1.23', '5']);
    assert.equal(cards[0].ratio, 2.125 / 7.875);
    assert.equal(cards[1].ratio, 1025 / 16001);
    assert.equal(ctx.displayQuota('cpu', quantity('1005m')), '1.01 核');
    assert.equal(ctx.displayQuota('cpu', quantity('1m')), '0 核');
});

test('unlimited cards use node and PVC capacities without adding quota or changing admission', async () => {
    const group = {spec:{}};
    const calls = [];
    const claimPath = '/api/v1/namespaces/team/persistentvolumeclaims/shared';
    const client = {async get(path) {
        calls.push(path);
        if (path === claimPath) return {data:{spec:{resources:{requests:{storage:'50Gi'}}},status:{capacity:{storage:'30Gi'}}}};
        return {data:{items:[{cpu:'1500m',memory:'2Gi',pods:'110'}, {cpu:'2',memory:'1024Mi',pods:'40'}]
            .map(allocatable => ({status:{allocatable}}))}};
    }};
    const panel = {async get(path) { calls.push(path); }};
    const {app, row} = fixture();
    app.spec.template.spec.volumes = [{persistentVolumeClaim:{claimName:'shared'}}];
    const summary = quotaSummary(group);
    const totals = await loadClusterTotals(panel,client,summary,new AbortController().signal,[row]);
    const cards = quotaUsage(group,summary,{cpu:'350m', memory:'1536Mi','egress-bandwidth':'5','rootfs-disk-size':'6Gi',pods:30},totals);
    assert.deepEqual(cards.map(r => r.total),[3.5, quantity('3Gi'),2000e6,quantity('30Gi'),150]);
    assert.deepEqual(cards.slice(1).map(r => r.ratio),[0.5,0,0.2,0.2]);
    assert.equal(cards[2].number,'0');
    assert.ok(summary.every(r => r.total === null));
    assert.ok(quotaRows(group,[]).every(r => r.total === null));
    assert.deepEqual(calls,['/api/v1/nodes',claimPath]);
    calls.length = 0;
    await loadClusterTotals(panel,client,summary.map(r => ({...r,total:1})),new AbortController().signal,[row]);
    assert.deepEqual(calls,[]);
});

test('overview sums PVC capacity once per namespace and name across workloads and Helm resources', async () => {
    const {ctx, group, app, k8sproxy, panelApi, watchAppGroup} = await overviewFixture();
    const key = 'rootfs-disk-size';
    const shared = {persistentVolumeClaim:{claimName:'shared'}};
    app.spec.template.spec.volumes = [shared, shared, {emptyDir:{}}, {persistentVolumeClaim:{claimName:'other'}}];
    await ctx.load();
    ctx.resources.push({...ctx.apps[0], name:'second'}, ...collectResources([
        {apiVersion:'v1', kind:'PersistentVolumeClaim',metadata:{name:'shared',namespace:'worker-space'}},
        {apiVersion:'v1', kind:'PersistentVolumeClaim',metadata:{name:'shared'}},
    ],group,[],'team'));
    const paths = new Map([
        ['/api/v1/namespaces/worker-space/persistentvolumeclaims/shared','1Gi'],
        ['/api/v1/namespaces/worker-space/persistentvolumeclaims/other','512Mi'],
        ['/api/v1/namespaces/team/persistentvolumeclaims/shared','1536Mi'],
    ]);
    const calls = [];
    let cleanup;
    k8sproxy.get = async (path, options) => {
        if (path === '/api/v1/nodes') return {data:{items:[{status:{allocatable:{pods:110}}}]}};
        calls.push([path, options.signal, options.noAlert]);
        return {data:{status:{capacity:{storage:paths.get(path)}}}};
    };
    panelApi.get = async path => { calls.push([path]); };
    await watchAppGroup(group, null, fn => {cleanup = fn;});
    assert.deepEqual(calls.map(([path]) => path).sort(), [...paths.keys()].sort());
    assert.ok(calls.every(([,signal,quiet]) => quiet && !signal.aborted));
    ctx.liveUsage = {[key]:'768Mi', 'ephemeral-storage':'1Gi'};
    const disk = ctx.usage.find(card => card.key === key);
    assert.equal(disk.total, quantity('3Gi'));
    assert.equal(disk.used, quantity('768Mi'));
    assert.equal(disk.ratio, 0.25);
    cleanup();
    assert.ok(calls.every(([,signal]) => signal.aborted));
});

test('StatefulSet retained claims use live capacity and exclude unrelated PVCs in the same namespace', async () => {
    const {app, row} = fixture('StatefulSet', 0);
    app.spec.volumeClaimTemplates = [{metadata:{name:'data'}}];
    app.spec.template.spec.volumes = [{persistentVolumeClaim:{claimName:'data-api-1'}}];
    const calls = [];
    const client = {async get(path) {
        calls.push(path);
        return {data:{items:['data-api-0','data-api-1','data-api-1-copy','data-other-0','unrelated'].map(name =>
            ({metadata:{name},status:{capacity:{storage:'2Gi'}}}))}};
    }};
    const key = 'rootfs-disk-size';
    const totals = await loadClusterTotals({},client,[{key,total:null}],undefined,[row]);
    assert.deepEqual(calls,['/api/v1/namespaces/team/persistentvolumeclaims']);
    assert.equal(totals[key],quantity('4Gi'));
});

test('missing or inaccessible PVCs never produce a partial total or fall back to disk metrics', async () => {
    const key = 'rootfs-disk-size';
    const paths = [];
    const panel = {async get(path) { paths.push(path); }};
    const rows = ['known','unknown'].map(name => ({name,namespace:'team',api:'v1',kind:'PersistentVolumeClaim'}));
    for (const storage of [undefined, 'invalid', '0', 'denied']) {
        const client = {async get(path) {
            if (path.endsWith('/known')) return {data:{status:{capacity:{storage:'1Gi'}}}};
            if (storage === 'denied') throw new Error('forbidden');
            return {data:{spec:{resources:{requests:{storage:'5Gi'}}},status:{capacity:{storage}}}};
        }};
        const totals = await loadClusterTotals(panel,client,[{key,total:null}],undefined,rows);
        const [card] = quotaUsage({},[{key,total:null}],{[key]:'1Mi'},totals);
        assert.equal(card.total,null);
        assert.equal(card.ratio,null);
        assert.equal(card.number,'1');
    }
    assert.deepEqual(paths,[]);
});

function localPathFixture() {
    const key = 'rootfs-disk-size';
    const names = ['data', 'mirror', 'db', 'remote'];
    const rows = names.map(name => ({name,namespace:'team',api:'v1',kind:'PersistentVolumeClaim'}));
    const pvs = {
        'pv-data': {hostPath:{path:'/srv/data/app'}},
        'pv-mirror': {hostPath:{path:'/mirror/cache'}},
        'pv-db': {local:{path:'/srv/data/db'},nodeAffinity:{required:{nodeSelectorTerms:[
            {matchExpressions:[{key:'kubernetes.io/hostname',operator:'In',values:['node-b']}]},
        ]}}},
    };
    const client = {async get(path) {
        const name = path.split('/').at(-1);
        if (path.startsWith('/api/v1/persistentvolumes/')) {
            if (!pvs[name]) throw new Error('forbidden');
            return {data:{metadata:{name},spec:pvs[name]}};
        }
        if (!path.startsWith('/api/v1/namespaces/team/persistentvolumeclaims/')) throw new Error(path);
        const annotations = ['data','mirror'].includes(name) ? {'volume.kubernetes.io/selected-node':'node-a'} : {};
        return {data:{metadata:{name,namespace:'team',annotations},
            spec:{storageClassName:name === 'remote' ? 'longhorn' : 'local-path', volumeName:'pv-' + name},
            status:{phase:'Bound',capacity:{storage:name === 'remote' ? '2Gi' : '1Gi'}}}};
    }};
    const calls = [];
    const sample = (instance, mountpoint, device, size) => ({
        metric:{instance,mountpoint,device,fstype:'ext4',job:'default/w7panel-metrics-node-exporter'},
        values:[[Math.floor(Date.now()/1000), String(quantity(size))]],
    });
    const result = [
        sample('node-a', '/', '/dev/vda', '90Gi'),
        sample('node-a', '/srv/data', '/dev/vdb', '8Gi'),
        sample('node-a', '/mirror', '/dev/vdb', '8Gi'),
        sample('node-b', '/srv', '/dev/vdb', '16Gi'),
        sample('node-b', '/srv/dat', '/dev/vdc', '99Gi'),
    ];
    const panel = {async get(path, options) {
        calls.push([path, options?.params?.query]);
        if (path === '/metrics/query-range') return {data:{data:{resultType:'matrix',result}}};
        throw new Error(path);
    }};
    const load = async () => (await loadClusterTotals(panel,client,[{key,total:null}],new AbortController().signal,rows))[key];
    return {load, calls, pvs, result};
}

test('local-path uses the longest matching mount per node, counts each device once and adds Longhorn capacity', async () => {
    const {load, calls} = localPathFixture();
    assert.equal(await load(), quantity('26Gi'));
    assert.deepEqual(calls.map(([path]) => path), ['/metrics/query-range', '/metrics/query-range']);
    for (const node of ['node-a', 'node-b']) {
        assert.ok(calls.some(([,query]) => query.includes('node_filesystem_size_bytes') && query.includes(`instance="${node}"`)));
    }
});

test('custom local-path classes can be identified from the PVC or PV and share the node root filesystem', async () => {
    const key = 'rootfs-disk-size';
    const rows = ['one', 'two'].map(name => ({name,namespace:'team',api:'v1',kind:'PersistentVolumeClaim'}));
    const client = {async get(path) {
        const name = path.split('/').at(-1);
        if (path.startsWith('/api/v1/persistentvolumes/')) {
            const annotations = name === 'pv-two' ? {'pv.kubernetes.io/provisioned-by':'rancher.io/local-path'} : {};
            return {data:{metadata:{annotations},spec:{hostPath:{path:'/opt/local-path-provisioner/' + name}}}};
        }
        const annotations = {'volume.kubernetes.io/selected-node':'node-a'};
        if (name === 'one') annotations['volume.kubernetes.io/storage-provisioner'] = 'rancher.io/local-path';
        return {data:{metadata:{name,annotations},spec:{storageClassName:'custom',volumeName:'pv-' + name},
            status:{phase:'Bound',capacity:{storage:'1Gi'}}}};
    }};
    const root = {metric:{instance:'node-a',mountpoint:'/',device:'/dev/vda'},values:[[1,'1024'],[2,String(quantity('80Gi'))]]};
    const panel = {async get() {return {data:{data:{result:[root]}}};}};
    const totals = await loadClusterTotals(panel, client, [{key,total:null}], undefined, rows);
    assert.equal(totals[key], quantity('80Gi'));
});

test('unresolved local-path filesystems never substitute PVC capacity, a partial total or cluster disk metrics', async () => {
    for (const unavailable of ['metrics', 'PV', 'node', 'rebound', 'bad sample']) {
        const {load, calls, pvs, result} = localPathFixture();
        if (unavailable === 'metrics') result.length = 0;
        if (unavailable === 'PV') delete pvs['pv-db'];
        if (unavailable === 'node') result.splice(3);
        if (unavailable === 'rebound') pvs['pv-data'].claimRef = {name:'other',namespace:'team'};
        if (unavailable === 'bad sample') result[1].values[0][1] = 'NaN';
        assert.equal(await load(), undefined, unavailable);
        assert.ok(!calls.some(([path]) => path === '/metrics/usage/disk'));
    }
});

test('Longhorn uses bound capacity even with a custom storage class and does not require node metrics', async () => {
    const key = 'rootfs-disk-size';
    const rows = [{name:'data',namespace:'team',api:'v1',kind:'PersistentVolumeClaim'}];
    const pvc = {
        metadata:{annotations:{'volume.kubernetes.io/storage-provisioner':'driver.longhorn.io'}},
        spec:{storageClassName:'custom-longhorn',volumeName:'pv-data',resources:{requests:{storage:'20Gi'}}},
        status:{phase:'Bound',capacity:{storage:'12Gi'}},
    };
    const paths = [];
    const client = {async get(path) {paths.push(path); return {data:pvc};}};
    const load = total => loadClusterTotals(client,client,[{key,total}],undefined,rows);
    assert.deepEqual(await load(quantity('6Gi')), {});
    assert.deepEqual(paths, []);
    assert.deepEqual(await load(null), {[key]:quantity('12Gi')});
    assert.deepEqual(paths, ['/api/v1/namespaces/team/persistentvolumeclaims/data']);
    paths.length = 0;
    delete pvc.metadata.annotations;
    pvc.spec.storageClassName = 'disk-default';
    assert.deepEqual(await load(null), {[key]:quantity('12Gi')});
    assert.deepEqual(paths, ['/api/v1/namespaces/team/persistentvolumeclaims/data']);
    pvc.status.phase = 'Pending';
    assert.deepEqual(await load(null), {});
});

test('unavailable cluster totals stay unknown and the metrics fallback converts millicores', async () => {
    const panel = {async get(path) {
        return {data:{cpu:{total:3200},memory:{total:1024}}};
    }};
    const client = {async get(){ throw new Error('forbidden'); }};
    const summary = quotaSummary({});
    const totals = await loadClusterTotals(panel,client,summary,new AbortController().signal);
    assert.deepEqual(totals,{cpu:3.2,memory:1024});
    const cards = quotaUsage({},summary,{pods:0},totals);
    assert.equal(cards[4].ratio,null);
    assert.equal(cards[4].number,'0');
    assert.equal(cards[3].number,'-');
});

test('overview compares measured system directory bytes with the disk limit without changing allocations', async () => {
    const {ctx, group} = await overviewFixture();
    const key = 'rootfs-disk-size';
    group.spec.scheduling.resourceLimits = {coveredResources:[key], resources:{[key]:'2Gi'}};
    group.status.scheduling = {resources:{allocated:{[key]:'128Mi'}}};
    await ctx.load();
    const disk = () => ctx.usage.find(row => row.key === key);
    assert.equal(ctx.displayQuota(key, disk().used), '-');
    ctx.liveUsage = { 'ephemeral-storage': '1Gi' };
    assert.equal(ctx.displayQuota(key, disk().used), '-');
    ctx.liveUsage = {[key]:'1536Mi'};
    assert.equal(ctx.displayQuota(key, disk().used), '1.5 Gi');
    assert.equal(disk().ratio, 0.75);
    ctx.liveUsage = {[key]:'0'};
    assert.equal(ctx.displayQuota(key, disk().used), '0 Mi');
    assert.equal(disk().ratio, 0);
    ctx.liveUsage = {'longhorn-actual-size':'1536Mi'};
    assert.equal(ctx.displayQuota(key, disk().used), '-');
    assert.equal(disk().ratio, null);
    ctx.liveUsage = {'longhorn-actual-size':'1536Mi', [key]:'0'};
    assert.equal(ctx.displayQuota(key, disk().used), '0 Mi');
    assert.equal(disk().ratio, 0);
    assert.equal(group.status.scheduling.resources.allocated[key], '128Mi');
});

test('Pod resource edits validate quota and patch only changed fields in the workload namespace', async () => {
    const {ctx, patches, workloadPath, k8sproxy, app, group} = await overviewFixture();
    await ctx.load();
    const row = ctx.apps[0];
    ctx.openPod(row);
    assert.ok(!ctx.editPod);
    ctx.editable = true;
    ctx.openPod(row);
    assert.equal(ctx.editPod,app);
    const template = app.spec.template;
    const form = resourceForm(template.spec.resources,template.metadata.annotations);
    form.cpu = '3';
    await assert.rejects(savePodResources(k8sproxy,group,app,form,ctx.apps), /超出配额/);
    assert.equal(patches.length, 0);
    form.cpu = '1.5';
    form.cpuRequest = '1';
    form.down = '10';
    assert.equal(await savePodResources(k8sproxy,group,app,form,ctx.apps), true);
    assert.deepEqual(patches, [{path:workloadPath,body:{
        metadata:{uid:'id',resourceVersion:'12'},
        spec:{template:{
            metadata:{annotations:{'kubernetes.io/ingress-bandwidth':'10M'}},
            spec:{resources:{limits:{cpu:'1.5'},requests:{cpu:'1'}}},
        }},
    }}]);
});

for (const kind of ['Install','BootstrapInstall']) {
    test(kind + ' stops selected workloads but requires every application to start a disabled declaration', async () => {
        const {ctx, group, app, k8sproxy, patches, workloadPath} = await overviewFixture();
        const bootstrap = kind === 'BootstrapInstall';
        const source = installFixture();
        group.metadata.annotations = source.group.metadata.annotations;
        const record = bootstrap ? bootstrapFixture(group) : source.record;
        delete record.spec.enabled;
        const path = '/apis/addon.w7panel.com/v1alpha1/' + (bootstrap ? 'bootstrapinstalls/platform-store' : 'namespaces/team/installs/store-config');
        const get = k8sproxy.get;
        const other = structuredClone(app);
        Object.assign(other.metadata, {name:'worker',uid:'worker-id'});
        k8sproxy.get = async url => {
            if (url === path) return {data:record};
            if (url === workloadPath.replace('/deployments/api','/deployments/worker')) return {data:other};
            return get(url);
        };
        k8sproxy.patch = async (url, body, options) => {
            patches.push({url, body, options});
            if (url === workloadPath) return {data:app};
            record.spec.enabled = body.at(-1).value;
            return {data:record};
        };
        await ctx.load();
        ctx.selectedKeys = [ctx.apps[0].id];
        assert.equal(ctx.canBatch('stop'),false);
        ctx.editable = true;
        await ctx.load();
        assert.deepEqual(ctx.selectedKeys, []);
        assert.equal(ctx.canBatch('stop'),false);
        ctx.selectedKeys = [ctx.apps[0].id];
        assert.equal(ctx.canBatch('start'), false);
        assert.equal(ctx.canBatch('stop'), true);
        assert.equal(ctx.canBatch('restart'), true);
        ctx.confirmBatch('stop');
        assert.match(ctx.dialog.content, /worker-space\/api/);
        await ctx.dialog.onOk();
        assert.equal(ctx.error, undefined);
        assert.equal(patches[0].url, workloadPath);
        assert.equal(patches[0].body.spec.replicas, 0);
        assert.equal(record.spec.enabled, undefined);
        assert.deepEqual(ctx.selectedKeys, []);

        record.spec.enabled = false;
        await ctx.load();
        assert.equal(ctx.groupStatus, '停用中');
        ctx.selectedKeys = [ctx.apps[0].id];
        assert.equal(ctx.canBatch('restart'), false);
        assert.equal(ctx.canBatch('stop'), false);
        group.status.runtime.items.push({kind:'Deployment', name:'worker', namespace:'worker-space'});
        app.metadata.annotations['addon.w7panel.com/resume'] = '{"0":2}';
        other.metadata.annotations['addon.w7panel.com/resume'] = '{"0":2}';
        await ctx.load();
        assert.equal(ctx.groupStatus, '已停用');
        assert.equal(ctx.apps.length, 2);
        assert.equal(ctx.apps[0].suspended, true);
        assert.equal(ctx.canBatch('start'), false);
        ctx.selectedKeys = [ctx.apps[0].id];
        assert.equal(ctx.canBatch('start'), false);
        ctx.selectedKeys = ctx.apps.map(row => row.id);
        assert.equal(ctx.canBatch('start'), true);
        ctx.confirmBatch('start');
        assert.ok(ctx.dialog.content.includes(bootstrap ? 'BootstrapInstall「platform-store」' : 'Install「team/store-config」'));
        assert.match(ctx.dialog.content, /整个应用组/);
        await ctx.dialog.onOk();
        assert.equal(ctx.groupStatus, '启动中');
        assert.ok(ctx.lifecycleTimer);
        assert.deepEqual(ctx.selectedKeys, []);
        assert.equal(!!ctx.lifecycle?.configurable,!bootstrap);
        assert.equal(patches.length, 2);
        assert.equal(patches[1].url, path);
        assert.equal(patches[1].options.headers['Content-Type'], 'application/json-patch+json');
        assert.deepEqual(patches[1].body, [
            {op:'test',path:'/metadata/uid',value:bootstrap ? 'boot-id' : 'install-id'},
            {op:'test',path:'/metadata/resourceVersion',value:bootstrap ? '33' : '98'},
            {op:'add',path:'/spec/enabled',value:true},
        ]);

        record.spec.enabled = false;
        group.status.runtime.items = [];
        await ctx.load();
        assert.equal(ctx.apps.length, 0);
        assert.equal(ctx.canBatch('start'), false);
        ctx.dialog = undefined;
        ctx.confirmBatch('start');
        assert.equal(ctx.dialog, undefined);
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
    const {ctx, group, app, k8sproxy, workloadPath} = await overviewFixture();
    const source = installFixture();
    group.metadata.annotations = source.group.metadata.annotations;
    const get = k8sproxy.get;
    k8sproxy.get = async path => path.endsWith('/installs/store-config') ? {data:source.record} : get(path);
    const writes = [];
    k8sproxy.patch = async (path, body) => {
        writes.push({path,body});
        if (path === workloadPath) return {data:app};
        throw {response:{status:409}};
    };
    ctx.editable = true;
    await ctx.load();
    ctx.selectedKeys = [ctx.apps[0].id];
    ctx.confirmBatch('restart');
    await ctx.dialog.onOk();
    assert.equal(writes[0].path, workloadPath);
    assert.ok(writes[0].body.spec.template.metadata.annotations['kubectl.kubernetes.io/restartedAt']);
    source.record.spec.enabled = false;
    await ctx.load();
    ctx.selectedKeys = [ctx.apps[0].id];
    ctx.confirmBatch('start');
    await ctx.dialog.onOk();
    assert.match(ctx.error, /Install 已变化/);
    assert.equal(writes.length, 2);
    assert.ok(writes[1].path.endsWith('/installs/store-config'));
    assert.deepEqual(ctx.selectedKeys, []);
    ctx.selectedKeys = [ctx.apps[0].id];
    assert.equal(ctx.canBatch('start'), true);
    assert.equal(ctx.canBatch('stop'), false);
    ctx.confirmBatch('start');
    await ctx.load();
    ctx.selectedKeys = [ctx.apps[0].id];
    await ctx.dialog.onOk();
    assert.equal(writes.length, 2);
});

test('unmanaged groups use replica start and stop in the workload namespace', async () => {
    const {ctx, k8sproxy, patches, workloadPath, app} = await overviewFixture();
    legacyQuotaClient(k8sproxy);
    ctx.editable = true;
    await ctx.load();
    assert.equal(ctx.warning, '');
    assert.equal(!!ctx.lifecycle?.configurable, false);
    ctx.selectedKeys = [ctx.apps[0].id];
    assert.equal(ctx.canBatch('stop'), true);
    ctx.confirmBatch('stop');
    await ctx.dialog.onOk();
    assert.equal(patches[0].path, workloadPath);
    assert.equal(patches[0].body.spec.replicas, 0);
    app.spec.replicas = 0;
    Object.assign(app.metadata.annotations, patches[0].body.metadata.annotations);
    await ctx.load();
    ctx.selectedKeys = [ctx.apps[0].id];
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
    assert.equal(!!ctx.lifecycle?.configurable,false);
    assert.equal(ctx.groupStatus,'已停用');
    ctx.selectedKeys = [ctx.apps[0].id];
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
    const {ctx,group,app,k8sproxy,patches,workloadPath} = await overviewFixture();
    const record = bootstrapFixture(group);
    record.spec.enabled = true;
    const path = '/apis/addon.w7panel.com/v1alpha1/bootstrapinstalls/platform-store';
    const get = k8sproxy.get;
    k8sproxy.get = async url => url === path ? {data:record} : get(url);
    let status = 403;
    k8sproxy.patch = async url => {
        patches.push(url);
        if (url === workloadPath) return {data:app};
        if (status === 409) record.spec.enabled = true;
        throw {response:{status}};
    };
    ctx.editable = true;
    await ctx.load();
    ctx.selectedKeys = [ctx.apps[0].id];
    ctx.confirmBatch('restart');
    await ctx.dialog.onOk();
    record.spec.enabled = false;
    await ctx.load();
    ctx.selectedKeys = [ctx.apps[0].id];
    ctx.confirmBatch('start');
    await ctx.dialog.onOk();
    assert.match(ctx.error,/没有修改 BootstrapInstall 的权限/);
    status = 409;
    ctx.selectedKeys = [ctx.apps[0].id];
    ctx.confirmBatch('start');
    await ctx.dialog.onOk();
    assert.match(ctx.error,/BootstrapInstall 已变化/);
    assert.equal(ctx.lifecycle.enabled,true);
    ctx.selectedKeys = [ctx.apps[0].id];
    assert.equal(ctx.canBatch('start'),false);
    assert.equal(ctx.canBatch('restart'),true);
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
            assert.equal(!!ctx.lifecycle?.configurable,false);
            assert.deepEqual(ctx.quotaSummary,quotaSummary(group));
            assert.equal(ctx.configure, undefined);
            ctx.selectedKeys = [ctx.apps[0].id];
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

test('batch capture round-trips domain groups, native storage and device parameters in one guarded patch', async () => {
    const {group, apps, record, client, calls} = batchFixture();
    const [root] = record.spec.installOptions;
    record.spec.ingressHost = 'shop.example.com';
    record.spec.ingressForceHttps = true;
    root.domainGroups = [
        {param:'DOMAIN_URL', host:'shop.example.com', autoSSL:true},
        {param:'DOMAIN_URL_2', host:'api.example.com', dnsProfileId:'existing'},
    ];
    root.pvcname = 'disk-a';
    root.volumesMounts = [{name:'data', mountPath:'/data', subPath:'original', readOnly:true}];
    root.envkv.push({name:'DOMAIN_URL', value:'shop.example.com'}, {name:'PVC_NAME', value:'disk-a'},
        {name:'SIZE', value:'512Mi'}, {name:'CLASS', value:'local'}, {name:'MODE', value:'ReadWriteOnce'});
    root.helmValues = {CLASS:'fast'};
    const before = structuredClone(record);
    const panel = {async get() { return {data:[{identifie:'seller', requirePvc:true, requireDomain:true,
        ingress:root.domainGroups.map(g => ({domainParam:g.param, routes:[{}]})), startParams:[
            {name:'SIZE',values_text:'%STORAGE_SIZE%',lock:true}, {name:'CLASS',values_text:'%STORAGE_CLASS_NAME%',lock:true},
            {name:'MODE',values_text:'%STORAGE_RW_MODE%'}, {name:'PVC_NAME',values_text:'%PVC_NAME%'},
        ]}]}; }};
    const items = await loadInstallConfigs(client, group, apps, null, panel);
    const params = bindInstalledModules(items);
    const [module] = params.modules;
    const [option] = structuredClone(params.installOptions);
    assert.equal(module.requirePvc, true);
    assert.equal(option.domainGroups[0].host, 'shop.example.com');
    assert.equal(option.domainGroups[1].dnsProfileId, 'existing');
    assert.equal(option.pvcname, 'disk-a');
    assert.ok(!module.startParams.some(p => p.name === 'PVC_NAME' || p.name === 'DOMAIN_URL'));
    assert.equal(module.startParams.find(p => p.name === 'SIZE').values_text, '%STORAGE_SIZE%');
    const env = Object.fromEntries(option.envKv.map(entry => [entry.name, entry]));
    assert.equal(env.SIZE.value, '0.5Gi');
    assert.equal(env.CLASS.value, 'fast');
    option.volumesMounts = structuredClone(module.volumesMounts);
    assert.deepEqual(installChanges(capturedConfigs(items, [option])), []);
    option.domainGroups[0].host = 'new.example.com';
    option.domainGroups[0].autoSSL = false;
    option.pvcname = 'disk-b';
    option.volumesMounts[0].subPath = 'new-path';
    env.SIZE.value = '0Gi';
    await assert.rejects(saveInstallConfig(client, capturedConfigs(items, [option])), /存储大小/);
    env.SIZE.value = '8Gi';
    env.CLASS.value = 'slow';
    env.MODE.value = 'ReadWriteMany';
    await saveInstallConfig(client, capturedConfigs(items, [option]));
    assert.equal(calls.length, 2);
    const changes = Object.fromEntries(calls[1].body.filter(p => p.op !== 'test').map(p => [p.path, p.value]));
    const base = '/spec/installOptions/0';
    assert.deepEqual(changes, {
        '/spec/ingressHost':'new.example.com', '/spec/ingressForceHttps':false,
        [base+'/domainGroups']:[{param:'DOMAIN_URL',host:'new.example.com',autoSSL:false,dnsProfileId:''}, root.domainGroups[1]],
        [base+'/pvcname']:'disk-b', [base+'/volumesMounts/0/subPath']:'new-path',
        [base+'/envkv/2/value']:'new.example.com', [base+'/envkv/3/value']:'disk-b',
        [base+'/envkv/4/value']:'8Gi', [base+'/helmValues/CLASS']:'slow', [base+'/envkv/6/value']:'ReadWriteMany',
    });
    assert.deepEqual(record, before);
});

test('editing an inherited child domain leaves the root host and other modules untouched', async () => {
    const {group, apps, record, client, calls} = batchFixture();
    record.spec.ingressHost = 'main.example.com';
    record.spec.ingressForceHttps = true;
    const child = record.spec.installOptions[1];
    delete child.domainGroups;
    child.envkv.push({name:'CLAIM',value:'current'});
    const panel = {async get() {return {data:[{identifie:'seller-api', requireDomain:true, startParams:[
        {name:'CLAIM', values_text:'%PVC_NAME%',lock:true}, {name:'HIDDEN_SIZE',values_text:'%STORAGE_SIZE%',hidden:true},
        {name:'STORAGE_CLASS_NAME',module_name:'mysql'},
    ]}]}; }};
    const items = await loadInstallConfigs(client, group, apps.reverse(), null, panel);
    const params = bindInstalledModules(items);
    const [module] = params.modules;
    assert.equal(params.installOptions[0].domainGroups[0].host, 'main.example.com');
    assert.deepEqual(module.startParams.filter(f=>f.values_text).map(f=>f.name), ['CLAIM','STORAGE_CLASS_NAME']);
    const [option] = structuredClone(params.installOptions);
    option.domainGroups[0].host = 'child.example.com';
    option.envKv.find(e=>e.name === 'CLAIM').value = 'changed';
    await saveInstallConfig(client, capturedConfigs(items, [option]));
    const patch = calls[1].body.slice(2);
    assert.ok(patch.every(p=>p.path.startsWith('/spec/installOptions/1/')));
    assert.equal(patch.find(p=>p.path.endsWith('/domainGroups')).value[0].host,'child.example.com');
    assert.equal(patch.find(p=>p.path.endsWith('/value')).value,'changed');
});

test('legacy domain rules and existing storage survive an unrelated startup edit', async () => {
    const {group, apps, record, client, calls} = batchFixture();
    record.spec.ingressSeletorName = 'public';
    const [root] = record.spec.installOptions;
    root.envkv.push({name:'SITE_URL', value:'https://shop.example.com'});
    root.pvcname = 'disk';
    const panel = {async get() {return {data:[{identifie:'seller', requireDomain:true,
        ingress:[{name:'private'}, {name:'public'}], startParams:[{name:'PORT'},{name:'SITE_URL',values_text:'%DOMAIN_URL%'}]}]}; }};
    const items = await loadInstallConfigs(client, group, apps, null, panel);
    const params = bindInstalledModules(items);
    const [option] = structuredClone(params.installOptions);
    assert.equal(params.ingressSeletorName, 'public');
    assert.equal(option.domainGroups[0].host, 'shop.example.com');
    assert.equal(option.domainGroups[0].autoSSL, true);
    option.envKv.find(e=>e.name==='PORT').value = '8070';
    await saveInstallConfig(client,capturedConfigs(items, [option], params));
    assert.deepEqual(calls[1].body.slice(2), [
        {op:'test',path:'/spec/installOptions/0/envkv/0/name',value:'PORT'},
        {op:'add',path:'/spec/installOptions/0/envkv/0/value',value:'8070'},
    ]);
    const changes = installChanges(capturedConfigs(items, [option], {ingressSeletorName:'private'}));
    assert.ok(changes.some(c=>c.name==='/spec/ingressSeletorName' && c.value==='private'));
});

test('batch preserves native parameter types, external references and schema metadata without exposing raw env', async () => {
    const {group, apps, client, record} = batchFixture();
    record.spec.installOptions[0].envkv.push({name:'PRIVATE',value:'secret'}, {name:'INTERNAL',value:'internal'},
        {name:'EXTERNAL',value:'127.0.0.1'}, {name:'DISK',value:'volume'});
    const snapshot = await readInstall(client,group);
    const schema = {
        identifie:'seller', isConsole:true, deployItems:[{deployItemId:'first',siteUrl:'https://shop.example.com'}],
        startParams:[
            {name:'EXTERNAL',module_name:'db',hidden:false,lock:true,values_text:'%HOST%'},
            {name:'DISK',type:'pvc',required:true,lock:true},
            {name:'INTERNAL',hidden:true}, {name:'DB_RELEASE_NAME',hidden:false},
            {name:'CHOICE',type:'select',options:['one','two'],allowClear:false,description:'选项'},
        ],
    };
    const items = matchInstallConfigs({...snapshot,modules:[schema]},group,apps);
    const {modules,installOptions} = bindInstalledModules(items);
    const [root, child] = modules;
    assert.match(child.error, /无法唯一匹配/);
    assert.equal(installOptions.length,1);
    assert.deepEqual(root.deployItems,schema.deployItems);
    assert.deepEqual(root.startParams.map(p=>p.name),['EXTERNAL','DISK','CHOICE','W7_RESOURCE_CPU']);
    assert.equal(root.startParams[0].module_name,'db');
    assert.equal(root.startParams[1].type,'pvc');
    assert.equal(root.startParams[2].allowClear,false);
    assert.deepEqual(root.startParams[2].options,['one','two']);
    assert.equal(installOptions[0].envKv[0].value,'127.0.0.1');
    assert.ok(!JSON.stringify(installOptions).includes('secret'));
    for (const invalid of [undefined, [], [schema,schema], [{identifie:'seller',startParams:'bad'}]]) {
        const unavailable = matchInstallConfigs({...snapshot,modules:invalid},group,apps);
        assert.deepEqual(bindInstalledModules(unavailable).installOptions,[]);
    }
});

test('editing one legacy mount uses preSubPath for every sibling and explicit mounts take precedence', async () => {
    const {group, apps, client, record, calls} = batchFixture();
    const [option] = record.spec.installOptions;
    option.pvcname = 'disk';
    option.preSubPath = {'/data':'active', '/logs':'old'};
    const volumesMounts = [{name:'data',mountPath:'/data',subPath:'default'}, {name:'logs',mountPath:'/logs'}];
    const modules = [{identifie:'seller',requirePvc:true,volumesMounts}];
    const items = matchInstallConfigs({...await readInstall(client,group),modules},group,apps);
    const binding = bindInstalledModules(items);
    const [captured] = structuredClone(binding.installOptions);
    captured.volumesMounts = structuredClone(binding.modules[0].volumesMounts);
    assert.deepEqual(captured.volumesMounts.map(m=>m.subPath),['active','old']);
    captured.volumesMounts[1].subPath = 'new';
    await saveInstallConfig(client,capturedConfigs(items,[captured]));
    assert.deepEqual(calls[1].body.slice(2),[{op:'add',path:'/spec/installOptions/0/volumesMounts',
        value:[{...volumesMounts[0],subPath:'active'},{...volumesMounts[1],subPath:'new'}]}]);
    assert.equal(volumesMounts[0].subPath,'default');
    option.volumesMounts = [{...volumesMounts[0],subPath:''}];
    const explicit = matchInstallConfigs({...await readInstall(client,group),modules},group,apps);
    assert.equal(bindInstalledModules(explicit).modules[0].volumesMounts[0].subPath,'');
});

test('multiple limits of the same kind count unchanged fields and subtract current usage only once', async () => {
    const {group, apps, client, record, calls} = batchFixture();
    const [root] = record.spec.installOptions;
    root.envkv = [{name:'APP_CPU',value:'1'},{name:'PROXY_CPU',value:'1'}];
    const modules = [{identifie:'seller',startParams:[
        {name:'APP_CPU',type:'resource-cpu',title:'主进程'},
        {name:'PROXY_CPU',type:'resource-cpu',title:'代理'},
    ]}];
    const items = matchInstallConfigs({...await readInstall(client,group),modules},group,apps);
    const {installOptions} = bindInstalledModules(items);
    const [app, proxy] = installOptions[0].envKv;
    assert.deepEqual([app.value,proxy.value],['0.5','0.5']);
    app.value = '0.75';
    const configs = () => capturedConfigs(items,installOptions);
    assert.deepEqual(installChanges(configs()).map(c=>c.error),['超额']);
    proxy.value = '0.4';
    assert.deepEqual(installChanges(configs()).map(c=>c.error),['超额','超额']);
    proxy.value = '0.25';
    await saveInstallConfig(client,configs());
    assert.deepEqual(calls[1].body.filter(p=>p.op==='add').map(p=>p.value),['1.5','0.5']);
});

test('document shows referenced storage and domain but never patches them or the source module', async () => {
    const {group, apps, client, record, calls} = batchFixture();
    const child = record.spec.installOptions[1];
    delete child.domainGroups;
    child.envkv = [
        {name:'persistence.storageClass',value:'disk-default'}, {name:'persistence.size',value:'2Gi'},
        {name:'domainURL',value:'shop.example.com'}, {name:'PORT',value:'8080'},
        {name:'W7_RESOURCE_CPU',value:'1'},
    ];
    child.helmValues = {'persistence.size':'4Gi'};
    const modules = [{identifie:'seller'}, {identifie:'seller-api',startParams:[
        {name:'persistence.storageClass',values_text:'%STORAGE_CLASS_NAME%',module_name:'seller',lock:true},
        {name:'persistence.size',values_text:'%STORAGE_SIZE%',module_name:'seller',lock:true},
        {name:'domainURL',values_text:'%DOMAIN_SSL_URL%',module_name:'seller'},
        {name:'PORT',lock:true}, {name:'W7_RESOURCE_CPU',type:'resource-cpu',module_name:'seller'},
        {name:'HIDDEN',hidden:true,module_name:'seller'}, {name:'APP_RELEASE_NAME',module_name:'seller'},
    ]}];
    const items = matchInstallConfigs({...await readInstall(client,group),modules},group,apps);
    const binding = bindInstalledModules(items);
    const [root, doc] = binding.installOptions;
    assert.deepEqual(doc.envKv.map(e=>e.name),['persistence.storageClass','persistence.size','domainURL','PORT','W7_RESOURCE_CPU']);
    assert.deepEqual(doc.envKv.slice(0,3).map(e=>e.value),['disk-default','4Gi','shop.example.com']);
    assert.equal(binding.modules[1].requireDomain,false);
    assert.equal(doc.domainGroups.length,0);
    for (const entry of doc.envKv) if (entry.name !== 'PORT') entry.value = '';
    const configs = () => capturedConfigs(items,[root,doc]);
    assert.deepEqual(installChanges(configs()),[]);
    doc.envKv[3].value = '9090';
    await saveInstallConfig(client,configs());
    assert.deepEqual(calls[1].body.slice(2),[
        {op:'test',path:'/spec/installOptions/1/envkv/3/name',value:'PORT'},
        {op:'add',path:'/spec/installOptions/1/envkv/3/value',value:'9090'},
    ]);
});

test('overview uses per-field addon fallbacks and only patches the instance title', async () => {
    const {ctx, group, patches} = await overviewFixture();
    group.spec.info = {name:' ', title:'  ', description:'local description', icon:''};
    group.spec.addon = {name:'demo', title:'Demo', description:'addon description', iconUrl:'demo.svg', repoUrl:'repo'};
    await ctx.load();
    assert.equal(ctx.appIcon, 'demo.svg');
    assert.deepEqual(ctx.info, {应用名称:'Demo',当前版本:'1.0',应用描述:'local description'});
    ctx.editable=true;
    ctx.openInfo();
    assert.deepEqual(ctx.editInfo,{title:'Demo'});
    ctx.editInfo.title='  ';
    assert.equal(await ctx.saveInfo(),false);
    ctx.editInfo.title='  My App  ';
    await ctx.saveInfo();
    assert.equal(patches.length,1);
    assert.deepEqual(patches[0].body.spec,{info:{title:'My App'}});
});

test('direct group changes can update coverage alone without deleting values or unknown fields', async () => {
    const {group} = fixture();
    const limits = group.spec.scheduling.resourceLimits;
    limits.coveredResources.push('nvidia.com/gpu','rootfs-disk-size','pods');
    Object.assign(limits.resources,{'nvidia.com/gpu':'2','rootfs-disk-size':'1024Mi',pods:'6'});
    const form = groupQuotaForm(group,'AppGroup');
    assert.deepEqual(quotaSummary(group).slice(-2).map(q => [q.name,formatResource(q.key,q.total)]),[['系统盘','1 GB'],['并发数','6 个']]);
    form.quotas.pods.checked=false;
    assert.deepEqual(groupQuotaChanges(form,'AppGroup'), {coveredResources:limits.coveredResources.filter(k=>k!=='pods')});
    assert.equal(limits.resources.pods,'6');
});

test('DaemonSet waiting for group admission is distinct from a stopped application', () => {
    const {row, app, group} = fixture('DaemonSet');
    const item = {name: 'api', namespace: 'team', kind: 'DaemonSet', isZeroReplicas: true};
    group.status = {
        runtime: {items: [item]},
        scheduling: {items: [{uid: 'id', name: 'api', kind: 'DaemonSet', phase: 'Queued', desiredReplicas: 2}]},
    };
    app.spec.template.spec.nodeSelector = {pool: 'worker'};
    app.status.desiredNumberScheduled = app.status.numberReady = 0;
    const required = {nodeSelectorTerms: [{}]};
    app.spec.template.spec.affinity = {nodeAffinity: {requiredDuringSchedulingIgnoredDuringExecution: required}};
    assert.equal(workloadRow(row, app, group).status, '已停用');
    app.metadata.annotations = {'w7panel.com/daemon-admission': '{}'};
    const waiting = workloadRow(row, app, group);
    assert.equal(waiting.status, '等待准入');
    assert.equal(waiting.stopped, false);
    assert.equal(waiting.targetReplicas, 2);
    app.metadata.annotations['addon.w7panel.com/resume'] = 'saved';
    assert.equal(workloadRow(row, app, group).status, '已停用');
    delete app.metadata.annotations['addon.w7panel.com/resume'];
    required.nodeSelectorTerms = [{matchFields: [{key: 'metadata.name', operator: 'In', values: ['node-a']}]}];
    item.isZeroReplicas = false;
    item.ready = true;
    assert.equal(workloadRow(row, app, group).status, '运行中');
});

test('a replaced workload cannot receive stale Pod edits even without limits', async () => {
    const {ctx, group, k8sproxy, patches, app, workloadPath} = await overviewFixture();
    group.spec.scheduling.resourceLimits = {};
    await ctx.load();
    ctx.editable = true;
    ctx.openPod(ctx.apps[0]);
    const form = resourceForm(undefined,app.spec.template.metadata.annotations);
    form.cpu = '2';
    const get = k8sproxy.get;
    const replacement = structuredClone(app);
    replacement.metadata.uid = 'replacement';
    k8sproxy.get = async path => path === workloadPath ? {data:replacement} : get(path);
    await assert.rejects(savePodResources(k8sproxy,group,app,form), /工作负载已变化/);
    assert.deepEqual(patches, []);
});

test('usage refresh runs only for a visible view and ignores late results after cancellation', async t => {
    const page = new EventTarget();
    global.document = page;
    const calls = [], results = [];
    const panel = { get(path, options) {
        return new Promise((resolve,reject) => calls.push({ path, ...options, resolve, reject }));
    }};
    const stop = observeGroupUsage(panel, 'team', 'team.app', data => results.push(data), true);
    t.after(() => { stop(); delete global.document; });
    assert.equal(calls[0].path, '/namespaces/team/appgroups/team.app/usage');
    page.hidden = true;
    page.dispatchEvent(new Event('visibilitychange'));
    assert.equal(calls[0].signal.aborted, true);
    assert.equal(calls.length, 1);
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    calls[1].resolve({ data: {cpu:'200m'} });
    calls[0].resolve({ data: {cpu:'1'} });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(results, [{cpu:'200m'}]);
    page.dispatchEvent(new Event('visibilitychange'));
    calls[2].reject(new Error('no metrics'));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(results, [{cpu:'200m'}, {}]);
    stop();
    page.dispatchEvent(new Event('visibilitychange'));
    assert.equal(calls.length, 3);
});

test('manual groups skip Helm, and the overview never reads parameter schemas or dependencies', async () => {
    const {ctx, group, panelApi, setConfig} = await overviewFixture();
    setConfig([{name:'HOSTNAME', module_name:'db'}]);
    const calls = [];
    const get = panelApi.get;
    panelApi.get = async (path, options) => { calls.push(path); return get(path, options); };
    await ctx.load();
    assert.equal(ctx.rowSelection, undefined);
    assert.equal(ctx.apps.length, 1);
    assert.deepEqual(calls, ['/helm/releases/store', '/namespaces/team/appgroups/team.store/services']);
    delete group.spec.install;
    calls.length = 0;
    await ctx.load();
    assert.equal(ctx.warning, '');
    assert.equal(ctx.apps[0].name, 'api');
    assert.deepEqual(calls, ['/namespaces/team/appgroups/team.store/services']);
});

async function selectionFixture(permissions, installed = false) {
    const state = await overviewFixture({permissions});
    const {group, app, k8sproxy, workloadPath, ctx} = state;
    group.status.runtime.items.push({kind:'Deployment',name:'api',namespace:'other'});
    const other = structuredClone(app);
    Object.assign(other.metadata, {uid:'other-id',namespace:'other'});
    const otherPath = workloadPath.replace('worker-space','other');
    const source = installFixture();
    if (installed) group.metadata.annotations = source.group.metadata.annotations;
    else {
        delete group.spec.install;
        legacyQuotaClient(k8sproxy);
    }
    const get = k8sproxy.get;
    k8sproxy.get = async path => {
        if (path === otherPath) return {data:other};
        if (installed && path.endsWith('/installs/store-config')) return {data:source.record};
        return get(path);
    };
    await ctx.load();
    return {...state, other, otherPath, record:source.record};
}

for (const installed of [false,true]) {
    test((installed ? 'installed' : 'manual') + ' groups require a current selection for all batch actions', async () => {
        const {ctx,patches} = await selectionFixture(['app/apps/add','app/apps/delete','app/apps/edit'],installed);
        for (const action of ['copy','delete','restart','stop','start']) {
            assert.equal(ctx.canBatch(action),false);
            ctx.confirmBatch(action);
            assert.equal(ctx.dialog,undefined);
        }
        for (const action of ['restart','stop']) {
            ctx.selectedKeys = [ctx.apps[1].id];
            assert.equal(ctx.canBatch(action),true);
            ctx.confirmBatch(action);
            ctx.selectedKeys = [];
            assert.equal(ctx.canBatch(action),false);
            await ctx.dialog.onOk();
            assert.deepEqual(patches,[]);
        }
    });
}

test('selecting all to stop an installed group only scales its workloads', async () => {
    const {ctx,patches,workloadPath,otherPath} = await selectionFixture(['app/apps/edit'],true);
    ctx.selectedKeys = ctx.apps.map(row => row.id);
    ctx.confirmBatch('stop');
    await ctx.dialog.onOk();
    clearTimeout(ctx.lifecycleTimer);
    assert.deepEqual(patches.map(patch => patch.path),[workloadPath,otherPath]);
    assert.ok(patches.every(patch => patch.body.spec.replicas === 0));
    assert.equal(ctx.canBatch('stop'),false);
});

test('starting an Install-suspended group requires every app, even after filtering or changing selection', async () => {
    const {ctx,app,other,record,k8sproxy,patches} = await selectionFixture(['app/apps/edit'],true);
    record.spec.enabled = false;
    for (const item of [app,other]) item.metadata.annotations['addon.w7panel.com/resume'] = '{"0":2}';
    await ctx.load();
    const ids = ctx.apps.map(row => row.id);
    assert.equal(ctx.showStart,true);
    assert.equal(ctx.canBatch('start'),false);
    assert.ok(ctx.filtered.every(row => row.suspended && !row.disabled));
    ctx.selectedKeys = ids.slice(0,1);
    ctx.confirmBatch('start');
    assert.equal(ctx.dialog,undefined);
    ctx.apps[1].name = 'worker';
    ctx.keyword = 'api';
    ctx.selectedKeys = ids;
    assert.equal(ctx.selectedApps.length,1);
    assert.equal(ctx.canBatch('start'),false);
    ctx.keyword = '';
    ctx.confirmBatch('start');
    assert.match(ctx.dialog.content,/整个应用组.*未显示的资源/);
    ctx.selectedKeys = ids.slice(1);
    await ctx.dialog.onOk();
    assert.deepEqual(patches,[]);
    k8sproxy.patch = async (path,body) => {
        patches.push({path,body});
        record.spec.enabled = true;
        return {data:record};
    };
    ctx.selectedKeys = ids;
    ctx.confirmBatch('start');
    await ctx.dialog.onOk();
    clearTimeout(ctx.lifecycleTimer);
    assert.equal(patches.length,1);
    assert.match(patches[0].path,/\/installs\/store-config$/);
    assert.deepEqual(patches[0].body.at(-1),{op:'add',path:'/spec/enabled',value:true});
    assert.deepEqual(ctx.selectedKeys,[]);
});

test('the detail resource editor checks siblings and targets only the matching namespace', async () => {
    const {group, other, k8sproxy, patches, otherPath} = await selectionFixture(['app/apps/edit']);
    const form = resourceForm(undefined, other.spec.template.metadata.annotations);
    form.cpu = '1.5';
    await assert.rejects(savePodResources(k8sproxy, group, other, form), /超出配额/);
    assert.deepEqual(patches, []);
    form.cpu = '0.5';
    await assert.rejects(savePodResources(k8sproxy, group, other, form), /CPU.*容器限制之和/);
    assert.deepEqual(patches, []);
    form.cpu = '1';
    assert.equal(await savePodResources(k8sproxy, group, other, form), true);
    assert.equal(patches[0].path, otherPath);
    assert.equal(patches[0].body.metadata.uid, 'other-id');
    group.status.runtime.items.pop();
    await assert.rejects(savePodResources(k8sproxy, group, other, form), /工作负载已变化/);
    assert.equal(patches.length, 1);
});

test('copy uses each selected namespace, regenerates identities, and leaves the original untouched', async () => {
    const {ctx, app, k8sproxy, other} = await selectionFixture(['app/apps/add']);
    const creates = [];
    k8sproxy.post = async (path, data) => {
        creates.push({path,data});
        return {data};
    };
    assert.equal(ctx.canBatch('copy'),false);
    ctx.selectedKeys = ctx.apps.map(row => row.id);
    assert.equal(ctx.canBatch('delete'),false);
    assert.equal(ctx.canBatch('stop'),false);
    ctx.confirmBatch('copy');
    assert.equal(creates.length,0);
    await ctx.dialog.onOk();
    clearTimeout(ctx.lifecycleTimer);
    assert.deepEqual(ctx.selectedKeys,[]);
    assert.equal(creates.length,2);
    for (const [index, original] of [app, other].entries()) {
        const {path, data} = creates[index];
        assert.equal(path, '/apis/apps/v1/namespaces/' + original.metadata.namespace + '/deployments');
        assert.equal(data.metadata.namespace, original.metadata.namespace);
        assert.match(data.metadata.name, /^api-[a-z]{4}$/);
        assert.equal(data.metadata.labels.parent, 'api');
        assert.equal(data.metadata.labels['w7panel.com/group-name'], 'team.store');
        assert.equal(data.spec.selector.matchLabels.app, data.metadata.name);
        assert.equal(data.spec.template.metadata.labels.app, data.metadata.name);
        assert.equal(data.metadata.uid, undefined);
        assert.equal(data.metadata.resourceVersion, undefined);
        assert.equal(data.status, undefined);
        assert.equal(original.metadata.name, 'api');
        assert.equal(original.spec.template.metadata.labels, undefined);
    }
});

test('manual delete skips the primary workload and protects against stale selection, replacement and denied resources', async () => {
    const {ctx, group, k8sproxy, otherPath} = await selectionFixture(['app/apps/delete']);
    const deletes = [];
    k8sproxy.delete = async (path, options) => {
        deletes.push([path, options.data]);
        group.status.runtime.items.pop();
        return {data:{}};
    };
    const ids = ctx.apps.map(row => row.id);
    ctx.selectedKeys = [ids[0]];
    assert.equal(ctx.canBatch('delete'),false);
    ctx.selectedKeys = ids;
    ctx.confirmBatch('delete');
    assert.match(ctx.dialog.content, /other\/api/);
    assert.doesNotMatch(ctx.dialog.content, /worker-space/);
    ctx.selectedKeys = [];
    await ctx.dialog.onOk();
    assert.equal(deletes.length,0);
    ctx.selectedKeys = ids;
    group.status.runtime.items[1].denyDelete = true;
    assert.equal(ctx.canBatch('delete'), false);
    group.status.runtime.items[1].denyDelete = false;
    group.metadata.labels['w7panel.com/deny-delete'] = 'true';
    assert.equal(ctx.canBatch('delete'), false);
    delete group.metadata.labels['w7panel.com/deny-delete'];
    ctx.confirmBatch('delete');
    await ctx.dialog.onOk();
    assert.deepEqual(deletes,[[otherPath,{apiVersion:'v1',kind:'DeleteOptions',preconditions:{uid:'other-id'}}]]);
    assert.equal(ctx.apps.length,1);
    assert.deepEqual(ctx.selectedKeys,[]);
});

test('explicit selections restart, stop and restore only the requested workloads without touching Install', async () => {
    const {ctx, group, other, patches, otherPath} = await selectionFixture(['app/apps/edit'], true);
    const ids = ctx.apps.map(row => row.id);
    ctx.keyword = 'api';
    assert.equal(ctx.canBatch('stop'),false);
    ctx.selectedKeys = ['stale-id'];
    assert.equal(ctx.canBatch('stop'),false);
    ctx.selectedKeys = [ids[1]];
    ctx.confirmBatch('restart');
    await ctx.dialog.onOk();
    assert.ok(patches[0].body.spec.template.metadata.annotations['kubectl.kubernetes.io/restartedAt']);
    ctx.selectedKeys = [ids[1]];
    ctx.confirmBatch('stop');
    assert.doesNotMatch(ctx.dialog.content, /Install|worker-space/);
    await ctx.dialog.onOk();
    assert.equal(patches[1].body.spec.replicas,0);
    assert.equal(patches[1].body.metadata.uid,'other-id');
    Object.assign(other.metadata.annotations,patches[1].body.metadata.annotations);
    other.spec.replicas = 0;
    group.status.runtime.items[1].isZeroReplicas = true;
    await ctx.load();
    ctx.selectedKeys = [ids[1]];
    ctx.confirmBatch('start');
    await ctx.dialog.onOk();
    clearTimeout(ctx.lifecycleTimer);
    assert.equal(patches[2].body.spec.replicas,2);
    assert.deepEqual(patches.map(patch => patch.path),[otherPath, otherPath, otherPath]);
});

test('suspended applications cannot be cloned or manually resumed, and an empty response is not a successful copy', async () => {
    const {ctx, app, k8sproxy} = await selectionFixture(['app/apps/edit','app/apps/add'], true);
    app.metadata.annotations['addon.w7panel.com/resume'] = 'saved';
    await ctx.load();
    ctx.selectedKeys = [ctx.apps[0].id];
    for (const action of ['copy','restart','stop','start']) assert.equal(ctx.canBatch(action),false);
    k8sproxy.post = async () => undefined;
    ctx.selectedKeys = ctx.apps.map(row => row.id);
    ctx.confirmBatch('copy');
    await ctx.dialog.onOk();
    assert.match(ctx.error, /复制失败.*other\/api/);
});

test('system disk reads only the rootfs annotation, independently of container temporary storage', () => {
    const { row: { app } } = installFixture();
    const template = app.spec.template;
    template.spec.containers[0].resources = {limits: {'ephemeral-storage': '4Gi'}};
    assert.equal(perPod(app, 'rootfs-disk-size'), 0);
    template.metadata.annotations = {'sysrunc.io/rootfs-disk-size':'2Gi'};
    assert.equal(perPod(app, 'rootfs-disk-size'), quantity('2Gi'));
    assert.equal(perPod(app, 'ephemeral-storage'), quantity('4Gi'));
});

test('system disk preflight charges the largest claim across replicas, starts and edits', async () => {
    const { resourceForm } = await import('../src/utils/workload-resources.mjs');
    const key = 'rootfs-disk-size';
    const { group } = fixture();
    group.spec.scheduling.resourceLimits = { coveredResources: [key], resources: { [key]: '16Gi' } };
    const workload = (size, volume, replicas = 2) => {
        const { row } = fixture('Deployment', replicas);
        Object.assign(row.app.spec.template.metadata.annotations, {
            'sysrunc.io/rootfs-disk-size': size, 'sysrunc.io/rootfs-disk-volume': volume,
        });
        return row;
    };
    const shared = workload('10Gi', 'pvc-a');
    const apps = [shared, { ...workload('8Gi', 'pvc-a'), name: 'worker' }, { ...workload('2Gi', ''), name: 'unshared' }];
    const quota = quotaRows(group, apps).find(q => q.key === key);
    assert.equal(quota.computed, quantity('14Gi'));
    assert.equal(quota.allocated, quantity('14Gi'));
    const targets = [workload('12Gi', 'pvc-a', 0), workload('11Gi', 'pvc-a', 0)];
    assert.equal(quotaAfterStart(quota, targets), quantity('16Gi'));
    assert.equal(quotaAfterStart(quota, [workload('3Gi', 'pvc-b', 0)]), quantity('17Gi'));
    const form = resourceForm(undefined, shared.app.spec.template.metadata.annotations);
    Object.assign(form, {disk:'12', diskDw:'Gi'});
    const context = await loadPodQuotaContext(null, group, shared.app, apps);
    assert.equal(context.remaining.disk, quantity('12Gi'));
    const forecast = previewPodResources(context, form, 8);
    assert.equal(forecast.fields.disk.total, quantity('12Gi'));
    assert.deepEqual(forecast.exceeded, []);
    assert.ok(podResourcePatch(shared, form, [quota]));
    form.disk = '13';
    assert.deepEqual(previewPodResources(context, form, 8).exceeded, ['系统盘']);
    assert.throws(() => podResourcePatch(shared, form, [quota]), /系统盘将超出配额/);
});
