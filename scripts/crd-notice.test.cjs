const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync('src/components/store-install.vue', 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const exported = {};
let response = { data: { names: ['widgets.example.com'] } };
const paths = [];
let runPreview;
vm.runInNewContext(code, {
    exports: exported,
    require: name => name === '@/utils/api'
        ? { panelApi: { post: async path => { paths.push(path); return response; } } }
        : { default: {}, getK8sinfo: () => ({}) },
    setTimeout: callback => { runPreview = callback; return 1; },
    clearTimeout: () => {},
});

const component = exported.default;
const context = {
    step: 2,
    isCaptureMode: false,
    form: { forms: [{ isUpgrade: false }] },
    crdNotice: { names: [], error: '' },
    crdPreviewRequest: 0,
    buildInstallParams: () => ({ releaseName: 'demo' }),
};

(async () => {
    component.methods.scheduleCRDPreview.call(context);
    await runPreview();
    assert.equal(paths[0], '/zpk/crds/install-check');
    assert.deepEqual(Array.from(context.crdNotice.names), ['widgets.example.com']);

    context.form.forms[0].isUpgrade = true;
    response = { data: { names: ['updated.example.com'], digest: 'checked' } };
    component.methods.scheduleCRDPreview.call(context);
    await runPreview();
    assert.equal(paths[1], '/zpk/crds/upgrade-check');
    assert.deepEqual(Array.from(context.crdNotice.names), ['updated.example.com']);

    context.step = 3;
    component.methods.scheduleCRDPreview.call(context);
    assert.equal(context.crdPreviewRequest, 3);
    assert.equal(paths.length, 2);
})().catch(error => { console.error(error); process.exitCode = 1; });
