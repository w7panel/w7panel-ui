/**
 *  axios 拦截
 */

import axios from 'axios';
import type { AxiosRequestConfig, AxiosResponse } from 'axios';
import { Notification } from '@arco-design/web-vue';
import { useLoadingStore } from '@/store';
import { clearToken } from '@/utils/auth';
import { useNamespaceStore } from '@/store';
import { getToken, setToken, setRefreshToken, getRefreshToken, } from '@/utils/auth';
import router from "@/router";
import { showRepoHtmlNotice } from '@/utils/app-install-notice';

interface CustomAxiosRequestConfig extends AxiosRequestConfig {
    loading?: boolean;
    customToken?:string;
    noTokenRequired?: boolean; // 其他接口401时 不中止该请求
    name?: string;
    noAlert?:boolean;
    _authRetried?: boolean;
    _conflictRetried?: boolean;
}
interface CustomAxiosResponse extends AxiosResponse<HttpResponse> {
    config: CustomAxiosRequestConfig;
}

export interface HttpResponse<T = unknown> {
    status: number;
    msg: string;
    code: number;
    data: T;
}

if((window as any).__MICRO_APP_ENVIRONMENT__){
    axios.defaults.baseURL = (window as any)?.microApp?.getData()?.requestUrl || axios.defaults.baseURL;
}

axios.defaults.timeout = 30000;
axios.defaults.timeoutErrorMessage = '请求超时，请稍后重试';

// -----------------------------------------------------------------
// 并发 GET 请求防重 (重复请求共享同一个 Promise)
// -----------------------------------------------------------------
const originalGet = axios.get;
const pendingGetRequests = new Map<string, Promise<any>>();

axios.get = function (url: string, config?: CustomAxiosRequestConfig) {
    // 排除特殊的不希望防重的配置（如流或手动取消）
    if (config?.cancelToken || config?.signal || config?.responseType === 'stream') {
        return originalGet.call(this, url, config);
    }
    const key = url + (config?.params ? JSON.stringify(config.params) : '');
    
    if (pendingGetRequests.has(key)) {
        return pendingGetRequests.get(key) as Promise<any>;
    }
    
    const promise = originalGet.call(this, url, config).finally(() => {
        pendingGetRequests.delete(key);
    });
    pendingGetRequests.set(key, promise);
    return promise;
};
// -----------------------------------------------------------------


const pendingRequests = new Map();
let refreshPromise: Promise<void> | null = null;

const removeAppmicroFromHash = (hash: string) => {
    if(!hash || !hash.includes('?')){
        return hash;
    }

    const [hashPath, hashQuery = ''] = hash.split('?');
    const params = new URLSearchParams(hashQuery);
    if(!params.has('appmicro')){
        return hash;
    }

    params.delete('appmicro');
    return params.toString() ? `${hashPath}?${params.toString()}` : hashPath;
};

const getCleanLoginRedirect = (fullPath: string) => {
    try{
        const url = new URL(fullPath, window.location.origin);
        url.searchParams.delete('appmicro');
        url.hash = removeAppmicroFromHash(url.hash);
        return url.pathname + url.search + url.hash;
    }catch{
        return fullPath;
    }
};

axios.interceptors.request.use(
    (config: CustomAxiosRequestConfig) => {
        let token = getToken();
        if (token && config.url !== '/panel-api/v1/auth/ckm-handoff') {
            config.headers = config.headers || {};
            config.headers.Authorization = `Bearer ${token}`;
        }
        if(config?.customToken){
            if(config.url?.startsWith('/k8s-proxy')){
                // Keep the panel session in Authorization and pass cluster
                // credentials through their dedicated header.
                config.headers['X-W7Panel-K8s-Token'] = config.customToken;
            }else{
                // External services still use their own bearer credential.
                config.headers.Authorization = `Bearer ${config.customToken}`;
            }
        }
        if(config?.loading){
            useLoadingStore().loading = true;
        }

        config.name = config.url + Math.random().toString(36).substring(2, 10);

        if(!config?.customToken && config?.url!='/panel-api/v1/auth/refresh-token2' && !config.noTokenRequired){
            const controller = new AbortController();
            // 同时响应页面主动取消和登录失效时的统一取消。
            const source = config.signal;
            if (source?.aborted) controller.abort();
            else source?.addEventListener?.('abort', () => controller.abort(), { once: true });
            config.signal = controller.signal;
            pendingRequests.set(config.name, controller);
        }
        
        return config;
    },
    (error) => {
        if(error?.config?.loading){
            useLoadingStore().loading = false;
        }
        return Promise.reject(error);
    }
);

axios.interceptors.response.use(
    async (res:CustomAxiosResponse) => {
        try{
            pendingRequests.delete(res?.config?.name);
        }catch{}

        if(res?.config?.loading){
            useLoadingStore().loading = false;
        }
        if (res.status >= 200 && res.status < 300 && res) {
            // let expire = getExpire();
            // let time = expire*1000 - Date.now();
            // if(router?.currentRoute.value?.name != 'login' && res?.config?.url != '/k8s/refresh-token' && time < 600000 && time > 0){
            //     await axios.post('/k8s/refresh-token',{namespace: useNamespaceStore().namespace}).then(res=>{
            //         setExpire(res.data.expire);
            //         setToken(res.data.token);
            //     });
            // }

            return Promise.resolve(res);
        }
    },
    async (error) => {
        if(error?.config?.loading){
            useLoadingStore().loading = false;
        }
        try{
            pendingRequests.delete(error?.config?.name);
        }catch{}
        const config = error?.config as CustomAxiosRequestConfig | undefined;
        if (error?.response?.status === 409 && config?.method?.toLowerCase() === 'put'
            && config.url?.startsWith('/k8s-proxy/') && !config._conflictRetried) {
            let body: any;
            try { body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data; } catch {}
            if (body?.metadata?.resourceVersion) {
                let latestVersion: string | undefined;
                try {
                    const latest = await axios.get(config.url, {
                        params: config.params,
                        headers: config.headers,
                        customToken: config.customToken,
                        noAlert: true,
                    } as CustomAxiosRequestConfig);
                    latestVersion = latest.data?.metadata?.resourceVersion;
                } catch {}
                if (latestVersion) {
                    const retryConfig: CustomAxiosRequestConfig = {
                        ...config,
                        data: JSON.stringify({ ...body, metadata: { ...body.metadata, resourceVersion: latestVersion } }),
                        signal: undefined,
                        _conflictRetried: true,
                    };
                    return axios(retryConfig);
                }
            }
        }
        if (error?.response?.status == 401) {

            // The CKM ticket is a one-shot login attempt. Keep its error on the
            // callback page instead of refreshing an unrelated old session.
            if (config?.url === '/panel-api/v1/auth/ckm-handoff') {
                return Promise.reject(error);
            }

            try{
                for (let [key, controller] of pendingRequests) {
                    controller.abort();
                    pendingRequests.delete(key);
                }
            }catch{console.log('401停止其他接口请求错误')}

            if (!error?.config?.customToken && !error?.config?._authRetried
                && error?.config?.url !== '/panel-api/v1/auth/refresh-token2'
                && error?.config?.headers?.Authorization !== `Bearer ${getToken()}` && getToken()) {
                return axios({ ...error.config, _authRetried: true, signal: undefined });
            }
            
            if (!error?.config?.customToken && !error?.config?._authRetried
                && error?.config?.url !== '/panel-api/v1/auth/refresh-token2' && getRefreshToken()) {
                let refreshed = false;
                try {
                    if (!refreshPromise) {
                        refreshPromise = axios.post('/panel-api/v1/auth/refresh-token2', { token: getRefreshToken() }, {
                            noAlert: true,
                            timeout: 3000,
                        } as CustomAxiosRequestConfig).then(res => {
                            if (!res?.data?.token) throw new Error('刷新登录状态失败');
                            setRefreshToken(res.data.refreshToken);
                            setToken(res.data.token);
                        }).finally(() => { refreshPromise = null; });
                    }
                    await refreshPromise;
                    refreshed = true;
                } catch {}
                if (refreshed) return axios({ ...error.config, _authRetried: true, signal: undefined });
            }
            clearToken();
            // A site tool owns its URL credential. Do not enter the ordinary
            // login flow and fall back to an unrelated shared panel session.
            if (/^\/dialog\/appgroup\/[^/]+\/site-panel\/(?:files|terminal|logs)\/?$/.test(window.location?.pathname || '')) {
                return Promise.reject(error);
            }
            if(router?.currentRoute.value?.name == 'login'){
                // Keep the original authorization request and login options in the URL.
                // The login page is already mounted, so no navigation is needed.
                return Promise.reject(error);
            }
            router?.push({ name: 'login', query: {redirect: getCleanLoginRedirect(router?.currentRoute.value.fullPath)}});
            return Promise.reject(error);
        }

        if (error?.response?.status == 429) { return; }
        if (error?.response?.status == 408) { return; }

        if (error?.config?.noAlert){
            return Promise.reject(error);
        }
        if (!error?.config?.dontalert && showRepoHtmlNotice(error)) {
            return Promise.reject(error);
        }
        if (!error?.config?.dontalert) {
            if (
                error.response &&
                !error.config.headers.cancelerror &&
                error.response?.data?.error
            ) {
                if(error?.response?.status == 503){
                    console.log(error.response.data.error)
                }else if(error?.response?.status == 500 && error?.config?.url=='/panel-api/v1/auth/login'){
                    
                }else{
                    Notification.error({title: 'Error',content: error.response.data.error,});
                }
            } else {
                let data = error?.response?.data;
                let str = data?.message;
                if (typeof data === 'string') {
                    str = data;
                } else {
                    str = data?.message;
                }
                if(error?.response?.status == 503){
                    console.log(str);
                }else{
                    if(str?.includes('please retry later')){
                        Notification.error({title: 'Error',content: '同步数据中, 稍后重试',});
                    }else if(/Please disable the disk \S+ and remove all replicas first/.test(str)){
                        Notification.error({title: 'Error',content: '删除失败！有分区正在使用，请先删除对应的分区后再删除节点！',});
                    }else if(str?.includes('remove all replicas first') || str?.includes('no other healthy replica available')){
                        Notification.error({title: 'Error',content: '删除失败！数据正在同步中，请稍后再试',});
                    }else if(str){
                        Notification.error({title: 'Error', content: str,});
                    }
                }
            }
        }

        return Promise.reject(error);
    }
);
