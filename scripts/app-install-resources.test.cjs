const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync(require('node:path').join(__dirname, '../src/components/store-install.vue'), 'utf8');

test('installation and upgrade use ordinary startup fields without a resource switch', () => {
    assert.doesNotMatch(source, /resourceNoLimit|install-resource-|isResourceParam|resourceParamError|不限制资源/);
    assert.match(source, /envKv\.push\(\{ name: j\.name, value: j\.value/);
    assert.match(source, /required: field.required/);
});
