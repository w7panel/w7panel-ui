<template>
  <div class="oidc-callback">{{ loginError || '正在完成 OIDC 登录…' }}</div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { panelApi } from '@/utils/api';
import { continueAuthorization } from '@/utils/login-continuation';
import { setRefreshToken, setToken } from '@/utils/auth';
import useK3kinfo from '@/hooks/k3k-info';

const loginError = ref('');
const route = useRoute();
const router = useRouter();

onMounted(async () => {
  const ckmHandoff = route.path === '/login/ckm/callback';
  if (ckmHandoff) {
    const ticket = new URLSearchParams(window.location.hash.slice(1)).get('ticket') || '';
    window.history.replaceState(window.history.state, '', window.location.pathname);
    if (!ticket) {
      loginError.value = '登录凭据缺失，请从 CKM 的“登录面板”入口重试';
      return;
    }
    try {
      const response = await panelApi.post('/auth/ckm-handoff', { ticket }, { noTokenRequired: true });
      const data = response.data?.data || response.data || {};
      if (!data.token) throw new Error('子面板未返回登录凭据');
      setToken(data.token);
      if (data.refreshToken) setRefreshToken(data.refreshToken);
      const { data: k3kInfo = {} } = await useK3kinfo().catch(() => ({ data: {} }));
      await router.replace({ path: k3kInfo?.['w7.cc/role'] === 'normal' ? '/appgroup/w7panel-ckm-root/micro' : '/cluster/panel' });
    } catch (err: any) {
      loginError.value = err?.response?.data?.error || err?.message || '登录失败，请从 CKM 重试';
    }
    return;
  }
  const error = String(route.query.error || '');
  const errorDescription = String(route.query.error_description || error);
  if (error) {
    loginError.value = errorDescription;
    return;
  }

  try {
    const response = await panelApi.post('/auth/oidc/callback', {
      code: String(route.query.code || ''),
      state: String(route.query.state || ''),
      // shortcut: 218 的浏览器网络路径会卡住约 388 字节的 POST，网关问题修复后移除。
      padding: 'x'.repeat(512),
    });
    const data = response.data?.data || response.data || {};
    if (!data.token) throw new Error('OIDC 登录未返回 Panel Token');
    setToken(data.token);
    if (data.refreshToken) setRefreshToken(data.refreshToken);
    if(await continueAuthorization(data.authRequestID, panelApi, url => { window.location.href = url; })) return;
    const { data: k3kInfo = {} } = await useK3kinfo().catch(() => ({ data: {} }));
    router.replace({
      path: k3kInfo?.['w7.cc/role'] === 'normal'
        ? '/appgroup/w7panel-ckm-root/micro'
        : '/cluster/panel',
    });
  } catch (err: any) {
    loginError.value = err?.response?.data?.error || err?.message || '登录或授权失败，请从原应用重新登录';
  }
});
</script>

<style scoped>
.oidc-callback { display:flex; min-height:100vh; align-items:center; justify-content:center; color:var(--color-text-2); }
</style>
