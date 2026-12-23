<template>
 <div v-if="manager" :class="{'application-manager-notice':status && status.state!=='ready'}">
  <a-alert v-if="status && status.state!=='ready'" type="warning">
   {{status.message}}
   <a-space style="margin-left:12px">
    <a-button v-if="status.state==='missing' && isFounder && manager.addonUrl" type="primary" size="small" @click="installVisible=true">安装配套应用</a-button>
    <a-button size="small" :loading="checking" @click="check">重新检测</a-button>
   </a-space>
  </a-alert>
  <store-install-drawer v-if="manager.addonUrl" :show="installVisible" :path="manager.addonUrl" :params="installParams" @close="installVisible=false;check()" @installed-status-success="check" />
 </div>
</template>
<script>
import {k8sproxy} from '@/utils/api'
import {helmReleaseName} from '@/utils/appgroup'
import {getK8sinfo} from '@/utils/auth'
import {checkApplicationManager} from '@/utils/application-manager.js'
import StoreInstallDrawer from '@/components/store-install-drawer.vue'
export default {
 components:{StoreInstallDrawer},
 props:{manager:Object},
 emits:['checked'],
 data(){return{status:null,checking:false,installVisible:false,request:0}},
 computed:{
  isFounder(){return getK8sinfo()?.['w7.cc/role']==='founder'},
  installParams(){
   const namespace=this.manager?.namespace || 'default'
   const groupName=this.manager?.appgroup || ''
   const releaseName=helmReleaseName(namespace,groupName)
   return {namespace,releaseName}
  },
 },
 watch:{manager:{deep:true,immediate:true,handler(){this.installVisible=false;this.check()}}},
 beforeUnmount(){this.request++},
 methods:{
  async check(){const request=++this.request;this.status=null;this.$emit('checked',null);this.checking=false;if(!this.manager)return;this.checking=true;try{const status=await checkApplicationManager(k8sproxy,this.manager);if(request===this.request){this.status=status;this.$emit('checked',status)}}finally{if(request===this.request)this.checking=false}},
 },
}
</script>
<style scoped>.application-manager-notice{margin:16px 20px;flex-shrink:0}</style>
