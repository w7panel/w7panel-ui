<template>
    <div class="padding-20">
        <route-breadcrumb />
        <div v-if="permission.includes('gateway/rvproxy/add')" class="mb-20">
            <a-button type="primary" @click="openForm()"><template #icon><icon-plus /></template>新增</a-button>
        </div>
        <div class="bg-white padding-20">
            <table class="com-table"><tbody>
                <tr>
                    <td>域名</td>
                    <td>转发目标地址</td>
                    <td style="width:300px;">操作</td>
                </tr>
                <tr v-for="(item,index) in list" :key="index">
                    <td>
                        <span class="df df-c ai-s">
                            <!-- <span>{{item.label}}</span> -->
                            <a v-if="item.md && item.md.length==1" class="cursor c-blue" target="_blank" :href="item.md[0]">{{item.md[0]}}</a>
                            <a-popover v-if="item.md && item.md.length>1">
                                <div class="df df-c lh-1 cursor">
                                    <a class="cursor c-blue" target="_blank" :href="item.md[0]">{{item.md[0]}}</a>
                                    <span class="c-blue fs-12 mt-2">等{{item.md.length}}个域名</span>
                                </div>
                                <template #content>
                                    <div class="df df-c">
                                        <a v-for="domain in item.md" :key="domain" :href="domain" class="cursor c-blue lh-1" style="margin-bottom:10px;white-space:nowrap;" target="_blank">{{ domain }}</a>
                                    </div>
                                </template>
                            </a-popover>
                            <span v-if="!item.md || item.md.length==0">-</span>
                        </span>
                    </td>
                    <td>
                        <span class="df df-c">
                            <span v-for="item in item.host" class="c-33" :key="item.host">{{item}}</span>
                        </span>
                    </td>
                    <td>
                        <!-- <a-tooltip content="yaml">
                            <span class="opt-icon" @click="openYaml(item.name)">
                                <icon-code />
                            </span>
                        </a-tooltip>
                        <a-tooltip content="域名管理">
                            <i class="opt-icon" @click="toDomain(item)"><icon-link /></i>
                        </a-tooltip>
                        <a-tooltip content="编辑">
                            <i class="opt-icon" @click="openForm(item)"><icon-edit /></i>
                        </a-tooltip>
                        <a-popconfirm :content="'确认要删除吗'" @ok="toDelete(item)" position="lt" class="popconfirm-delete" type="warning" :ok-button-props="{status:'danger'}">
                            <a-tooltip content="删除">
                                <i class="opt-icon"><icon-delete /></i>
                            </a-tooltip>
                        </a-popconfirm> -->
                        
                        <span class="cursor c-blue" @click="openYaml(item.name)">YAML</span>
                        <span class="ml-16 cursor c-blue" @click="toDomain(item)">域名管理</span>
                        <span v-if="permission.includes('gateway/rvproxy/edit')" class="ml-16 cursor c-blue" @click="openForm(item)">编辑</span>
                        <a-popconfirm v-if="permission.includes('gateway/rvproxy/delete')" :content="'确认要删除吗'" @ok="toDelete(item)" position="lt" class="popconfirm-delete" type="warning" :ok-button-props="{status:'danger'}">
                            <span :id="'rvproxy-'+item.name" class="ml-16 cursor c-blue">删除</span>
                        </a-popconfirm>
                    </td>
                </tr>
                <tr v-if="!list || !list.length">
                    <td colspan="3"><a-empty /></td>
                </tr>
            </tbody></table>
        </div>
        <a-drawer :width="1000" :visible="form.show" @ok="validate" @cancel="form.show=false;" :popup-container="$popupContainer">
            <template #title>反向代理</template>
            <a-tabs type="card-gutter" v-model:active-key="form.edit_index" :editable="true" @add="formAddItem" @delete="toDeleteItem" show-add-button auto-switch>
                <a-tab-pane v-for="(item, index) of form.form" :key="index" :title="item.beforename+item.aftername" :closable="index!==0">
                    <a-form :ref="'form'+index" :model="item" label-width="80px" auto-label-width class="padding-20" :rules="rules">
                        <a-form-item v-if="form.is_create" label="访问域名">
                            <div class="df ai-c" style="flex:1;">
                                <a-input type="text" v-model="item.crtDomain" placeholder="请输入域名">
                                    <template #prepend>{{item.crtSsl?'https://':'http://'}}</template>
                                    <template v-if="whiteList.length" #append>
                                        <a-select v-model="item.whiteDomain">
                                            <a-option v-for="(wd,wdid) in whiteList" :key="wdid" :label="'.'+wd.domain" :value="wdid"></a-option>
                                        </a-select>
                                    </template>
                                </a-input>
                                <wildcard-auto-ssl v-model="item.crtSsl" v-model:profile-id="item.dnsProfileId" v-model:auto-resolve="item.autoResolve" :host="formFullDomain(item)" :namespace="namespaceActive" class="ml-16 df-s0" />
                            </div>
                        </a-form-item>
                        
                        <!-- <a-form-item label="标题" field="title">
                            <a-input type="text" v-model="item.title" size="large" placeholder="请输入标题" />
                        </a-form-item> -->
                        <a-form-item label="标识" field="beforename">
                            <a-input type="text" v-model="item.beforename" size="large" placeholder="请输入标识">
                                <template #append>{{item.aftername}}</template>
                            </a-input>
                        </a-form-item>
                        <a-form-item label="类型">
                            <a-select v-model="item.type" size="large" placeholder="请选择">
                                <a-option v-for="(value,key) in formtypes" :key="key" :label="value" :value="key"></a-option>
                            </a-select>
                        </a-form-item>
                        <a-form-item v-if="item.type=='dns'" label="端口" field="port">
                            <a-input type="number" v-model="item.port" size="large" />
                        </a-form-item>
                        <a-form-item v-if="item.type=='dns'" label="协议">
                            <a-select v-model="item.protocol">
                                <a-option label="HTTP" value="HTTP"></a-option>
                                <a-option label="HTTPS" value="HTTPS"></a-option>
                            </a-select>
                        </a-form-item>
                        <a-form-item v-if="item.type === 'dns' && item.protocol === 'HTTPS'" label="SNI">
                            <a-input v-model="item.sni" placeholder="默认使用目标域名；上游要求其他 TLS 主机名时填写" />
                        </a-form-item>
                        <a-form-item :label="formtypes[item.type]" field="domains">
                            <div class="df df-c" style="flex:1;">
                                <div v-for="(dm,index) in item.domains" :key="index" class="df ai-c" style="margin-bottom:10px;">
                                    <a-input v-model="dm.value" type="text" size="large" style="width:700px;" :placeholder="typePh[item.type]" />
                                    <div>
                                        <span @click="item.domains.length<=1?item.domains=[{value:''}]:item.domains.splice(index,1)" class="ml-10 cursor c-blue">删除</span>
                                        <span v-if="index+1==item.domains.length" @click="item.domains.push({value:''})" class="ml-10 cursor c-blue">添加</span>
                                    </div>
                                </div>
                                <div class="c-99">填写多个地址后，每次请求将按负载均衡策略转发到某个地址上</div>
                            </div>
                        </a-form-item>
                    </a-form>
                </a-tab-pane>
            </a-tabs>
        </a-drawer>
        <!-- yaml -->
        <yaml-drawer v-if="debug" :show="yamlData.show" :title="yamlData.title" :data="yamlData.data" @submit="yamlData.submit" @cancel="yamlData.show=false;"></yaml-drawer>

    </div>
</template>

<script>
import { k8sproxy } from '@/utils/api';
import { listRvProxyIngresses, matchesRvProxyRegistry, rvProxyPath } from '@/api/rvproxy';
import wildcardAutoSsl from '@/components/wildcard-auto-ssl.vue';
import { applyWildcardSsl, ensureWildcardResolution, isAutoSslIssuer } from '@/utils/wildcard-ssl';
import yamlDrawer from '@/components/yaml-drawer.vue';
import { useNamespaceStore,useLoadingStore } from '@/store';
import { getPermission } from '@/utils/auth';
import { getUserInfo } from '@/utils/auth';
import { loadDomainWhiteList } from '@/utils/domain-white-list';

let dataTemplate = {
    apiVersion: 'w7panel.com/v1alpha1',
    kind: 'RvProxy',
    metadata: {},
    spec: {},
}

export default {
    data(){
        return {
            namespaceActive: '',
            list: [],
            data: [],
            formtypes: {
                dns: '目标域名',
                static: '目标IP',
            },
            form: {
                show: false,
                name: '',
                edit_index: 0,
                form: [],
            },
            rules: {
                // title: [{required:true, message:'标题不能为空'}],
                beforename: [{required:true, message:'标识不能为空'}],
                port: [{required:true, message:'请输入端口'}],
                domains:[{required:true, validator: (value, cb) => {
                    if(value.filter(i=>i.value).length==0){cb('目标地址不能为空'); return}
                    cb();
                }}]
            },
            typePh: {
                // static: 'ip:port (多个地址请以换行分割)',
                // dns: '服务域名 (多个域名请以换行分割)',
                static: '请输入目标IP（ip:port）',
                dns: '请输入目标域名',
            },
            domains: [],
            yamlData: {
                show: false,
            },
            permission: [],
            debug: false,

            whiteList: [],
        }
    },
    created(){
        this.debug = getUserInfo()?.['w7.cc/debug']=='true';
        this.permission = getPermission() || [];
        this.namespaceActive = useNamespaceStore().namespace;
        this.getData();
    },
    components: {yamlDrawer, wildcardAutoSsl},
    methods: {
        formFullDomain(item){
            const domain = String(item.crtDomain || '').replace(/\.$/, '');
            const suffix = this.whiteList?.length && item.whiteDomain !== -1 ? this.whiteList[item.whiteDomain]?.domain : '';
            return suffix ? `${domain}.${suffix}` : domain;
        },
        async getWhiteList(){
            this.whiteList = await loadDomainWhiteList();
        },
        
        matchWhiteDomain(domain){
            if(domain && this.whiteList.length){
                // -1代表域名与白名单不匹配，不能修改 / 修改必须匹配白名单
                let whiteDomain = -1;
                let whitelist = this.whiteList.map(i=>i.domain);
                const parts = domain.split('.').reverse();
                const n = parts.length;
                let dm = domain;
                for (let i = 0; i < n; i++) {
                    const suffix = parts.slice(0, i + 1).reverse().join('.');
                    const index = whitelist.indexOf(suffix);
                    if (index !== -1) {
                        whiteDomain = index;
                        dm = domain.replace(new RegExp(whitelist[index]+'$'),'');
                        dm = dm.replace(/\.$/,'');
                    }
                }
                domain = dm;
                return {
                    domain: domain,
                    whiteDomain: whiteDomain,
                }
            }else{
                return {
                    domain: domain,
                    whiteDomain: -1,
                }
            }
        },
        openYaml(name){
            k8sproxy.get(rvProxyPath(this.namespaceActive, name)).then(res=>{
                if(!res?.data){return}
                this.yamlData = {
                    show: true,
                    data: res?.data,
                    title: res?.data?.metadata?.name,
                    submit: (data)=>{
                        return k8sproxy.put(rvProxyPath(this.namespaceActive, name), data).then(res=>{
                            this.$message.success("修改成功");
                            this.yamlData = {...this.yamlData, show:false,};
                        })
                    }
                }
            })
        },
        formAddItem(){
            let symbol = this.form.name?.match(/-[^-]+$/)?.[0] || ('-' + this.form.name);
            this.form.form.push({
                crtDomain: '',
                whiteDomain: this.whiteList?.length? 0 : -1,
                crtSsl: false,
                dnsProfileId: '',
                autoResolve: false,
                type: 'dns',
                domains: [{value:''}],
                protocol: 'HTTP',
                port: 80,
                beforename: this.createName(6),
                aftername: symbol,
            });
            this.form.edit_index = this.form.form.length - 1;
        },
        toDomain(row){
            this.$router.push('/gateway/rvproxy-domain?name='+row.name)
        },
        async getData(){
            const [res, domains] = await Promise.all([
                k8sproxy.get(rvProxyPath(this.namespaceActive), {loading:true}),
                listRvProxyIngresses(this.namespaceActive),
            ]);
            this.data = res?.data?.items || [];
            this.list = this.data.map(item => {
                const sr = item.spec?.registries || [];
                const host = sr.flatMap(registry => (registry.domain || '').split(',').map(value => value.trim()).filter(Boolean));
                const md = domains.filter(domain => sr.some(registry => matchesRvProxyRegistry(domain, registry))).map(domain => {
                    const rule = domain.spec?.rules?.[0];
                    const path = rule?.http?.paths?.[0]?.path || '/';
                    const ssl = isAutoSslIssuer(domain.metadata?.annotations?.['cert-manager.io/cluster-issuer']);
                    return (ssl ? 'https://' : 'http://') + rule?.host + (path === '/' ? '' : path);
                });
                return { name: item.metadata.name, host, sr, md };
            });
        },
        async openForm(row){
            try { await this.getWhiteList(); } catch { this.$message.error('域名白名单加载失败'); return; }
            if(!row){
                let name = this.createName(6);
                this.form = {
                    show: true,
                    is_create: true,
                    name: name,
                    edit_index: 0,
                    form: [{
                        type: 'dns',
                        beforename: this.createName(6),
                        aftername: '-' + name,
                        port: 80,
                        crtDomain: '',
                        whiteDomain: this.whiteList?.length? 0 : -1,
                        protocol: 'HTTP',
                        domains: [{value:''}],
                    }],
                };
                return;
            }else{
                let form = row.sr.map(i=>{
                    let domains = (i.domain || '').split(',').map(value => ({value}));
                    domains = domains.length? domains : [{value:''}];
                    let matchName = i.name?.match(/^(.+)(\-[^-]+)$/);
                    return {
                        type: i.type,
                        name: i.name,
                        beforename: matchName?.[1] || i.name,
                        aftername: matchName?.[2] || '',
                        port: i?.port ?? 80,
                        // domain: .join("\n"),
                        protocol: i.protocol || 'HTTP',
                        sni: i.sni || '',
                        domains: domains,
                        // title: i.title,
                    }
                })
                this.form = {
                    show: true,
                    is_create: false,
                    name: row.name,
                    originalRegistries: row.sr,
                    edit_index: 0,
                    form: form,
                }
            }
        },
        async toDelete(row){
            useLoadingStore().loading = true;
            try {
                const domains = await listRvProxyIngresses(this.namespaceActive);
                for (const domain of domains.filter(item => row.sr.some(registry => matchesRvProxyRegistry(item, registry)))) {
                    if (this.hasOtherProxyForDomain(domain, row.name)) continue;
                    await k8sproxy.delete(`/apis/networking.k8s.io/v1/namespaces/${domain.metadata.namespace}/ingresses/${domain.metadata.name}`);
                }
                await k8sproxy.delete(rvProxyPath(this.namespaceActive, row.name));
                this.$message.success('操作成功');
            } finally {
                useLoadingStore().loading = false;
                await this.getData();
            }
        },
        toDeleteItem(index){
            this.form.form.splice(index,1)
            if(this.form.edit_index>=index){this.form.edit_index--}
        },
        validate(){
            let success = 0;
            for(let i in this.form.form){
                this.$refs['form'+i][0].validate(err=>{
                    if(err){
                        this.form.edit_index = Number(i);
                        return;
                    }
                    success++;
                    if(success==this.form.form.length){
                        this.submit();
                    }
                })
            }
        },
        async submit(){
            let data = null;
            if(!this.form.is_create){
                data = this.data.find(i=>i.metadata.name==this.form.name);
                data = JSON.parse(JSON.stringify(data));
            }else{
                data = JSON.parse(JSON.stringify(dataTemplate));
                data.metadata.name = this.form.name;
            }
            let sr = this.form.form.map(i=>{
                const original = this.form.originalRegistries?.find(registry => registry.name === i.name);
                let o = {
                    ...original,
                    domain: i.domains.map(item => item.value.trim()).filter(Boolean).join(','),
                    name: i.beforename + i.aftername,
                    type: i.type,
                }
                if(i.type=='dns'){
                    o.protocol = i.protocol;
                    o.port = Number(i.port);
                    if (i.sni?.trim()) o.sni = i.sni.trim();
                    else delete o.sni;
                } else if (original?.type === 'dns') {
                    delete o.protocol;
                    delete o.port;
                    delete o.sni;
                }
                return o;
            })
            data.spec.registries = sr;
            
            if(!this.form.is_create){
                const {data: saved} = await k8sproxy.put(rvProxyPath(this.namespaceActive, data.metadata.name), data, {loading:true});
                this.data = this.data.map(item => item.metadata.name === saved.metadata.name ? saved : item);
                await this.editDomainType(this.form.originalRegistries);
                this.$message.success('操作成功');
                this.form.show = false;
                await this.getData();
            }else{
                return k8sproxy.post(rvProxyPath(this.namespaceActive), data, {loading:true}).then(async () => {
                    useLoadingStore().loading = true;
                    let domainError = null;
                    let resolveFailed = false;
                    for(let i in this.form.form){
                        let item = this.form.form[i];
                        let fullDomain = item.crtDomain;
                        if(item.whiteDomain>-1){
                            fullDomain = item.crtDomain.replace(/\.$/,'') + '.' + this.whiteList?.[item.whiteDomain]?.domain;
                        }
                        if(!fullDomain){continue}
                        try{
                            const resolved = await this.createDomain({
                                name: item.beforename + item.aftername,
                                type: item.type,
                                domain: fullDomain,
                                auto_ssl: item.crtSsl,
                                dnsProfileId: item.dnsProfileId,
                                autoResolve: item.autoResolve,
                            })
                            if(!resolved) resolveFailed = true;
                        }catch(error){ domainError ||= error; }
                    }
                    this.form.show = false;
                    await this.getData();
                    if(domainError) throw domainError;
                    return resolveFailed;
                }).then(res=>{
                    if(!res) this.$message.success('操作成功');
                }).catch(error=>this.$message.error(error.message || '创建域名失败')).finally(()=>{ useLoadingStore().loading = false; });
            }
        },
        async createDomain(o){
            let backend = {
                "resource": {
                    "apiGroup": "networking.higress.io",
                    "kind": "McpBridge",
                    "name": "default"
                }
            };
            let data = {
                apiVersion: 'networking.k8s.io/v1',
                kind: 'Ingress',
                metadata: {
                    name: 'ing-'+this.createName(),
                    namespace: this.namespaceActive,
                    annotations: {
                        'kubernetes.io/ingress.class': 'higress',
                        'higress.io/resource-definer': 'higress',
                    },
                    labels: {
                        'higress.io/resource-definer': 'higress',
                    },
                },
                spec: {
                    rules: [
                        {
                            host: o.domain,
                            http: {
                                paths: [
                                    {
                                        path: '/',
                                        pathType: 'Prefix',
                                        backend: backend,
                                    },
                                ],
                            },
                        },
                    ],
                },
            }
            if(o.auto_ssl){
                data.metadata.annotations['cert-manager.io/cluster-issuer'] = 'w7-letsencrypt-prod';
                data.metadata.annotations['cert-manager.io/renew-before'] = '30m';
                data.metadata.annotations['higress.io/ssl-redirect'] = 'false';
                data.spec.tls = [{
                    hosts: [o.domain],
                    secretName:  this.domainToname(o.domain) + "-tls-secret"
                }]
            }

            data.metadata.annotations['higress.io/destination'] = o.name + '.' + o.type;
            data.metadata.annotations['destination'] = o.name;
            data.metadata.labels['higress.io/destination'] = o.name + '.' + o.type;
            data.metadata.labels['destination'] = o.name;
            
            await applyWildcardSsl(data, o.dnsProfileId);
            await k8sproxy.post("/apis/networking.k8s.io/v1/namespaces/"+ this.namespaceActive +"/ingresses", data);
            return ensureWildcardResolution(o.domain, this.namespaceActive, o.dnsProfileId, o.autoResolve);
        },
        // 修改类型同时修改域名的类型
        async editDomainType(registries){
            const domains = await listRvProxyIngresses(this.namespaceActive);
            for (const old of registries) {
                const entry = this.form.form.find(item => item.name === old.name);
                const name = entry && entry.beforename + entry.aftername;
                if (name === old.name && entry.type === old.type) continue;
                for (const domain of domains.filter(item => matchesRvProxyRegistry(item, old))) {
                    if (this.hasOtherProxyForDomain(domain, this.form.name)) continue;
                    const path = `/apis/networking.k8s.io/v1/namespaces/${domain.metadata.namespace}/ingresses/${domain.metadata.name}`;
                    if (!entry) {
                        await k8sproxy.delete(path);
                        continue;
                    }
                    const association = { destination: name };
                    if (domain.metadata.annotations?.['higress.io/destination'] || domain.metadata.labels?.['higress.io/destination']) {
                        association['higress.io/destination'] = `${name}.${entry.type}`;
                    }
                    await k8sproxy.patch(path, { metadata: { annotations: association, labels: association } }, {
                        headers: {'Content-Type': 'application/merge-patch+json'}, loading: true,
                    });
                }
            }
        },
        hasOtherProxyForDomain(domain, proxyName){
            return this.data.some(item => item.metadata.name !== proxyName &&
                item.spec?.registries?.some(registry => matchesRvProxyRegistry(domain, registry)));
        },
        createName(length){
            let len = length || 8;
            let s = 'abcdefghijklmnopqrstuvwxyz';
            let p = '';
            for(var i=0; i<len; i++){
                p = p + s[parseInt(Math.random()*s.length)]
            }
            return p;
        },
        domainToname(str){
            return str.replace(/\*/g,'x').replace(/(\.|\/|_)/g,'-').toLowerCase();
        },
    }
}
</script>

<style>

</style>
