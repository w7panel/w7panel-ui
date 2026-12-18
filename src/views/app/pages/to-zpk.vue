<template>
    <default-layout>
    </default-layout>
</template>

<script>
import { groupPath } from '@/utils/appgroup';
import { k8sproxy } from '@/utils/api';
import defaultLayout from '@/components/default-layout.vue'
import { useNamespaceStore } from '@/store';
import axios from 'axios';
const ZPK_APPGROUP = 'w7-zpkv2';

export default {
    components: {
        defaultLayout,
    },
    data(){
        return {
            useNamespaceStore: '',
        }
    },
    created(){
        this.namespaceActive = useNamespaceStore().namespace;
        this.getZpk();
    },
    methods:{
        getZpk(){
            k8sproxy.get(groupPath(this.namespaceActive, ZPK_APPGROUP), {noAlert:true}).then(res=>{
                if(!res?.data?.metadata?.name){
                    this.$router.push('/app/store-install?path=https://zpk.w7.cc/zpk/respo/info/w7_zpkv2');
                    return;
                }
                // let url = res.data.items[0]?.spec?.frontendUrl;

                this.$router.push('/app/appgroup/'+res.data.metadata.name+'/micro2');
            }).catch(()=>{
                this.$router.push('/app/store-install?path=https://zpk.w7.cc/zpk/respo/info/w7_zpkv2');
            });
        },
    }
}
</script>

<style>

</style>
