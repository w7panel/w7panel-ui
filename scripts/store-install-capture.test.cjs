const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync('src/components/store-install.vue', 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
function createEditor(modules, installOptions, k8sproxy) {
    const exported = {};
    const requests = [];
    const panelApi = {
        async get(path, { params }) {
            requests.push({path, ...params});
            return { data: modules };
        },
        post: () => assert.fail('batch capture must not issue a POST'),
    };
    vm.runInNewContext(code, {
        exports: exported,
        window: { location: { origin: 'https://example.test' } },
        require: name => name === '@/utils/api' ? { panelApi, k8sproxy }
            : name === '@/utils/domain-white-list' ? { async loadDomainWhiteList() { throw new Error('forbidden'); } }
            : name === '@/utils/app-install-params' ? require('../src/utils/app-install-params.ts')
            : name === '@/utils/app-install-resources' ? require('../src/utils/app-install-resources.ts')
            : name === '@/utils/app-install-domain-group-values' ? require('../src/utils/app-install-domain-group-values.js')
            : { default: {}, getK8sinfo: () => ({}), getAppGroupApplicationType: () => '' },
        setTimeout: () => assert.fail('capture must not schedule a CRD preview'),
        clearTimeout: () => {},
    });
    const component = exported.default;
    const events = [];
    const params = {
        mode: 'capture', namespace: 'team', releaseName: 'store',
        bindInstall: data => ({ modules: data, installOptions }),
    };
    const editor = {
        ...component.data(), ...component.methods, is_component: true, install_params: params,
        path_identifie: 'https://shop.test?configuration_only=true', namespaceActive: 'team', $route: {query:{}},
        $emit: (name, payload) => events.push({name, payload}),
    };
    for (const [key, getter] of Object.entries(component.computed)) {
        Object.defineProperty(editor, key, { get: getter.bind(editor) });
    }
    return { editor, component, params, requests, events };
}

test('batch capture reuses installer controls without running install, upgrade or CRD checks', async () => {
    const modules = [{ identifie: 'api', requireInstall: true, isRoot: true, deployName: 'old', startParams: [
        { name: 'PORT', type: 'text', lock: true },
        { name: 'CPU', type: 'resource-cpu', lock: true },
    ] }];
    const installOptions = [{ identifie: 'api', replicas: 3, envKv: [{name:'PORT',value:'8080'}, {name:'CPU',value:'1'}] }];
    const { editor, component, params, requests, events } = createEditor(modules, installOptions);
    assert.ok(editor.createModuleForms(modules)[0].startParams.every(field => field.lock));
    params.unlockVisibleParams = true;
    const [document] = editor.createModuleForms([{identifie:'document', startParams:[
        {name:'persistence.storageClass', values_text:'%STORAGE_CLASS_NAME%', module_name:'root', lock:true},
        {name:'persistence.size', values_text:'%STORAGE_SIZE%', module_name:'root'},
        {name:'persistence.mode', values_text:'%STORAGE_RW_MODE%', lock:true},
        {name:'DOMAIN', values_text:'%DOMAIN_SSL_URL%', module_name:'root'},
        {name:'LIMIT', type:'resource-cpu', module_name:'root', hidden:false},
    ]}]);
    const [storage, domain, limit] = document.startParams;
    assert.equal(storage.form.storageClassName.lock, true);
    assert.equal(storage.form.storageSize.lock, true);
    assert.equal(storage.form.storageRwMode.lock, false);
    assert.equal(domain.lock, true);
    assert.equal(limit.lock, true);
    assert.deepEqual(Object.keys(editor.paramValidation(domain, document)), []);
    await editor.init();
    assert.equal(editor.captureError, '');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].path, '/zpk/config');
    assert.equal(requests[0].repoUrl, editor.path_identifie);
    assert.equal(requests[0].namespace, 'team');
    assert.equal(requests[0].groupName, '');
    assert.equal(requests[0].releaseName, '');
    assert.equal(editor.step, 2);
    assert.equal(editor.form.activeIdentifie, 'api');
    const [form] = editor.form.forms;
    assert.ok(form.startParams.every(field => !field.lock));
    assert.equal(form.startParams[0].value, '8080');
    assert.equal(form.resourceNoLimit, false);
    form.resourceNoLimit = true;
    assert.equal(editor.buildConfigDraft().installOptions[0].envKv[1].value, '');
    form.resourceNoLimit = false;
    assert.equal(editor.buildConfigDraft().installOptions[0].envKv[1].value, '1');
    form.startParams[0].value = '9000';
    form.domainGroups = [{param:'default',host:'shop.example.test',autoResolve:true}];
    editor.form.ingressSeletorName = 'public';
    const draftEditor = Object.assign(Object.create(editor), {
        buildInstallParams: () => assert.fail('editing a draft must not build installation parameters'),
        collectDependencyBindings: () => assert.fail('a draft does not need installation dependencies'),
    });
    component.watch.form.handler.call(draftEditor);
    const change = events.shift();
    assert.equal(change.name, 'capture-change');
    assert.deepEqual(Object.keys(change.payload).sort(), ['autoResolve', 'ingressSeletorName', 'installOptions']);
    assert.equal(change.payload.installOptions[0].envKv[0].value, '9000');
    assert.equal(change.payload.installOptions[0].registry, undefined);
    assert.equal(change.payload.autoResolve, true);
    assert.equal(change.payload.ingressSeletorName, 'public');
    editor.$refs = { 'form-api': [{validate: async () => ({pvcname:'请选择存储'})}] };
    await editor.submitCapture();
    assert.equal(events.length, 0);
    editor.$refs['form-api'][0].validate = async () => undefined;
    await editor.submitCapture();
    assert.equal(events.length, 1);
    assert.equal(events[0].name, 'configured');
    const [captured] = events[0].payload.spec.installOptions;
    assert.equal(captured.envKv[0].value, '9000');
    assert.equal(captured.registry, undefined);
    const { spec } = events[0].payload;
    assert.equal(spec.ingressHost, 'shop.example.test');
    assert.deepEqual(spec.installOptions, change.payload.installOptions);
    assert.equal(spec.autoResolve, change.payload.autoResolve);
    assert.equal(spec.ingressSeletorName, change.payload.ingressSeletorName);
    assert.equal(installOptions[0].envKv[0].value, '8080');
});

test('a failed domain allowlist reports once and blocks only domain changes', async () => {
    const modules = [{ identifie:'api', requireInstall:true, isRoot:true, requireDomain:true,
        startParams:[{ name:'PORT', type:'text' }] }];
    const options = [{ identifie:'api', domainGroups:[{ param:'default', host:'shop.example.test' }] }];
    const { editor, events } = createEditor(modules, options);
    const errors = [];
    editor.$message = { error: text => errors.push(text) };
    await editor.init();
    assert.equal(editor.domainReadOnly, true);
    assert.equal(editor.formReadOnly, false);
    const [form] = editor.form.forms;
    form.domainGroups[0].host = 'other.example.test';
    await editor.install();
    assert.equal(events.length, 0);
    form.domainGroups[0].host = 'shop.example.test';
    form.startParams[0].value = '8090';
    await editor.install();
    assert.equal(events[0].name, 'configured');
    assert.deepEqual(errors, ['域名白名单加载失败']);
    editor.whiteList = [];
    assert.equal(editor.domainReadOnly, false);
});

test('storage lookup failures stay silent and preserve the installed PVC and storage class', async () => {
    const modules = [{ identifie: 'api', requireInstall: true, isRoot: true, requirePvc: true,
        startParams: [{ name:'CLASS', values_text:'%STORAGE_CLASS_NAME%' }] }];
    const options = [{ identifie:'api', pvcname:'disk1', envKv:[{name:'CLASS', value:'fast'}] }];
    for (const failConfig of [true, false]) {
        const calls = [], warnings = [];
        const { editor } = createEditor(modules, options, {
            async get(path, config) {
                calls.push({ path, config });
                if (!failConfig && path.endsWith('/longhorn-volumes-config')) return { data: { data: { customs:'disk1' } } };
                throw new Error('forbidden');
            },
        });
        editor.$message = { warning: text => warnings.push(text) };
        await editor.init();
        assert.equal(editor.captureError, '');
        assert.deepEqual(warnings, []);
        assert.equal(calls.length, failConfig ? 2 : 3);
        assert.ok(calls.every(call => call.config.noAlert === true));
        const [draft] = editor.buildConfigDraft().installOptions;
        assert.equal(draft.pvcname, 'disk1');
        assert.equal(draft.envKv[0].value, 'fast');
    }
});

test('read-only storage references do not request selectable storage lists', async () => {
    const modules = [{ identifie:'api', requireInstall:true, isRoot:true, startParams:[
        { name:'CLASS', values_text:'%STORAGE_CLASS_NAME%', module_name:'root' },
        { name:'CLAIM', values_text:'%PVC_NAME%', module_name:'root' },
    ] }];
    const calls = [];
    const { editor, params } = createEditor(modules, [{ identifie:'api' }], { async get(path) { calls.push(path); } });
    params.unlockVisibleParams = true;
    await editor.init();
    assert.equal(editor.captureError, '');
    assert.deepEqual(calls, []);
    assert.ok(editor.form.forms[0].startParams.every(field => field.lock));
});

test('ordinary installation keeps its original storage request and error handling', async () => {
    const calls = [];
    const { editor, params } = createEditor([], [], {
        async get(path, config) {
            calls.push(config);
            if (path.endsWith('/longhorn-volumes-config')) return { data: {} };
            throw new Error('forbidden');
        },
    });
    delete params.bindInstall;
    delete params.mode;
    await assert.rejects(editor.getStorage(), /forbidden/);
    await editor.getStorageClasses();
    assert.deepEqual(calls, [undefined, undefined, undefined]);
});
