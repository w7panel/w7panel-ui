<template>
  <div class="login-form-wrapper df df-c ai-c" style="margin-top:-50px;">
    <!-- <div class="login-form-title">登录</div> -->
    <div class="df ai-c jc-c">
        <img :src="logoimg" alt="" style="width:auto;height:42px;" class="nav-logo">
        <span style="padding:0 10px;color:#ccc;">/</span>
        <span class="colorfont">您的专属服务器管家</span>
    </div>
    <div v-if="authorizationPending" class="authorization-status" role="status" aria-live="polite" aria-busy="true">
        <icon-loading class="authorization-spinner" />
        <div>{{ authorizationMessage }}</div>
        <div class="c-99 fs-12">请稍候，完成后将自动跳转</div>
    </div>
    <div v-else class="formbox">
        <a-form v-if="!canInitUser.init" ref="loginForm" :model="userInfo" class="login-form" layout="vertical" @submit="submit">
            <div class="login-form-error-msg">{{ errorMessage }}</div>
            <a-form-item field="username" :rules="[{ required: true, message: '请输入用户名' }]" :validate-trigger="['change', 'blur']" hide-label>
                <a-input v-model="userInfo.username" placeholder="登录昵称或手机号">
                    <template #prefix><icon-user /></template>
                </a-input>
            </a-form-item>
            <a-form-item field="password" :rules="[{ required: true, message: '请输入密码' }]" :validate-trigger="['change', 'blur']" hide-label style="margin-top:20px;">
                <a-input-password v-model="userInfo.password" placeholder="密码" allow-clear>
                    <template #prefix><icon-lock /></template>
                </a-input-password>
            </a-form-item>
            <a-space :size="16" direction="vertical" class="mt-20">
                <div class="login-form-password-actions">
                    <a-checkbox checked="rememberPassword" :model-value="loginConfig.rememberPassword" @change="setRememberPassword">记住密码</a-checkbox>
                    <!-- <a-link>忘记密码</a-link> -->
                    <div v-if="canInitUser.allowConsoleRegister" class="cursor c-blue" @click="consoleLogin">控制台登录</div>
                </div>
                <a-button type="primary" :disabled="$route.query.consolelogin=='1'" html-type="submit" long :loading="loading">登录</a-button>
                <a-button v-if="canInitUser.oidcEnabled" long :loading="loading" @click="oidcLogin">使用 OIDC 登录</a-button>
            </a-space>
        </a-form>
        <a-form v-else ref="initForm" :model="canInitUser" class="login-form" layout="vertical" @submit="toInit">
            <div v-if="errorMessage" class="c-red" style="margin-bottom:10px;">{{ errorMessage }}</div>
            <div class="c-red" style="margin-bottom:10px;">首次登录，请设置管理员账号密码</div>
            <a-form-item field="username" :rules="[{ required: true, message: '请输入用户名' }]" :validate-trigger="['change', 'blur']" hide-label >
                <a-input v-model="canInitUser.username" placeholder="用户名">
                    <template #prefix><icon-user /></template>
                </a-input>
            </a-form-item>
            <a-form-item field="pwd" :rules="[{ required: true, message:'请输入密码' }]" :validate-trigger="['change', 'blur']" hide-label class="mt-10">
                <a-input-password v-model="canInitUser.pwd" placeholder="密码" allow-clear>
                    <template #prefix><icon-lock /></template>
                </a-input-password>
            </a-form-item>
            <a-form-item field="checkpwd" :rules="[{ required: true, message:'请输入密码' }, {validator:(value,cb)=>{value!==canInitUser.pwd?cb('两次密码不一致'):cb()}}]" :validate-trigger="['change', 'blur']" hide-label class="mt-10">
                <a-input-password v-model="canInitUser.checkpwd" placeholder="确认密码" allow-clear>
                    <template #prefix><icon-lock /></template>
                </a-input-password>
            </a-form-item>
            <a-space :size="16" direction="vertical" class="mt-10">
                <a-button type="primary" html-type="submit" long :loading="loading">确定</a-button>
            </a-space>
        </a-form>
    </div>
    <a-modal :visible="drawer.show" width="auto" class="slidecapt-modal" hide-title :footer="false" :popup-container="$popupContainer">
        <slide-capt ref="slidecapt" @confirm="drawer.ok" @close="drawer.show=false;" />
    </a-modal>

  </div>
</template>

<script lang="ts" setup>
import { panelApi } from '@/utils/api';
import { continueAuthorization } from '@/utils/login-continuation';
import { k8sproxy } from '@/utils/api';
import { ref, reactive } from 'vue';
import { useRouter } from 'vue-router';
import { Message } from '@arco-design/web-vue';
import { useStorage } from '@vueuse/core';
import { useUserStore,useNamespaceStore } from '@/store';
import useLoading from '@/hooks/loading';
import SlideCapt from "@/components/slide-capt.vue";
import axios from 'axios';
import { getK8sinfo, getToken } from '@/utils/auth';
import useK3kinfo from '@/hooks/k3k-info';

const router = useRouter();
const errorMessage = ref(null);
const slidecapt = ref(null);
const { loading, setLoading } = useLoading();
const userStore = useUserStore();
const LOGIN_REQUEST_TIMEOUT = 10000;

const logoimg = ref((window as any)?.w7_microapp?.site?.logo || window.origin + '/assets/logo.png')
const microLogin = (window as any)?.w7_microapp?.site?.login || {};
const isMicroAppDirect = Boolean((window as any)?.w7_microapp?.name);
const panelLogin = router?.currentRoute?.value?.query?.oidclogin === '1';
const isAuthorizationLogin = typeof router.currentRoute.value.query.authRequestID === 'string'
    && Boolean(router.currentRoute.value.query.authRequestID);
const authorizationPending = ref(isAuthorizationLogin && Boolean(getToken()));
const authorizationMessage = ref('正在验证登录状态…');
let invalidToken = false;


const canInitUser = reactive({
    init: false,
    username: '',
    pwd: '',
    checkpwd: '',
    allowConsoleRegister: false,
    captchaEnabled: true,
    oidcEnabled: false,
    configLoaded: false, // 配置是否已加载
});
const redirectPanelLogin = () => {
    if(panelLogin && canInitUser.oidcEnabled && (!getToken() || invalidToken)) oidcLogin();
};
if(getToken()){
    panelApi.get('/k3k/info',{noAlert:true, timeout: LOGIN_REQUEST_TIMEOUT}).then(res=>{
        if(res) {
            // already login
            handleSubmit({passLogin:true})
        } else {
            authorizationPending.value = false;
            invalidToken = true;
            redirectPanelLogin();
        }
    }).catch(()=>{
        authorizationPending.value = false;
        invalidToken = true;
        redirectPanelLogin();
    })
}
const toInit = ({ errors, values, })=>{
    if (loading.value){ return };
    if (errors) { return };
    panelApi.post('/auth/init-user',{
        username: values.username,
        password: values.pwd,
    }).then(res=>{
        Message.success('初始化成功');
        canInitUser.init = false;
    }).catch(err=>{
        errorMessage.value = err?.response?.data?.error || err?.response?.data?.message;
    })
}


let loadLoginConfigPromise: Promise<boolean> | null = null;
const loadLoginConfig = () => {
    loadLoginConfigPromise = panelApi.get('/noauth/site/init-user',{
        noTokenRequired: true,
        noAlert: true,
        timeout: LOGIN_REQUEST_TIMEOUT,
    }).then(res=>{
        let resData = res.data;
        if(res.data && res.data.code === 200 && res.data.data) {
            resData = res.data.data;
        }
        if(resData.allowConsoleRegister===true || resData.allowConsoleRegister==='true'){
            canInitUser.allowConsoleRegister = true;
        }
        if(resData.canInitUser===true || resData.canInitUser==='true'){
            canInitUser.init = true;
        }
        if(resData.captchaEnabled===false || resData.captchaEnabled==='false'){
            canInitUser.captchaEnabled = false;
        }
        canInitUser.configLoaded = true; // 标记配置已加载
        return true;
    }).catch(()=>{
        return false;
    }).finally(()=>{
        loadLoginConfigPromise = null;
    })
    return loadLoginConfigPromise;
}
const waitLoginConfig = () => loadLoginConfigPromise || loadLoginConfig();
loadLoginConfig();

panelApi.get('/noauth/site/login-config', {noTokenRequired: true, noAlert: true, timeout: LOGIN_REQUEST_TIMEOUT}).then(res => {
    let data:any = res.data?.data || res.data || {};
    canInitUser.oidcEnabled = data.oidcEnabled === true || data.oidcEnabled === 'true';
    redirectPanelLogin();
}).catch(()=>{});

const consoleLogin = ()=>{
    let policyName = router?.currentRoute?.value?.query?.policyName || '';
    let couponCode = router?.currentRoute?.value?.query?.couponCode || '';
    const callback = new URL('/console-login', window.location.origin);
    callback.searchParams.set('policyName', String(policyName));
    callback.searchParams.set('couponCode', String(couponCode));
    const authRequestID = router.currentRoute.value.query.authRequestID;
    if(typeof authRequestID === 'string') callback.searchParams.set('authRequestID', authRequestID);
    window.location.href = '/panel-api/v1/auth/console/oauth?redirect_uri='+encodeURIComponent(callback.href);
}
const oidcLogin = ()=>{
    const start = new URL('/panel-api/v1/auth/oidc/start', window.location.origin);
    const authRequestID = router.currentRoute.value.query.authRequestID;
    if(typeof authRequestID === 'string') start.searchParams.set('authRequestID', authRequestID);
    window.location.href = start.href;
}
if(router?.currentRoute?.value?.query?.consolelogin=='1'){
    consoleLogin();
}
if(router?.currentRoute?.value?.query?.oidc_error){
    errorMessage.value = String(router.currentRoute.value.query.oidc_error);
}

const loginConfig = useStorage('login-config', {
    rememberPassword: true,
    username: '', // 演示默认值
    password: '', // demo default value
});
const userInfo = reactive({
    username: loginConfig.value.username,
    password: loginConfig.value.password,
    point: '',
    key: '',
});
const drawer = reactive({
    show: false,
    ok: (data)=>{
        panelApi.post('/verify-captcha',{
            point: data.point,
            key: data.key,
        }, {
            timeout: LOGIN_REQUEST_TIMEOUT,
        }).then(res=>{
            if(res.data?.ok){
                userInfo.point = data.point;
                userInfo.key = data.key;
                handleSubmit();
                drawer.show = false;
            }else{
                console.log(slidecapt)
                slidecapt.value.wrong();
            }
        }).catch(()=>{
            slidecapt.value?.wrong();
        })
    }
});

const namespaceActive = useNamespaceStore().namespace;

const testWeihu = async ()=>{
    let data = getK8sinfo();
    if(data['w7.cc/weihu']=='true'){ return true; }
    try{
        await k8sproxy.get('/version',{
            noAlert: true,
            timeout: LOGIN_REQUEST_TIMEOUT,
        })
    }catch{
        return true;
    }
    return false;
}
const beforeTest = async ()=>{
    await useNamespaceStore().setNamespaceList().catch(()=>{})
    await k8sproxy.get("/api/v1/namespaces/"+ namespaceActive +"/services/kubernetes", {
        noAlert: true,
        timeout: LOGIN_REQUEST_TIMEOUT,
    }).then(async ()=>{
        let boo = await testWeihu()
        const { redirect } = router.currentRoute.value.query;
        router.push(isMicroAppDirect ? '/' : (redirect? redirect : {name:'cluster-panel'} as any));
        Message.success({
            content: '登录成功',
        });
    }).catch(()=> router.push({name:'cluster-panel'}));
}

const submit = async ({ errors, values, })=>{
    if (loading.value){ return };
    if (errors) { return };
    // 等待配置加载完成
    if(!canInitUser.configLoaded){
        setLoading(true);
        let configLoaded = false;
        try{
            configLoaded = await waitLoginConfig();
        }finally{
            setLoading(false);
        }
        if(!configLoaded){
            Message.warning('配置加载中，请稍后...');
            return;
        }
    }
    if(canInitUser.init){
        return;
    }
    if(!canInitUser.captchaEnabled){
        handleSubmit();
    }else{
        drawer.show = true;
    }
}

const handleSubmit = async (am?:any) => {
    setLoading(true);
    let authorizationNavigating = false;
    if (isAuthorizationLogin) {
        authorizationPending.value = true;
        authorizationMessage.value = am?.passLogin ? '正在完成应用授权…' : '正在登录并完成应用授权…';
    }
    errorMessage.value = null;
    try {
        let loginData:any = {};
        if(!am?.passLogin){
            const res = await userStore.login({
                ...userInfo,
                password: userInfo.password,
            });
            loginData = res?.data?.code === 200 && res?.data?.data ? res.data.data : res?.data;
            console.log('loooooooooogin')
        }else{
            loginData = userStore.loginData;
        }
        if(await continueAuthorization(router.currentRoute.value.query.authRequestID, panelApi, url => {
            window.location.href = url;
            authorizationNavigating = true;
            authorizationMessage.value = '授权成功，正在返回应用…';
        })) return;

        let k3kInfo:any = {};
        try{
            const res = await useK3kinfo();
            k3kInfo = res?.data || {};
        }catch(e){
            k3kInfo = getK8sinfo() || {};
        }
        console.log('k3kinfo',k3kInfo)
        console.log('loginData',loginData)
        if(k3kInfo?.['w7.cc/role']=='normal'){
            router.push('/appgroup/w7panel-ckm-root/micro')
        }else{
            await beforeTest();
        }
        const { rememberPassword } = loginConfig.value;
        const { username, password } = userInfo;
        // 实际生产环境需要进行加密存储。
        // The actual production environment requires encrypted storage.
        loginConfig.value.username = rememberPassword ? username : '';
        loginConfig.value.password = rememberPassword ? password : '';
    } catch (err) {
        const requestError = err as any;
        errorMessage.value = requestError?.code === 'ECONNABORTED'
            ? '登录请求超时，请检查网络后重试'
            : requestError?.response?.data?.error || requestError?.response?.data?.message || requestError?.message || '登录失败，请稍后重试';
        // errorMessage.value = (err as Error).message;
    } finally {
        if (!authorizationNavigating) authorizationPending.value = false;
        setLoading(false);
    }
};
const setRememberPassword = (value: boolean) => {
    loginConfig.value.rememberPassword = value;
};
</script>

<style>
.slidecapt-modal .arco-modal{background:transparent;}
.slidecapt-modal .arco-modal-body{padding:0; overflow:visible;}
</style>
<style lang="less" scoped>
.authorization-status{min-height:260px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:16px;}
.authorization-spinner{font-size:32px; color:rgb(var(--primary-6));}
.formbox{width:360px; margin-top:30px; padding:20px 20px 40px; background-color: var(--color-bg-2);; border-radius:10px;}
.colorfont{
    font-weight: 400;
    color: #333;
    font-size: 22px;
    background: linear-gradient(92.06deg, #ffaf49 -17.9%, #602c07 43.39%, #1b1303 99.4%);
    background-clip: text;
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    white-space: nowrap;
}
.login-form {
  &-wrapper {
    width: 800px;
  }

  &-title {
    color: var(--color-text-1);
    font-weight: 500;
    font-size: 24px;
    line-height: 32px;
  }

  &-sub-title {
    color: var(--color-text-3);
    font-size: 16px;
    line-height: 24px;
  }

  &-error-msg {
    height: 32px;
    color: rgb(var(--red-6));
    line-height: 32px;
  }

  &-password-actions {
    display: flex;
    justify-content: space-between;
  }

  &-register-btn {
    color: var(--color-text-3) !important;
  }
}
</style>
