import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { applyPodSettings, podSettings } from '../src/utils/workload-form.mjs';
import { clusterGroupName, getSchedulingGroup, resolveManualReplicaPatch, manualReplicaPatch, GROUP_NAMESPACE_LABEL, logicalGroupName, getAppGroupApi, groupPath, getAppGroupTitle, filterAppGroupWorkloadItems, getAppGroupIdentifie, listAppGroupsByType, getAppGroupNetworkStatus, getAppGroupAnnotation, getAppGroupApplicationType, hasAppGroupAttribute } from '../src/utils/appgroup.ts';

test('AppGroup metadata reads only migrated keys', () => {
    const group = { metadata: { labels: {}, annotations: {
        'w7.cc/manifest-type': 'tradition',
        'w7.cc/deny-delete': 'true',
        'w7.cc/ingress-config': '["old"]',
    } } };
    assert.equal(getAppGroupApplicationType(group), '');
    assert.equal(hasAppGroupAttribute(group, 'deny-delete'), false);
    assert.equal(getAppGroupAnnotation(group, 'ingress-config'), undefined);
    group.metadata.annotations['w7.cc/identifie'] = 'old';
    assert.equal(getAppGroupIdentifie(group), '');
    group.metadata.labels['w7panel.com/identifie'] = 'current';
    assert.equal(getAppGroupIdentifie(group), 'current');
    assert.equal(getAppGroupIdentifie({spec:{identifie:'demo'}}), 'demo');
    group.metadata.labels['w7panel.com/manifest-type'] = 'docker';
    group.metadata.annotations['addon.w7panel.com/app-attribute'] = '["deny-delete"]';
    group.metadata.annotations['w7panel.com/ingress-config'] = '[]';
    assert.equal(getAppGroupApplicationType(group), '');
    assert.equal(hasAppGroupAttribute(group, 'deny-delete'), false);
    group.metadata.labels['addon.w7panel.com/official-app'] = 'true';
    assert.equal(hasAppGroupAttribute(group, 'deny-delete'), false);
    assert.equal(getAppGroupAnnotation(group, 'ingress-config'), '[]');
    group.metadata.labels['w7panel.com/addon-type'] = 'helm';
    group.metadata.labels['w7panel.com/core-app'] = 'true';
    assert.equal(hasAppGroupAttribute(group, 'core-app'), true);
    group.metadata.labels['w7panel.com/deny-delete'] = 'true';
    assert.equal(hasAppGroupAttribute(group, 'deny-delete'), true);
    delete group.metadata.labels['w7panel.com/deny-delete'];
    assert.equal(getAppGroupApplicationType(group), 'helm');
    assert.equal(getAppGroupApplicationType({ spec: { addon: { type: 'docker' } } }), '');
    group.metadata.annotations['addon.w7panel.com/app-attribute'] = 'invalid';
    assert.equal(hasAppGroupAttribute(group, 'deny-delete'), false);
});

test('node eviction reads legacy Pod protection only when the current key is missing', async () => {
    const source = readFileSync(new URL('../src/views/cluster/nodes/index.vue', import.meta.url), 'utf8');
    const methods = source.slice(source.indexOf('async delfuu(){'), source.indexOf('toDelete(item){'));
    const pod = (name, annotations, overrides = {}, nodeName = 'node-a') => ({
        spec: {nodeName},
        metadata: {namespace: 'tenant', name, uid: name + '-uid', resourceVersion: '42', annotations, ...overrides},
    });
    const legacy = 'w7.cc/deny-delete';
    const current = 'app.w7panel.com/deny-delete';
    const protectedPods = [
        pod('legacy', {[legacy]: 'true'}),
        pod('protected', {[current]: 'true', [legacy]: 'false'}),
        pod('panel', undefined, {labels: {app: 'w7panel'}}),
        pod('offline', undefined, {labels: {app: 'w7panel-offline'}}),
        pod('system', undefined, {namespace: 'kube-system'}),
        pod('gateway', undefined, {namespace: 'higress-system'}),
        pod('other', undefined, {}, 'node-b'),
    ];
    let items = [
        ...protectedPods,
        pod('plain'),
        pod('disabled', {[current]: 'false', [legacy]: 'true'}),
        pod('empty', {[current]: '', [legacy]: 'true'}),
    ];
    const deleted = [];
    const page = runInNewContext('({' + methods + '})', {
        k8sproxy: {
            get: async (url, options) => {
                assert.equal(url, '/api/v1/pods');
                assert.equal(options.params.fieldSelector, 'spec.nodeName=node-a');
                return { data: {items} };
            },
            delete: async (url, options) => deleted.push([url, options.data.preconditions]),
        },
    });
    page.fuu = { list: [], show: false, start: false };
    page.$message = { success() {}, info() {} };
    await page.openFuu({ name: 'node-a' });
    assert.equal(page.fuu.show, true);
    assert.equal(deleted.length, 0);
    await page.delfuu();
    assert.deepEqual(structuredClone(deleted), ['plain', 'disabled', 'empty'].map(name => [
        '/api/v1/namespaces/tenant/pods/' + name, { uid: name + '-uid', resourceVersion: '42' },
    ]));
    items = protectedPods;
    await page.openFuu({ name: 'node-a' });
    assert.equal(page.fuu.show, false);
    assert.equal(page.fuu.list.length, 0);
    assert.equal(deleted.length, 3);
});

test('one server-side selector per application list, without a fallback query', async () => {
    const key = 'w7panel.com/addon-type';
    const queries = [];
    const client = { get: async (url, { params }) => {
        assert.equal(url, '/apis/w7panel.com/v1alpha1/appgroups');
        queries.push(params.labelSelector);
        const items = params.labelSelector === 'w7panel.com/namespace=default,' + key + '=tradition'
            ? [{ metadata: { name: 'traditional', labels: { [key]: 'tradition' } } }]
            : [{ metadata: { name: 'plugin', labels: { [key]: 'app-plugin' } } },
               { metadata: { name: 'normal' } }];
        return { data: { items } };
    } };
    const names = async type => (await listAppGroupsByType(client, type)).map(i => i.metadata.name);
    assert.deepEqual(await names('tradition'), ['traditional']);
    assert.deepEqual(await names(''), ['normal']);
    assert.deepEqual(queries, ['w7panel.com/namespace=default,' + key + '=tradition', 'w7panel.com/namespace=default,' + key + ' notin (tradition,system-image,cloud-desktop)']);
});

test('application getList consumes the filtered group array and clears empty results', async () => {
    const source = readFileSync(new URL('../src/views/app/apps/index.vue', import.meta.url), 'utf8');
    const methods = source.slice(source.indexOf('refreshList(){'), source.indexOf('createName(length){'));
    let items = [
        { metadata: { name: 'normal', labels: {'w7panel.com/namespace':'default'}, annotations:{'w7panel.com/domains':'["http://old.test"]'} },
          status: { network: { domains: ['https://new.test','http://new.test','javascript:alert(1)'], defaultDomain: 'https://new.test' } }, spec: {info:{title:'My app',icon:'new.svg'},addon:{title:'Original'},install:{zpkUrl:'repo',isHelm:true}} },
        { metadata: { name: 'plugin', labels: { 'w7panel.com/addon-type': 'app-plugin' } } },
        { metadata: { name: 'job', labels: { 'w7panel.com/resource-type': 'batch' } } },
        { metadata: { name: 'deleting', deletionTimestamp: '2026-12-01T00:00:00Z' } },
    ];
    const requests = [];
    const page = runInNewContext('({' + methods + '})', {
        logicalGroupName, listAppGroupsByType, filterAppGroupWorkloadItems, getAppGroupTitle, getAppGroupNetworkStatus, hasAppGroupAttribute,
        k8sproxy: { get: async () => ({ data: { items } }) },
        panelApi: { get: async () => ({ data: {} }) },
        axios: { get: async url => { requests.push(url); return { data: { version: '2' } }; } },
        window: { formatDate: () => '' },
    });
    page.$route = { name: 'app-apps', query: {} };
    page.namespaceActive = 'default';
    page.appManifestType = '';
    await page.getList();
    assert.deepEqual(Array.from(page.data, row => row.groupName), ['normal']);
    assert.deepEqual(page.data[0].domain_apps, ['https://new.test']);
    assert.equal(page.data[0].defaultDomain, 'https://new.test');
    assert.deepEqual(getAppGroupNetworkStatus({metadata:items[0].metadata}), {domains:[], defaultDomain:''});
    assert.equal(page.data[0].title, 'My app');
    assert.equal(page.data[0].icon, 'new.svg');
    assert.equal(page.data[0].zpkurl, 'repo');
    assert.equal(page.data[0].isHelm, true);
    assert.equal(page.data[0].upgrade.version, '2');
    items = [];
    await page.getList();
    assert.equal(page.data.length, 0);
    assert.equal(requests.length, 1);
    assert.match(requests[0], /groupName=normal&/);
});

test('application names open the group overview independently of installation and workloads', () => {
    const source = readFileSync(new URL('../src/views/app/apps/index.vue', import.meta.url), 'utf8');
    const methods = source.slice(source.indexOf('toDetail(item){'), source.indexOf('async del(item){'));
    const page = runInNewContext('({' + methods + '})');
    const routes = [];
    page.$router = { push: route => routes.push(structuredClone(route)) };
    const app = {name:'web', kind:'deployments', namespace:'worker'};
    const manual = {groupName:'tenant.site.v2', childrenApp:[app]};
    for (const row of [manual, {...manual, isHelm:true}, {...manual, childrenApp:[]},
        {...manual, deployStatus:'deploying'}, {...manual, deployStatus:'failed'}]) {
        page.toDetail(row);
        assert.deepEqual(routes.pop(), {name:'group-helm-detail', params:{group:'tenant.site.v2'}});
    }
    page.toDetail({childrenApp:[app]});
    page.toDetail({...manual, deletionTimestamp:'2026-12-29T00:00:00Z'});
    assert.equal(routes.length, 0);
    page.toAppMenu(manual, 'app-detail-files');
    assert.deepEqual(routes.pop(), {name:'app-detail-files', params:{group:'tenant.site.v2', id:app.name, kind:app.kind},
        query:{resourceNamespace:'worker'}});
    const names = source.slice(source.indexOf('<a-table-column title="应用名称"'), source.indexOf('<a-table-column title="创建时间"'));
    assert.doesNotMatch(names, /completeName/);
    assert.match(source, /app-store-install.*completeName:record\.groupName.*部署详情/);
});

test('renaming a group adds the editable title without replacing the rest of info', async () => {
    const source = readFileSync(new URL('../src/views/app/apps/index.vue', import.meta.url), 'utf8');
    const method = source.slice(source.indexOf('        submitEditTitle(){'), source.indexOf('        getZpk(){'));
    let patch;
    const page = runInNewContext('({' + method + '})', {
        getAppGroupApi, k8sproxy: { patch: async (url, body) => { patch = {url, body}; } },
    });
    Object.assign(page, { namespaceActive: 'tenant', editTitle: {appgroup:'tenant.demo', title:'Mine'}, $message:{success(){}}, refreshList(){} });
    await page.submitEditTitle();
    assert.equal(patch.url, '/apis/w7panel.com/v1alpha1/appgroups/tenant.demo');
    assert.deepEqual(JSON.parse(JSON.stringify(patch.body)), [{op:'add', path:'/spec/info/title',value:'Mine'}]);
    assert.equal(getAppGroupTitle({metadata:{name:'demo'},spec:{addon:{title:'package'},info:{name:'Alias'}}}), 'Alias');
});

test('default preserves dotted names and other namespaces add one prefix', () => {
    for (const ns of ['default', 'k3k-admin']) {
        const name = ns + '.demo';
        const stored = ns === 'default' ? name : ns + '.' + name;
        assert.equal(groupPath(ns, name), '/apis/w7panel.com/v1alpha1/appgroups/' + stored);
        assert.equal(logicalGroupName({metadata:{name:stored, labels:{'w7panel.com/namespace':ns}}}), name);
    }
});

test('resource browser filters AppGroups by label while preserving cluster URLs', async () => {
    const source = readFileSync(new URL('../src/views/cluster/resource/index.vue', import.meta.url), 'utf8');
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1].split('export default')[1];
    const calls = [];
    const routes = [];
    const page = runInNewContext('(' + script + ')', {
        GROUP_NAMESPACE_LABEL, yamlDrawer: {}, k8syamlDrawer: {}, podLog: {}, webShell: {},
        window: { formatDate: () => '' },
        axios: { get: async (url, { params }) => {
            calls.push({ url, params });
            return { data: { items: [
                { metadata: { name: 'team.demo.v2', labels: { [GROUP_NAMESPACE_LABEL]: 'team' } } },
                { metadata: { name: 'other.item' } },
            ] } };
        } },
    });
    const vm = {
        ...page.data(), ...page.methods, $route: { query: {target:'appgroups'} },
        $router: { push: ({query}) => routes.push(query) },
        resourceItem: { name: 'w7panel.com', version: 'v1alpha1', label: 'appgroups', scope: 'Cluster' },
    };
    Object.defineProperty(vm, 'isAppGroup', { get: page.computed.isAppGroup });
    const change = ns => page.watch.activeNs.call(vm, vm.activeNs = ns);
    const url = '/k8s-proxy/apis/w7panel.com/v1alpha1/appgroups';
    await change('team');
    assert.equal(calls[0].url, url);
    assert.equal(calls[0].params.labelSelector, 'w7panel.com/namespace=team');
    assert.equal(routes[0].namespace, 'team');
    assert.equal(vm.list[0].namespace, 'team');
    assert.equal(vm.list[0].getdetail, url + '/team.demo.v2');
    await change('');
    assert.equal(calls[1].url, url);
    assert.equal(calls[1].params, undefined);
    assert.equal(vm.list[1].namespace, '-');
    vm.resourceItem = { name: 'another.io', version: 'v1', label: 'appgroups', scope: 'Cluster' };
    await change('default');
    assert.equal(calls.length, 2);
    vm.resourceItem = { name: 'apps', version: 'v1', label: 'deployments', scope: 'Namespaced' };
    await change('default');
    assert.equal(calls[2].url, '/k8s-proxy/apis/apps/v1/namespaces/default/deployments');
    assert.equal(calls[2].params, undefined);
});

test('manual scale explicitly cancels queued targets even when actual replicas are unchanged', () => {
    for (const replicas of [0, 2]) {
        const group = { 'w7panel.com/group-name': 'suite' };
        for (const topLevel of [true, false]) {
            const workload = {
                metadata: { uid: 'original', annotations: topLevel ? group : {} },
                spec: { replicas, template: { metadata: { annotations: topLevel ? {} : group } } },
            };
            assert.deepEqual(manualReplicaPatch(workload, replicas), {
                metadata: { uid: 'original', annotations: { 'w7panel.com/desired-replicas': String(replicas) } },
                spec: { replicas },
            });
        }
    }
    const ordinary = { metadata: { labels: { app: 'suite' } } };
    assert.deepEqual(manualReplicaPatch(ordinary, 2), { spec: { replicas: 2 } });
    const detail = readFileSync('src/views/app/pages/detail-content.vue', 'utf8');
    assert.match(detail, /resolveManualReplicaPatch\(k8sproxy, this.data, replicas\)/);
});


test('new application form writes the full group label only on the workload', () => {
    const source = readFileSync(new URL('../src/components/app-form.vue', import.meta.url), 'utf8');
    const method = source.match(/^        formTodata\(\)\{[\s\S]*?^        \},/m)[0];
    const page = runInNewContext('({' + method + '})', { clusterGroupName, applyPodSettings });
    const key = 'w7panel.com/group-name';
    for (const kind of ['deployments', 'statefulsets', 'daemonsets']) {
        const vm = {
            namespaceActive: 'team', form: {name: 'web-abcdefgh', kind},
            settings: podSettings(null, 'apps'),
            data: {metadata: {}, spec: {selector: {matchLabels: {}}, template: {metadata: {labels: {}}, spec: {}}}},
        };
        const app = page.formTodata.call(vm);
        assert.equal(app.metadata.labels[key], 'team.web-abcdefgh');
        assert.equal(app.spec.template.metadata.annotations?.[key], undefined);
        assert.equal(getSchedulingGroup(app, 'team'), 'team.web-abcdefgh');
        vm.groupname = 'team.parent';
        assert.equal(page.formTodata.call(vm).metadata.labels[key], 'team.parent');
    }
});

test('application labels bind manual scaling to the actual group, independently of Pod annotations', async () => {
    const key = 'w7panel.com/group-name';
    const workload = {
        kind: 'Deployment', metadata: { uid: 'web', namespace: 'team', labels: { [key]: 'team.q' } },
        spec: { replicas: 2, template: { metadata: { annotations: { [key]: 'team.old' } } } },
    };
    for (const kind of ['Deployment', 'StatefulSet', 'DaemonSet']) {
        assert.equal(getSchedulingGroup(workload, 'team', kind), 'team.q');
    }
    for (const kind of ['Pod', 'Job', 'CronJob', 'Service']) {
        assert.equal(getSchedulingGroup({ metadata: workload.metadata }, 'team', kind), '');
    }
    const client = {get: async path => {
        assert.equal(path, getAppGroupApi('team.q'));
        return {data: {metadata: {name: 'team.q', labels: {[GROUP_NAMESPACE_LABEL]: 'team'}}}};
    }};
    const patch = await resolveManualReplicaPatch(client, workload, 2);
    assert.equal(patch.metadata.annotations['w7panel.com/desired-replicas'], '2');
    client.get = async () => { throw {response: {status: 404}}; };
    assert.deepEqual(await resolveManualReplicaPatch(client, workload, 2), {spec: {replicas: 2}});
    workload.metadata.annotations = { [key]: 'team.explicit' };
    assert.equal(getSchedulingGroup(workload, 'team'), 'team.explicit');
    workload.metadata.annotations = { 'w7panel.com/skip-appgroup-scheduling': 'true' };
    assert.equal(getSchedulingGroup(workload, 'team'), '');
    workload.metadata.annotations = { 'meta.helm.sh/release-name': 'web', 'meta.helm.sh/release-namespace': 'other' };
    assert.equal(getSchedulingGroup(workload, 'team'), '');
});

test('existing Helm release can cancel queued expansion without writing targets to unrelated releases', async () => {
    const workload = {
        kind: 'Deployment', metadata: { uid: 'web', namespace: 'team', annotations: {
            'meta.helm.sh/release-name': 'q', 'meta.helm.sh/release-namespace': 'team',
        } }, spec: { replicas: 2 },
    };
    const client = { get: async path => {
        assert.equal(path, groupPath('team', 'q'));
        return {data: {metadata: {name:'team.q', labels: {[GROUP_NAMESPACE_LABEL]: 'team'}}}};
    }};
    const patch = await resolveManualReplicaPatch(client, workload, 2);
    assert.equal(patch.metadata.uid, 'web');
    assert.equal(patch.metadata.annotations['w7panel.com/desired-replicas'], '2');
    client.get = async () => {throw {response:{status:404}}};
    assert.deepEqual(await resolveManualReplicaPatch(client, workload, 2), {spec:{replicas:2}});
    workload.spec.template = {metadata:{annotations:{'w7panel.com/group-name':'q'}}};
    assert.deepEqual(await resolveManualReplicaPatch(client, workload, 2), {spec:{replicas:2}});
    assert.deepEqual(await resolveManualReplicaPatch(client, workload, 3), {spec:{replicas:3}});
    client.get = async () => ({data:{metadata:{labels:{[GROUP_NAMESPACE_LABEL]:'elsewhere'}}}});
    await assert.rejects(resolveManualReplicaPatch(client, workload, 2), /归属空间不匹配/);
    workload.metadata.annotations['meta.helm.sh/release-namespace'] = 'elsewhere';
    assert.deepEqual(manualReplicaPatch(workload, 2), {spec:{replicas:2}});
    workload.metadata.annotations['meta.helm.sh/release-namespace'] = 'team';
    workload.metadata.annotations['w7panel.com/skip-appgroup-scheduling'] = 'true';
    assert.deepEqual(manualReplicaPatch(workload, 2), {spec:{replicas:2}});
});

test('detail routes use cluster names and keep all unrelated legacy query and hash values', async () => {
    const {legacyAppGroupRedirect, appGroupIdentity, logicalGroupName} = await import('../src/utils/appgroup.ts');
    const {applicationRouteNamespace} = await import('../src/utils/app-instance.ts');
    const {createMemoryHistory, createRouter} = await import('vue-router');
    const router = createRouter({history:createMemoryHistory(), routes:[
        {path:'/app/appgroup/:group/:kind/:id/files', name:'app-detail-files', component:{}},
        {path:'/appgroup/:group/micro', name:'topapp-micro', component:{}},
    ]});
    router.beforeEach(to=>legacyAppGroupRedirect(to,applicationRouteNamespace(to)));
    for (const [input,namespace,name,releaseName] of [
        ['site','default','site','site'], ['tenant.site','default','tenant.site','tenant.site'],
        ['site','tenant','tenant.site','site'], ['tenant.site','tenant','tenant.tenant.site','tenant.site'],
        ['w7ns.tenant.site','tenant','tenant.site','site'],
    ]) {
        await router.push('/app/appgroup/'+input+'/deployments/site/files?namespace='+namespace+'&resourceNamespace=worker&microapp=site&do=files#path=%252Fwww');
        const route = router.currentRoute.value;
        assert.equal(route.params.group, name);
        assert.equal(route.fullPath, '/app/appgroup/'+name+'/deployments/site/files?resourceNamespace=worker&microapp=site&do=files#path=%252Fwww');
        assert.equal(applicationRouteNamespace(route), '');
        const group = {metadata:{name,labels:{[GROUP_NAMESPACE_LABEL]:namespace}}};
        assert.deepEqual(appGroupIdentity(group,name),{groupName:name,namespace});
        assert.equal(logicalGroupName(group),releaseName);
    }
    for (const metadata of [{name:'tenant.site'}, {name:'other.site',labels:{[GROUP_NAMESPACE_LABEL]:'other'}}]) {
        assert.throws(()=>appGroupIdentity({metadata},'tenant.site'), /归属空间/);
    }
    const group = {metadata:{name:'opaque-id',labels:{[GROUP_NAMESPACE_LABEL]:'team'},annotations:{'meta.helm.sh/release-name':'shop'}}};
    assert.deepEqual(appGroupIdentity(group,'opaque-id'),{groupName:'opaque-id',namespace:'team'});
    assert.equal(logicalGroupName(group),'opaque-id');
    group.metadata.annotations['meta.helm.sh/release-namespace']='other';
    assert.equal(logicalGroupName(group),'opaque-id');
    group.metadata.annotations['meta.helm.sh/release-namespace']='team';
    assert.equal(logicalGroupName(group),'shop');
    await router.push('/appgroup/site/micro?namespace=platform');
    assert.equal(router.currentRoute.value.fullPath, '/appgroup/site/micro?namespace=platform');
    assert.equal(applicationRouteNamespace(router.currentRoute.value),'platform');
});

test('only panel labels enable AppGroup flags', () => {
    const labels = { 'w7panel.com/deny-delete': 'true', 'addon.w7panel.com/deny-delete': 'false',
        'addon.w7panel.com/official-app': 'true', 'app.w7panel.com/core-app': 'true' };
    const group = { metadata: { labels, annotations: { 'addon.w7panel.com/app-attribute': '["custom"]',
        'addon.w7panel.com/ingress-config': 'forged', 'w7panel.com/ingress-config': '[]' } } };
    assert.equal(hasAppGroupAttribute(group, 'deny-delete'), true);
    assert.equal(hasAppGroupAttribute(group, 'core-app'), false);
    labels['addon.w7panel.com/deny-delete'] = 'true';
    for (const value of ['false', '']) {
        labels['w7panel.com/deny-delete'] = value;
        assert.equal(hasAppGroupAttribute(group, 'deny-delete'), false);
    }
    delete labels['w7panel.com/deny-delete'];
    assert.equal(hasAppGroupAttribute(group, 'deny-delete'), false);
    labels['addon.w7panel.com/core-app'] = 'true';
    assert.equal(hasAppGroupAttribute(group, 'core-app'), false);
    labels['w7panel.com/core-app'] = 'true';
    assert.equal(hasAppGroupAttribute(group, 'core-app'), true);
    assert.equal(getAppGroupAnnotation(group, 'app-attribute'), '["custom"]');
    assert.equal(getAppGroupAnnotation(group, 'ingress-config'), '[]');
});
