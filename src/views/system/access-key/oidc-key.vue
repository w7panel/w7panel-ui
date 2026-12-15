<template>
    <div class="df df-c padding-20" style="height:100%;">
        <route-breadcrumb />

        <div class="mb-20">
            <a-button type="primary" @click="openCreate()"><template #icon><icon-plus /></template>新增</a-button>
        </div>
        <div class="bg-white padding-20 fc">
            <a-alert type="info" show-icon title="提示" class="oidc-alert" :closable="false">
                <div class="oidc-item">面板内安装的应用推荐使用内网地址通信。</div>
                <div v-for="item in addresses" :key="item.label" class="oidc-item mt-6">
                    {{ item.label }}：<button type="button" class="cursor txt-line" title="点击复制" @click="copyAddress(item.url)">{{ item.url }}</button>
                </div>
            </a-alert>
            <a-table class="cptable mt-20" :data="list" :pagination="false" :bordered="false">
                <template #columns>
                    <a-table-column title="clientName">
                        <template #cell="{ record }">{{ record.clientName }}</template>
                    </a-table-column>
                    <a-table-column title="clientId">
                        <template #cell="{ record }">{{ record.clientId }}</template>
                    </a-table-column>
                    <a-table-column title="clientSecret" :width="360">
                        <template #cell="{ record }">
                            <span v-if="record._showSecret">{{ record.clientSecret }}</span>
                            <span v-else>{{ record.clientSecret ? '••••••••' : '-' }}</span>
                            <icon-eye v-if="record.clientSecret" class="ml-6 cursor c-99" @click="record._showSecret = !record._showSecret" />
                        </template>
                    </a-table-column>
                    <a-table-column title="回调地址">
                        <template #cell="{ record }">
                            <a-tag v-if="record.allowAnyRedirectUri" color="green">任意</a-tag>
                            <template v-else>
                                <div v-for="uri in (record.redirectUris || [])" :key="uri" class="mr-4">{{ uri }}</div>
                                <span v-if="!record.redirectUris?.length">-</span>
                            </template>
                        </template>
                    </a-table-column>
                    <a-table-column title="状态" :width="100">
                        <template #cell="{ record }">
                            <a-switch :model-value="record.enabled !== false" @change="(val) => toggleEnabled(record, val)" />
                        </template>
                    </a-table-column>
                    <a-table-column title="创建时间">
                        <template #cell="{ record }">{{ record.createTime }}</template>
                    </a-table-column>
                    <a-table-column title="操作">
                        <template #cell="{ record }">
                            <a-tooltip content="yaml">
                                <i class="opt-icon" @click="openYaml(record._name)"><icon-code /></i>
                            </a-tooltip>
                            <a-tooltip content="编辑">
                                <i class="opt-icon" @click="openEdit(record)"><icon-edit /></i>
                            </a-tooltip>
                            <a-popconfirm content="确定要删除吗？" @ok="handleDelete(record)" class="popconfirm-delete" type="warning" :ok-button-props="{ status: 'danger' }">
                                <a-tooltip content="删除">
                                    <i class="opt-icon"><icon-delete /></i>
                                </a-tooltip>
                            </a-popconfirm>
                        </template>
                    </a-table-column>
                </template>
            </a-table>
        </div>

        <a-drawer v-model:visible="form.visible" title="OIDC" :width="800" :footer="true" @ok="handleSubmit" @cancel="form.visible = false" :ok-loading="form.submitting" unmount-on-close>
            <a-form :model="form.data" ref="formRef" auto-label-width>
                <a-form-item label="clientName" field="clientName" :rules="[{ required: true, message: '请输入 clientName' }]">
                    <a-input v-model="form.data.clientName" placeholder="请输入 clientName" />
                </a-form-item>
                <a-form-item label="clientId" field="clientId" :rules="[{ required: true, message: '请输入 clientId' }]">
                    <a-input v-model="form.data.clientId" :disabled="form.isEdit" placeholder="请输入 clientId" />
                </a-form-item>
                <a-form-item label="clientSecret" field="clientSecret" :rules="[{ required: true, message: '请输入 clientSecret' }]">
                    <a-input v-model="form.data.clientSecret" readonly placeholder="请输入 clientSecret" style="flex:1;" />
                    <a-button type="primary" @click="form.data.clientSecret = generateSecret()">{{ form.isEdit ? '重新生成' : '生成' }}</a-button>
                </a-form-item>
                <a-form-item label="任意回调地址">
                    <a-switch v-model="form.data.allowAnyRedirectUri" />
                </a-form-item>
                <a-form-item v-if="!form.data.allowAnyRedirectUri" label="回调白名单">
                    <div class="df df-c" style="flex:1;">
                        <div v-for="(item, index) in form.data.redirectUris" :key="index" class="df ai-c" style="margin-bottom:10px;">
                            <a-input v-model="form.data.redirectUris[index]" placeholder="请输入回调地址" style="width:400px;" />
                            <div>
                                <span @click="form.data.redirectUris.length<=1?form.data.redirectUris=['']:form.data.redirectUris.splice(index,1)" class="ml-10 cursor c-blue">删除</span>
                                <span v-if="index+1==form.data.redirectUris.length" @click="form.data.redirectUris.push('')" class="ml-10 cursor c-blue">添加</span>
                            </div>
                        </div>
                    </div>
                </a-form-item>
                <a-form-item label="scopes">
                    <a-select v-model="form.data.scopes" multiple placeholder="请选择" allow-clear>
                        <a-option v-for="s in scopeOptions" :key="s" :value="s" :label="s" />
                    </a-select>
                </a-form-item>
            </a-form>
        </a-drawer>

        <yaml-drawer :show="yamlData.show" :title="yamlData.title" :data="yamlData.data" @submit="yamlData.submit" @cancel="yamlData.show=false"></yaml-drawer>
    </div>
</template>
<script>
import { k8sproxy } from '@/utils/api';
import { useNamespaceStore } from '@/store';
import { MICROAPP_OIDC_ISSUER, MICROAPP_OIDC_ENDPOINT } from '@/utils/wujie-system-props';
import dayjs from 'dayjs';
import yamlDrawer from '@/components/yaml-drawer.vue';

const GROUP = 'w7panel.com';
const VERSION = 'v1alpha1';
const RESOURCE = 'oidcclients';
const scopeOptions = ['openid', 'profile', 'offline_access'];

function randomId() {
    return Math.random().toString(36).substring(2, 10);
}

function randomSecret() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < 32; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
}

function buildSpec(data) {
    return {
        clientName: data.clientName,
        clientId: data.clientId,
        clientSecret: data.clientSecret,
        allowAnyRedirectUri: !!data.allowAnyRedirectUri,
        redirectUris: data.allowAnyRedirectUri ? [] : (data.redirectUris || []).filter(Boolean),
        scopes: data.scopes || [],
        tokenEndpointAuthMethod: 'client_secret_post',
    };
}

export default {
    components: { yamlDrawer },
    data() {
        return {
            namespaceActive: 'default',
            list: [],
            scopeOptions,
            yamlData: {
                show: false,
                data: {},
                title: '',
                submit: () => {},
            },
            form: {
                visible: false,
                isEdit: false,
                editName: '',
                submitting: false,
                data: this.getDefaultFormData(),
            },
            addresses: [
                { label: '当前入口发现端点', url: window.location.origin + '/panel-api/v1/oidc/.well-known/openid-configuration' },
                { label: '内网发现端点', url: MICROAPP_OIDC_ENDPOINT },
                { label: '内网 Issuer', url: MICROAPP_OIDC_ISSUER },
            ],
        };
    },
    created() {
        this.namespaceActive = useNamespaceStore().namespace;
        this.getList();
    },
    methods: {
        async copyAddress(url) {
            try {
                if (navigator.clipboard) {
                    await navigator.clipboard.writeText(url);
                } else {
                    // HTTP 面板无法使用 Clipboard API。
                    const input = document.createElement('textarea');
                    input.value = url;
                    input.style.cssText = 'position:fixed;opacity:0';
                    document.body.appendChild(input);
                    try {
                        input.select();
                        if (!document.execCommand('copy')) throw new Error('Copy failed');
                    } finally {
                        input.remove();
                    }
                }
                this.$message.success('复制成功');
            } catch {
                this.$message.error('复制失败，请手动复制地址');
            }
        },
        getList() {
            k8sproxy.get(`/apis/${GROUP}/${VERSION}/namespaces/${this.namespaceActive}/${RESOURCE}`).then(res => {
                let list = res.data?.items || [];
                this.list = list.map(i => ({
                    _name: i.metadata?.name,
                    _showSecret: false,
                    createTime: dayjs(i.metadata?.creationTimestamp).format('YYYY-MM-DD HH:mm:ss'),
                    ...i.spec,
                }));
            });
        },
        generateSecret() {
            return randomSecret();
        },
        getDefaultFormData() {
            return {
                clientName: '',
                clientId: randomId(),
                clientSecret: randomSecret(),
                allowAnyRedirectUri: false,
                redirectUris: [''],
                scopes: ['openid'],
            };
        },
        openCreate() {
            this.form.data = this.getDefaultFormData();
            this.form.isEdit = false;
            this.form.editName = '';
            this.form.visible = true;
        },
        openEdit(record) {
            this.form.data = {
                clientName: record.clientName || '',
                clientId: record.clientId || '',
                clientSecret: record.clientSecret || '',
                allowAnyRedirectUri: !!record.allowAnyRedirectUri,
                redirectUris: record.redirectUris?.length? [...record.redirectUris] : [''],
                scopes: [...(record.scopes || [])],
            };
            this.form.isEdit = true;
            this.form.editName = record._name;
            this.form.visible = true;
        },
        handleSubmit() {
            this.$refs.formRef?.validate?.().then(errors => {
                if (errors) return;
                this.form.submitting = true;
                const spec = buildSpec(this.form.data);
                const apiBase = `/apis/${GROUP}/${VERSION}/namespaces/${this.namespaceActive}/${RESOURCE}`;
                const request = this.form.isEdit
                    ? k8sproxy.get(`${apiBase}/${this.form.editName}`).then(res => {
                        const crd = res.data;
                        crd.spec = spec;
                        return k8sproxy.put(`${apiBase}/${this.form.editName}`, crd);
                    })
                    : k8sproxy.post(apiBase, {
                        apiVersion: `${GROUP}/${VERSION}`,
                        kind: 'OIDCClient',
                        metadata: {
                            name: this.form.data.clientId || randomId(),
                            namespace: this.namespaceActive,
                        },
                        spec,
                    });
                request
                    .then(() => {
                        this.$message.success(this.form.isEdit ? '编辑成功' : '创建成功');
                        this.form.visible = false;
                        this.getList();
                    })
                    .catch(() => {})
                    .finally(() => { this.form.submitting = false; });
            });
        },
        handleDelete(record) {
            k8sproxy
                .delete(`/apis/${GROUP}/${VERSION}/namespaces/${this.namespaceActive}/${RESOURCE}/${record._name}`)
                .then(() => {
                    this.$message.success('删除成功');
                    this.getList();
                })
                .catch(() => {});
        },
        toggleEnabled(record, val) {
            k8sproxy.patch(`/apis/${GROUP}/${VERSION}/namespaces/${this.namespaceActive}/${RESOURCE}/${record._name}`, {
                spec: { enabled: val },
            }, {
                headers: {'Content-Type': 'application/merge-patch+json'}
            }).then(() => {
                this.$message.success('操作成功');
                this.getList();
            }).catch(() => {});
        },
        openYaml(name) {
            k8sproxy.get(`/apis/${GROUP}/${VERSION}/namespaces/${this.namespaceActive}/${RESOURCE}/${name}`, { loading: true }).then(res => {
                if (!res?.data) return;
                this.yamlData = {
                    show: true,
                    data: res.data,
                    title: res.data?.metadata?.name || name,
                    submit: (data) => {
                        try{
                            data.metadata.resourceVersion = res.data.metadata.resourceVersion;
                        }catch{}
                        return k8sproxy.put(`/apis/${GROUP}/${VERSION}/namespaces/${this.namespaceActive}/${RESOURCE}/${data?.metadata?.name}`, data).then(() => {
                            this.yamlData = { ...this.yamlData, show: false };
                            this.$message.success('操作成功')
                            this.getList();
                        });
                    },
                };
            });
        },
    },
};
</script>
<style scoped>
.arco-alert.oidc-alert {
    background: #f2f7ff;
    padding: 20px 15px;
    border: 0;
    align-items: flex-start;
}
.oidc-alert :deep(.arco-alert-title) {
    color: var(--color-text-1);
    font-size: 16px;
    font-weight: 500;
    line-height: 24px;
}
.oidc-item {
    position: relative;
    padding-left: 14px;
    color: var(--color-text-1);
    font-size: 14px;
    line-height: 22px;
}
.oidc-item::before {
    position: absolute;
    top: 10px;
    left: 0;
    width: 4px;
    height: 4px;
    content: "";
    background: currentColor;
    border-radius: 50%;
}
.oidc-item button {
    padding: 0;
    border: 0;
    background: transparent;
    color: #165dff;
    font: inherit;
    text-align: left;
    overflow-wrap: anywhere;
    max-width: 100%;
    user-select: text;
}
</style>
