<template>
    <!-- 证书 -->
    <a-drawer :width="800" :visible="tlsForm.show" @ok="submitTls" @cancel="closeDrawer" :popup-container="$popupContainer">
        <template #title>证书</template>
        <a-form :model="tlsForm" ref="tlsForm" auto-label-width class="padding-20" >
            <a-form-item label="域名">
                <div class="df df-c">
                    <a-select v-model="tlsForm.domainName" @change="v=>getSecrets(v)">
                        <a-option v-for="item in tlsForm.list" :key="item.name" :label="(item.autoSsl || item.tlsRoute==='passthrough'?'https://':'http://')+item.domain" :value="item.name"></a-option>
                    </a-select>
                    <!-- <a-input v-model="tlsForm.domain" disabled></a-input> -->
                    <div v-if="enablePassthrough" class="mt-16">
                        <a-checkbox v-model="tlsForm.passthrough">SSL透传</a-checkbox>
                        <div class="c-99 mt-4">由后端应用内部提供SSL证书，谨慎开启</div>
                        <div v-if="tlsForm.passthrough" class="df mt-12">
                            <a-select v-model="tlsForm.tlsService" placeholder="选择 Service" @change="tlsForm.tlsPort=''">
                                <a-option v-for="service in tlsServices" :key="service.name" :value="service.name" :label="service.name" />
                            </a-select>
                            <a-select v-model="tlsForm.tlsPort" placeholder="选择端口" class="ml-10">
                                <a-option v-for="port in tlsServices.find(item=>item.name===tlsForm.tlsService)?.ports || []" :key="port" :value="port" :label="String(port)" />
                            </a-select>
                        </div>
                    </div>
                    <div class="df ai-c mt-16">
                        <wildcard-auto-ssl v-if="!manualOnly" v-model="tlsForm.auto_ssl" :required="tlsForm.forceSSL && !tlsForm.passthrough" :disabled="tlsForm.passthrough" v-model:profile-id="tlsForm.dnsProfileId" v-model:auto-resolve="tlsForm.autoResolve" :host="tlsForm.domain" :namespace="namespaceActive" />
                        <span v-if="tlsForm.testStatus && tlsForm.auto_ssl" class="ml-10">
                            <icon-check-circle v-if="tlsForm.testStatus.status=='success'" class="c-green fs-16"/>
                            <span v-else-if="tlsForm.testStatus.status=='warning'" class="df ai-c">
                                <icon-info-circle class="c-orange fs-16"/>
                                <span class="c-orange ml-2">签发中</span>
                            </span>
                            <span v-else-if="tlsForm.testStatus.status=='issuing'" class="df ai-c">
                                <icon-info-circle class="c-orange fs-16"/>
                                <span class="c-orange ml-2">获取中</span>
                            </span>
                            <a-popover v-else-if="tlsForm.testStatus.status=='error'" position="bottom">
                                <span class="cursor df ai-c" @click="retryTestStatus">
                                    <icon-close-circle class="c-red lh-1 fs-16"/>
                                    <span class="c-red ml-2 lh-1 fs-12">重试</span>
                                </span>
                                <template #content>
                                    <div>时间：{{ tlsForm.testStatus.time }}</div>
                                    <div>原因：{{ tlsForm.testStatus.reason }}</div>
                                </template>
                            </a-popover>
                        </span>
                        <span v-if="!tlsForm.forceSSL" class="c-99 ml-10">（如果您想使用自有证书，请先关闭自动SSL功能）</span>
                    </div>
                </div>
            </a-form-item>
            <a-form-item label="证书（crt文件）">
                <a-textarea v-model="tlsForm.crt" :disabled="tlsForm.auto_ssl || tlsForm.passthrough" placeholder="请输入" style="height:120px;" :spellcheck="false" allow-clear/>
            </a-form-item>
            <a-form-item label="私钥（key文件）">
                <a-textarea v-model="tlsForm.key" :disabled="tlsForm.auto_ssl || tlsForm.passthrough" placeholder="请输入" style="height:120px;" :spellcheck="false" allow-clear/>
            </a-form-item>
            <a-form-item label="强制跳转">
                <a-switch v-model="tlsForm.redirect" :disabled="tlsForm.forceSSL" >强制跳转</a-switch>
                <div class="c-99 ml-10">根据配置将用户访问强制跳转为https或http</div>
            </a-form-item>
        </a-form>
    </a-drawer>
</template>

<script>
import { k8sproxy } from '@/utils/api';
import { useNamespaceStore, useLoadingStore } from '@/store';
import dayjs from 'dayjs';
import wildcardAutoSsl from '@/components/wildcard-auto-ssl.vue';
import { applyWildcardSsl, ensureWildcardResolution, isAutoSslIssuer, isWildcardHost } from '@/utils/wildcard-ssl';
import { REQUIRE_HTTPS_ANNOTATION } from '@/utils/w7panel-resource';
import { TLS_ROUTE, TLS_SERVICE, TLS_PORT, TLS_RESTORE, saveTLSCertificate, clearIngressCertificate, restoreIngressCertificate, createTLSRoute, waitForTLSRoute, rollbackTLSRoute, deleteTLSRoute, getTLSServiceOptions } from '@/utils/tls-route';

const AUTO_SSL_ISSUER = 'w7-letsencrypt-prod';
const AUTO_SSL_RENEW_BEFORE = '30m';

const templateData = {
    data: {
        "tls.crt": "",
        "tls.key": "",
    },
    metadata:{
        annotations: {
            title: "",
        },
        name: '',
        namespace: '',
    },
    type: "kubernetes.io/tls",
}

const getDefaultTlsForm = () => ({
    show: false,
    list: [],
    auto_ssl: false,
    dnsProfileId: '',
    autoResolve: false,
    domainName: "",
    domain: "",
    tlsName: "",
    crt: "",
    key: "",
    redirect: false,
    exist: false,
    testStatus: null,
    passthrough: false,
    tlsService: '',
    tlsPort: '',
});

export default {
    name: 'DomainCert',
    components: { wildcardAutoSsl },
    props: {
        data: {
            type: Object,
            default: null,
        },
        dataList: {
            type: Array,
            default: () => [],
        },
        domainList: {
            type: Array,
            default: () => [],
        },
        namespace: {
            type: String,
            default: '',
        },
    },
    emits: ['success', 'close'],
    data(){
        return {
            namespaceActive: '',
            localDataList: [],
            localDomainList: [],
            tlsForm: getDefaultTlsForm(),
            manualOnly: false,
            externalOnSuccess: null,
            enablePassthrough: false,
            tlsServices: [],
        }
    },
    created(){
        this.namespaceActive = this.namespace || useNamespaceStore().namespace;
        if(this.data){this.domainCert(this.data)}
    },
    watch: {
        namespace(v){
            this.namespaceActive = v || useNamespaceStore().namespace;
        },
        data: {
            handler(v){
                if(v){this.domainCert(v)}
            },
            deep: true,
        },
    },
    methods: {
        open(item, options = {}){
            if(!item){return}
            this.namespaceActive = options.namespace || this.namespace || this.namespaceActive || useNamespaceStore().namespace;
            this.enablePassthrough = options.enablePassthrough === true;
            if(this.enablePassthrough){
                getTLSServiceOptions(this.namespaceActive).then(services=>{ this.tlsServices = services; }).catch(error=>this.$message.error(error?.message || '加载 Service 失败'));
            }
            this.localDataList = options.dataList || this.dataList || this.localDataList || [];
            this.localDomainList = options.domainList || this.domainList || this.localDomainList || [];

            let children = item?.children?.map?.(i=>({
                name: item.name+'-'+i.name,
                domain: i.host,
                parent: item.name,
                autoSsl: i.autoSsl,
                dnsProfileId: i.dnsProfileId,
                sslRedirect: i.sslRedirect,
                tlsRoute: i.tlsRoute,
                tlsService: i.tlsService,
                tlsPort: i.tlsPort,
            })) || [];

            this.tlsForm = {
                ...getDefaultTlsForm(),
                list: [
                    ...children,
                    {
                        name: item.name,
                        domain: item?.domain || item?.host,
                        autoSsl: item?.is_auto_ssl || item?.autoSsl || false,
                        tlsRoute: item?.is_passthrough ? 'passthrough' : 'termination',
                        sslRedirect: item?.redirect || item?.sslRedirect || false,
                    },
                ],
                domainName: item?.name || "",
                domain: item?.domain || item?.host || "",
                tlsName: item?.secretName || "",
                auto_ssl: this.manualOnly ? false : (item?.is_auto_ssl || item?.autoSsl || false),
                redirect: item?.redirect || item?.sslRedirect || false,
            };
            this.getSecrets(this.tlsForm.domainName);
        },
        async domainCert(data){
            if(!data){return}
            let domainName = data?.domainName || data?.name;
            if(!domainName){return}

            this.manualOnly = data.manualOnly === true;
            this.enablePassthrough = false;
            this.externalOnSuccess = typeof data.onSuccess === 'function' ? data.onSuccess : null;

            this.namespaceActive = data?.namespace || this.namespace || this.namespaceActive || useNamespaceStore().namespace;
            let domain = null;
            let ingressList = [];

            await Promise.all([
                k8sproxy.get('/apis/networking.k8s.io/v1/namespaces/'+ this.namespaceActive +'/ingresses/' + domainName,{loading:true}).then(res=>{
                    domain = res?.data || null;
                }),
                k8sproxy.get('/apis/networking.k8s.io/v1/namespaces/'+ this.namespaceActive +'/ingresses', {noAlert:true}).then(res=>{
                    ingressList = res?.data?.items || [];
                }).catch(()=>{}),
            ]);

            if(!domain){return}
            if(!ingressList.find(i=>i?.metadata?.name == domain?.metadata?.name)){
                ingressList.push(domain);
            }
            this.localDataList = ingressList;

            let host = domain?.spec?.rules?.[0]?.host;
            let autoSsl = isAutoSslIssuer(domain?.metadata?.annotations?.['cert-manager.io/cluster-issuer']);
            let sslRedirect = domain?.metadata?.annotations?.['w7.cc/ssl-redirect'] == 'true';
            let secretName = domain?.spec?.tls?.[0]?.secretName || '';
            let children = this.parseChildren(domain);

            this.localDomainList = [{
                name: domain.metadata.name,
                children: children,
            }];

            this.open({
                name: domain.metadata.name,
                domain: host,
                host: host,
                children: children,
                secretName: secretName,
                is_auto_ssl: autoSsl,
                redirect: sslRedirect,
            }, {
                dataList: this.localDataList,
                domainList: this.localDomainList,
                namespace: this.namespaceActive,
            });
        },
        closeDrawer(){
            this.tlsForm.show = false;
            this.$emit('close');
        },
        parseChildren(domain){
            try{
                let children = JSON.parse(domain?.metadata?.annotations?.['w7.cc/child-hosts'] || '[]');
                return Array.isArray(children) ? children : [];
            }catch(e){
                return [];
            }
        },
        domainToname(str){
            return (str || '').replace(/\*/g,'x').replace(/(\.|\/|_)/g,'-').toLowerCase();
        },
        getIngressList(){
            let map = new Map();
            let list = [
                ...(this.localDataList || []),
                ...(this.dataList || []),
            ];
            list.forEach(i=>{
                if(!i?.metadata?.name){return}
                if(!map.has(i.metadata.name)){
                    map.set(i.metadata.name, i);
                }
            })
            return [...map.values()];
        },
        findIngress(name){
            return this.getIngressList().find(i=>i?.metadata?.name == name);
        },
        findDomainItem(name){
            let list = [
                ...(this.localDomainList || []),
                ...(this.domainList || []),
            ];
            return list.find(i=>i?.name == name);
        },
        async fetchIngress(name){
            if(!name){return null}
            let {data} = await k8sproxy.get('/apis/networking.k8s.io/v1/namespaces/'+ this.namespaceActive +'/ingresses/' + name,{loading:true});
            if(data){
                let index = this.localDataList.findIndex(i=>i?.metadata?.name == data?.metadata?.name);
                if(index >= 0){
                    this.localDataList.splice(index, 1, data);
                }else{
                    this.localDataList.push(data);
                }
            }
            return data || null;
        },
        getCertificateStatus(data){
            let readyItem = data?.status?.conditions?.find?.(i=>i.type == 'Ready');
            let status = 'warning';
            let failedIssuanceAttempts = data?.status?.failedIssuanceAttempts;

            if(readyItem && String(readyItem.status).toLowerCase() == 'true'){
                status = 'success';
            }else{
                if(failedIssuanceAttempts > 0){
                    status = 'error'
                }else{
                    status = 'issuing';
                }
            }

            return {
                status: status,
                reason: readyItem?.message || '',
                time: dayjs(readyItem?.lastTransitionTime || '').format('YYYY-MM-DD HH:mm:ss'),
            };
        },
        loadCertificateStatus(secretName){
            if(!secretName){return}
            return k8sproxy.get('/apis/cert-manager.io/v1/namespaces/'+ this.namespaceActive +'/certificates/'+secretName, {noAlert:true,loading:true}).then(res=>{
                this.tlsForm = {
                    ...this.tlsForm,
                    testStatus: this.getCertificateStatus(res?.data),
                }
            }).catch(()=>{
                this.tlsForm = {
                    ...this.tlsForm,
                    testStatus: null,
                }
            })
        },
        async retryTestStatus(){
            let operation1 = [{
                op: 'remove',
                path: '/metadata/annotations/cert-manager.io~1cluster-issuer',
            },{
                op: 'remove',
                path: '/metadata/annotations/cert-manager.io~1renew-before',
            }]
            let operation2 = [{
                op: 'replace',
                path: '/metadata/annotations/cert-manager.io~1cluster-issuer',
                value: AUTO_SSL_ISSUER
            },{
                op: 'replace',
                path: '/metadata/annotations/cert-manager.io~1renew-before',
                value: AUTO_SSL_RENEW_BEFORE
            }];
            let url = "/apis/networking.k8s.io/v1/namespaces/"+ this.namespaceActive +"/ingresses/"+this.tlsForm.domainName;

            useLoadingStore().loading = true;

            await k8sproxy.patch(url, operation1,{
                headers: {'Content-Type': 'application/json-patch+json'},
            }).then(()=>{}).catch(()=>{})

            await new Promise(r => setTimeout(r, 2000));

            await k8sproxy.patch(url, operation2, {
                headers: {'Content-Type': 'application/json-patch+json'},
            }).then(()=>{}).catch(()=>{})

            useLoadingStore().loading = false;

            this.loadCertificateStatus(this.tlsForm.tlsName);
        },
        getSecrets(name){
            let o = {
                crt: '',
                key: '',
                exist: false,
                show: true,
                testStatus: null,
            }

            this.tlsForm.domainName = name;
            this.tlsForm.autoResolve = false;
            let inChild = this.tlsForm.list.find(i=>i.name==name) || {};
            let data = this.findIngress(inChild.parent || name);
            let secretName = "";
            this.tlsForm.forceSSL = this.getIngressList().some(i=>(i.metadata?.name===(inChild.parent || name) || i.metadata?.labels?.parents===(inChild.parent || name)) && i.metadata?.annotations?.[REQUIRE_HTTPS_ANNOTATION]==='true');

            if(inChild.parent){
                this.tlsForm.auto_ssl = this.manualOnly ? false : inChild.autoSsl;
                this.tlsForm.redirect = inChild.sslRedirect;
                this.tlsForm.domain = inChild.domain;
                this.tlsForm.dnsProfileId = inChild.dnsProfileId || '';
                this.tlsForm.passthrough = inChild.tlsRoute === 'passthrough';
                this.tlsForm.tlsService = inChild.tlsService || '';
                this.tlsForm.tlsPort = inChild.tlsPort || '';
                secretName = this.domainToname(this.tlsForm.domain) + "-tls-secret";
            }else{
                let is_auto_ssl = isAutoSslIssuer(data?.metadata?.annotations?.['cert-manager.io/cluster-issuer']);
                let redirect = data?.metadata?.annotations?.['w7.cc/ssl-redirect'] == 'true';

                this.tlsForm.auto_ssl = this.manualOnly ? false : is_auto_ssl;
                this.tlsForm.dnsProfileId = data?.metadata?.annotations?.['w7.cc/dns-profile'] || '';
                this.tlsForm.redirect = redirect;
                this.tlsForm.passthrough = data?.metadata?.annotations?.[TLS_ROUTE] === 'passthrough';
                this.tlsForm.tlsService = data?.metadata?.annotations?.[TLS_SERVICE] || '';
                this.tlsForm.tlsPort = Number(data?.metadata?.annotations?.[TLS_PORT]) || '';

                this.tlsForm.domain = data?.spec?.rules?.[0]?.host || inChild.domain;
                secretName = data?.spec?.tls?.[0]?.secretName || '';
            }

            if(this.tlsForm.forceSSL && !this.tlsForm.passthrough){
                this.tlsForm.auto_ssl = !this.manualOnly;
                this.tlsForm.redirect = true;
            }
            this.tlsForm.tlsName = secretName || "";

            if(!secretName){
                this.tlsForm = {
                    ...this.tlsForm,
                    ...o,
                }
                return;
            }

            this.tlsForm = {
                ...this.tlsForm,
                ...o,
            }

            this.loadCertificateStatus(secretName);
            k8sproxy.get('/api/v1/namespaces/'+ this.namespaceActive +'/secrets/'+secretName, {noAlert:true,loading:true}).then(res=>{
                if(!res?.data){return}
                this.tlsForm.crt = atob(res?.data?.data?.['tls.crt'] || '');
                this.tlsForm.key = atob(res?.data?.data?.['tls.key'] || '');
                this.tlsForm.exist = res.data;
                this.tlsForm.show = true;
            }).catch(()=>{
                this.tlsForm = {
                    ...this.tlsForm,
                    ...o,
                }
            })

        },
        getParentChildren(parentName){
            let parent = this.findDomainItem(parentName);
            if(parent?.children?.length){
                return JSON.parse(JSON.stringify(parent.children));
            }

            let parentIngress = this.findIngress(parentName);
            return this.parseChildren(parentIngress);
        },
        updateLocalChildren(parentName, children){
            let parent = this.findDomainItem(parentName);
            if(parent){
                parent.children = JSON.parse(JSON.stringify(children));
            }

            let parentIngress = this.findIngress(parentName);
            if(parentIngress){
                parentIngress.metadata = parentIngress.metadata || {};
                parentIngress.metadata.annotations = parentIngress.metadata.annotations || {};
                parentIngress.metadata.annotations['w7.cc/child-hosts'] = JSON.stringify(children);
            }
        },
        getAutoSslOperation(data, grant = {}){
            let operation = [];
            const wildcard = isWildcardHost(data?.spec?.rules?.[0]?.host);
            const issuer = data?.metadata?.annotations?.['cert-manager.io/cluster-issuer'];
            const desiredIssuer = wildcard ? grant['cert-manager.io/cluster-issuer'] : AUTO_SSL_ISSUER;
            if(this.tlsForm.auto_ssl && wildcard && !desiredIssuer){
                throw new Error('泛域名缺少 DNS-01 签发授权');
            }
            if(!data?.metadata?.annotations){
                operation.push({op: 'add', path: '/metadata/annotations', value: {}});
            }
            if((this.tlsForm.auto_ssl && issuer !== desiredIssuer) || (!this.tlsForm.auto_ssl && isAutoSslIssuer(issuer))){
                if(this.tlsForm.auto_ssl){
                    operation.push({
                        op: 'add',
                        path: '/metadata/annotations/cert-manager.io~1cluster-issuer',
                        value: desiredIssuer
                    })
                    operation.push({
                        op: 'add',
                        path: '/metadata/annotations/cert-manager.io~1renew-before',
                        value: AUTO_SSL_RENEW_BEFORE
                    })
                }else{
                    operation.push({
                        op: 'remove',
                        path: '/metadata/annotations/cert-manager.io~1cluster-issuer',
                    })
                    operation.push({
                        op: 'remove',
                        path: '/metadata/annotations/cert-manager.io~1renew-before',
                    })
                }
            }
            for(const key of ['w7.cc/dns-profile', 'w7.cc/dns-grant']){
                if(this.tlsForm.auto_ssl && wildcard && grant[key]) operation.push({op:'add', path:'/metadata/annotations/'+key.replace('/', '~1'), value:grant[key]});
                else if(data?.metadata?.annotations?.[key]) operation.push({op:'remove', path:'/metadata/annotations/'+key.replace('/', '~1')});
            }
            return operation;
        },
        async submitTls(){
            if(this.enablePassthrough){
                const selected = this.tlsForm.list.find(item=>item.name===this.tlsForm.domainName);
                const ingress = selected?.name ? await this.fetchIngress(selected.name).catch(()=>null) : null;
                const currentMode = selected?.parent ? selected.tlsRoute === 'passthrough' : ingress?.metadata?.annotations?.[TLS_ROUTE] === 'passthrough';
                if(this.tlsForm.passthrough || currentMode){
                    await this.submitPassthrough(selected, ingress);
                    return;
                }
            }
            if(this.manualOnly && (!this.tlsForm.crt.trim() || !this.tlsForm.key.trim())){
                this.$message.error('请填写证书和私钥');
                return;
            }
            let selected = this.tlsForm?.list?.find?.(i=>i.name==this.tlsForm.domainName) || {};
            let parentName = selected?.parent;
            let data = this.findIngress(parentName || this.tlsForm.domainName);

            if(!data){
                data = await this.fetchIngress(parentName || this.tlsForm.domainName).catch(()=>null);
            }
            if(!data){
                this.$message.error('未找到域名对应的 Ingress');
                return;
            }

            if(this.tlsForm.forceSSL || data.metadata?.annotations?.[REQUIRE_HTTPS_ANNOTATION]==='true'){
                this.tlsForm.auto_ssl = !this.manualOnly;
                this.tlsForm.redirect = true;
            }
            try{
            let operation = [];
            this.tlsForm.tlsName = this.tlsForm.tlsName || (this.domainToname(this.tlsForm.domain) + "-tls-secret");

            if(!parentName){
                let grant = {};
                if(this.tlsForm.auto_ssl && isWildcardHost(this.tlsForm.domain)){
                    const draft = {metadata:{namespace:this.namespaceActive,name:data.metadata.name,annotations:{'cert-manager.io/cluster-issuer':AUTO_SSL_ISSUER}},spec:{rules:[{host:this.tlsForm.domain}]}};
                    await applyWildcardSsl(draft, this.tlsForm.dnsProfileId);
                    grant = draft.metadata.annotations;
                }
                operation = operation.concat(this.getAutoSslOperation(data, grant));
                operation.push({
                    op: 'add',
                    path: '/spec/tls',
                    value: [{
                        hosts: [data?.spec?.rules?.[0]?.host,],
                        secretName: this.tlsForm.tlsName,
                    }]
                })
                // 强制跳转
                // data.metadata.annotations['w7.cc/ssl-redirect'] = this.tlsForm.redirect? 'true' : 'false';
                operation.push({
                    op: 'add',
                    path: '/metadata/annotations/w7.cc~1ssl-redirect',
                    value: this.tlsForm.redirect? 'true' : 'false'
                })
            }

            // 修改证书
            let formdata = JSON.parse(JSON.stringify(this.tlsForm.exist || templateData));
            formdata.metadata = formdata.metadata || {};
            formdata.metadata.annotations = formdata.metadata.annotations || {};
            if(!formdata.metadata.annotations.title){
                formdata.metadata.annotations.title = this.tlsForm.domainName;
            }
            formdata.metadata.name = this.tlsForm.tlsName;
            formdata.metadata.namespace = this.namespaceActive;
            formdata.data = formdata.data || {};
            formdata.data['tls.crt'] = btoa(this.tlsForm.crt);
            formdata.data['tls.key'] = btoa(this.tlsForm.key);

            if(parentName){
                let children = this.getParentChildren(parentName);
                if(children.length){
                    children.map(i=>{
                        if(parentName+'-'+i.name!==this.tlsForm.domainName){return}
                        i.autoSsl = this.tlsForm.auto_ssl;
                        i.sslRedirect = this.tlsForm.redirect;
                        i.dnsProfileId = this.tlsForm.auto_ssl ? this.tlsForm.dnsProfileId : '';
                        delete i.tlsRestore;
                    })
                    const child = children.find(i=>parentName+'-'+i.name===this.tlsForm.domainName);
                    if(child?.autoSsl && isWildcardHost(child.host)){
                        const draft = {metadata:{namespace:this.namespaceActive,name:this.tlsForm.domainName,annotations:{'cert-manager.io/cluster-issuer':AUTO_SSL_ISSUER}},spec:{rules:[{host:child.host}]}};
                        await applyWildcardSsl(draft, child.dnsProfileId);
                        child.dnsGrant = draft.metadata.annotations['w7.cc/dns-grant'];
                    }else if(child){ delete child.dnsGrant; }
                    await k8sproxy.patch("/apis/networking.k8s.io/v1/namespaces/"+ this.namespaceActive +"/ingresses/"+parentName,[{
                        op: 'add',
                        path: '/metadata/annotations/w7.cc~1child-hosts',
                        value: JSON.stringify(children)
                    }],{
                        headers: {'Content-Type': 'application/json-patch+json'},
                    }).then(()=>{
                        this.updateLocalChildren(parentName, children);
                    })
                }
            }

            let exist = false;
            try {
                await k8sproxy.get('/api/v1/namespaces/'+ this.namespaceActive +'/secrets/'+this.tlsForm.tlsName, {noAlert:true})
                exist = true;
            }catch(e){}
            if(exist){
                await k8sproxy.put('/api/v1/namespaces/'+ this.namespaceActive +'/secrets/'+this.tlsForm.tlsName, formdata, {loading:true})
            }else{
                await k8sproxy.post('/api/v1/namespaces/'+ this.namespaceActive +'/secrets', formdata, {loading:true})
            }

            if(!parentName){
                await k8sproxy.patch("/apis/networking.k8s.io/v1/namespaces/"+ this.namespaceActive +"/ingresses/"+this.tlsForm.domainName, operation,{
                    headers: {'Content-Type': 'application/json-patch+json'},
                });
                await this.setSubdomainTls();
                if(await ensureWildcardResolution(this.tlsForm.domain, this.namespaceActive, this.tlsForm.dnsProfileId, this.tlsForm.autoResolve)) this.$message.success("操作成功");
                this.tlsForm.show = false;
                this.$emit('success');
                this.externalOnSuccess?.();
            }else{
                if(await ensureWildcardResolution(this.tlsForm.domain, this.namespaceActive, this.tlsForm.dnsProfileId, this.tlsForm.autoResolve)) this.$message.success("操作成功")
                this.tlsForm.show = false;
                this.$emit('success');
                this.externalOnSuccess?.();
            }
            }catch(error){
                this.$message.error(error?.response?.data?.message || error?.message || 'HTTPS 配置保存失败');
            }
        },
        async submitPassthrough(selected, ingress){
            if(!ingress?.metadata?.uid){ this.$message.error('未找到已同步的域名 Ingress'); return; }
            const namespace = this.namespaceActive;
            const isChild = !!selected.parent;
            const parent = isChild ? await this.fetchIngress(selected.parent).catch(()=>null) : null;
            const children = isChild ? this.parseChildren(parent) : [];
            const child = isChild ? children.find(item=>`${selected.parent}-${item.name}`===selected.name) : null;
            if(isChild && (!parent || !child)){ this.$message.error('未找到子域名配置'); return; }
            if(isChild && ingress.spec.rules?.[0]?.host!==child.host){ this.$message.error('子域名 Ingress 尚未同步完成，请稍后重试'); return; }
            let routeChange;
            let priorChildIngress;
            let priorRootIngress;
            let parentUpdated = false;
            try {
                if(this.tlsForm.passthrough){
                    const service = this.tlsServices.find(item=>item.name===this.tlsForm.tlsService);
                    if(!service?.ports.includes(Number(this.tlsForm.tlsPort))){ throw new Error('请选择有效的 Service 和 TCP 端口'); }
                    routeChange = await createTLSRoute(ingress, service.name, this.tlsForm.tlsPort);
                    await waitForTLSRoute(ingress, routeChange);
                    if(isChild){
                        child.tlsRestore = child.tlsRestore || JSON.stringify({
                            ...JSON.parse(saveTLSCertificate(ingress)), autoSsl: child.autoSsl,
                            dnsProfileId: child.dnsProfileId, dnsGrant: child.dnsGrant,
                        });
                        child.tlsRoute = 'passthrough';
                        child.tlsService = service.name;
                        child.tlsPort = Number(this.tlsForm.tlsPort);
                        child.autoSsl = false;
                    }else{
                        const update = JSON.parse(JSON.stringify(ingress));
                        update.metadata.annotations ||= {};
                        update.metadata.annotations[TLS_RESTORE] ||= saveTLSCertificate(ingress);
                        update.metadata.annotations[TLS_ROUTE] = 'passthrough';
                        update.metadata.annotations[TLS_SERVICE] = service.name;
                        update.metadata.annotations[TLS_PORT] = String(this.tlsForm.tlsPort);
                        clearIngressCertificate(update);
                        await k8sproxy.put(`/apis/networking.k8s.io/v1/namespaces/${namespace}/ingresses/${ingress.metadata.name}`, update);
                    }
                }else if(isChild){
                    const restored = child.tlsRestore ? JSON.parse(child.tlsRestore) : {};
                    priorChildIngress = JSON.parse(JSON.stringify(ingress));
                    const updated = JSON.parse(JSON.stringify(ingress));
                    restoreIngressCertificate(updated, child.tlsRestore);
                    updated.metadata.annotations[TLS_ROUTE] = 'termination';
                    delete updated.metadata.annotations[TLS_SERVICE];
                    delete updated.metadata.annotations[TLS_PORT];
                    delete updated.metadata.annotations[TLS_RESTORE];
                    await k8sproxy.put(`/apis/networking.k8s.io/v1/namespaces/${namespace}/ingresses/${ingress.metadata.name}`, updated);
                    child.tlsRoute = 'termination';
                    child.autoSsl = restored.autoSsl || false;
                    child.dnsProfileId = restored.dnsProfileId || '';
                    child.dnsGrant = restored.dnsGrant || '';
                    delete child.tlsService;
                    delete child.tlsPort;
                }else{
                    priorRootIngress = JSON.parse(JSON.stringify(ingress));
                    const update = JSON.parse(JSON.stringify(ingress));
                    restoreIngressCertificate(update, update.metadata.annotations?.[TLS_RESTORE]);
                    update.metadata.annotations[TLS_ROUTE] = 'termination';
                    delete update.metadata.annotations[TLS_SERVICE];
                    delete update.metadata.annotations[TLS_PORT];
                    delete update.metadata.annotations[TLS_RESTORE];
                    await k8sproxy.put(`/apis/networking.k8s.io/v1/namespaces/${namespace}/ingresses/${ingress.metadata.name}`, update);
                }
                if(isChild){
                    await k8sproxy.patch(`/apis/networking.k8s.io/v1/namespaces/${namespace}/ingresses/${selected.parent}`, {
                        metadata: { annotations: { 'w7.cc/child-hosts': JSON.stringify(children) } },
                    }, { headers: { 'Content-Type': 'application/merge-patch+json' } });
                    parentUpdated = true;
                    this.updateLocalChildren(selected.parent, children);
                }
                if(!this.tlsForm.passthrough){ await deleteTLSRoute(ingress); }
                this.$message.success('操作成功');
                this.tlsForm.show = false;
                this.$emit('success');
                this.externalOnSuccess?.();
            }catch(error){
                if(routeChange) await rollbackTLSRoute(ingress, routeChange).catch(()=>{});
                if(priorChildIngress && !parentUpdated){
                    const latest = await this.fetchIngress(ingress.metadata.name).catch(()=>null);
                    if(latest){
                        latest.spec = priorChildIngress.spec;
                        latest.metadata.annotations = priorChildIngress.metadata.annotations;
                        await k8sproxy.put(`/apis/networking.k8s.io/v1/namespaces/${namespace}/ingresses/${ingress.metadata.name}`, latest).catch(()=>{});
                    }
                }
                if(priorRootIngress){
                    const latest = await this.fetchIngress(ingress.metadata.name).catch(()=>null);
                    if(latest){
                        latest.spec = priorRootIngress.spec;
                        latest.metadata.annotations = priorRootIngress.metadata.annotations;
                        await k8sproxy.put(`/apis/networking.k8s.io/v1/namespaces/${namespace}/ingresses/${ingress.metadata.name}`, latest).catch(()=>{});
                    }
                }
                this.$message.error(error?.response?.data?.message || error?.message || 'SSL 透传保存失败');
            }
        },
        // 设置子域名证书
        setSubdomainTls(){
            useLoadingStore().loading = true;
            let list = this.getIngressList().filter(i=>i?.metadata?.labels?.parents==this.tlsForm.domainName)

            return Promise.all(list.map(async i=>{
                let data = JSON.parse(JSON.stringify(i))
                let operation = [];

                let grant = {};
                if(this.tlsForm.auto_ssl && isWildcardHost(data?.spec?.rules?.[0]?.host)){
                    const draft = {metadata:{namespace:this.namespaceActive,name:data.metadata.name,annotations:{'cert-manager.io/cluster-issuer':AUTO_SSL_ISSUER}},spec:{rules:[{host:data.spec.rules[0].host}]}};
                    await applyWildcardSsl(draft, data?.metadata?.annotations?.['w7.cc/dns-profile'] || this.tlsForm.dnsProfileId);
                    grant = draft.metadata.annotations;
                }
                operation = operation.concat(this.getAutoSslOperation(data, grant));
                operation.push({
                    op: 'add',
                    path: '/spec/tls',
                    value: [{
                        hosts: [data?.spec?.rules?.[0]?.host,],
                        secretName: this.tlsForm.tlsName,
                    }]
                })
                operation.push({
                    op: 'add',
                    path: '/metadata/annotations/w7.cc~1ssl-redirect',
                    value: this.tlsForm.redirect? 'true' : 'false'
                })
                return k8sproxy.patch("/apis/networking.k8s.io/v1/namespaces/"+ this.namespaceActive +"/ingresses/"+data.metadata.name, operation, {
                    headers: {'Content-Type': 'application/json-patch+json'},
                });
            })).finally(()=>{
                useLoadingStore().loading = false;
            });
        },
    }
}
</script>
