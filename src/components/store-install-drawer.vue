<template>
    <div>
        <a-drawer :width="width" :visible="visible" :mask-closable="false"
            :closable="!saving" :esc-to-close="!saving" @cancel="closeDrawer()" @open="init()"
            unmountOnClose :footer="!!$slots.footer" :popup-container="$popupContainer">
            <template #title>{{ title || (installParams.mode === 'capture' ? '配置应用' : '安装应用') }}</template>
            <template v-if="$slots.footer" #footer><slot name="footer" :submit="submitCapture" /></template>
            <store-install
                v-if="zpkUrl"
                ref="installer" :validation="validation" :disabled="saving || disabled"
                @capture-change="$emit('capture-change', $event)"
                :is_component="true"
                :path_identifie="zpkUrl"
                :release_name="installParams.releaseName || installParams.releasename || ''"
                :start_params="installParams.startParams || installParams.start_params || {}"
                :install_params="installParams"
                @needInstall="needInstall"
                @installed="installed"
                @installedStatusSuccess="installedStatusSuccess"
                @configured="configured"
                @close="closeDrawer"
            />
            <slot v-else name="placeholder" />
        </a-drawer>
        
        <template v-for="(value,key) in idObj" :key="key">
            <install-drawer :show="value.show" :module_name="key" :dependency="value.dependency" @needInstall="needInstall" @installedStatusSuccess="value.callback" @close="value.show=false;"></install-drawer>
        </template>
    </div>
</template>

<script>
import storeInstall from '@/components/store-install.vue';
import installDrawer from '@/views/app/store/install-drawer.vue';

export default {
    props: {
        show: Boolean,
        title: String,
        width: { type: [Number, String], default: 1000 },
        validation: Map,
        saving: Boolean,
        disabled: Boolean,
        path: {
            type: String,
            default: '',
        },
        params: {
            type: Object,
            default: ()=>({}),
        },
    },
    data(){
        return {
            visible: false,
            zpkUrl: '',
            installParams: {},
            idObj: {},
        }
    },
    watch:{
        show: {
            immediate: true,
            handler(v){
                this.visible = v;
                if (v) this.init();
            },
        },
        path(){
            this.visible && this.init();
        },
        params: {
            deep: true,
            handler(){
                this.visible && this.init();
            },
        },
    },
    components: { storeInstall,installDrawer },
    methods: {
        init(){
            if(!this.visible){
                this.zpkUrl = '';
                this.installParams = {};
                return;
            }
            this.installParams = {...(this.params || {})};
            this.zpkUrl = this.normalizeInstallPath(this.path || this.installParams.path || this.installParams.repoUrl);
        },
        normalizeInstallPath(path){
            let value = String(path || '').trim();
            if(/^https?%3A%2F%2F/i.test(value)){
                try{
                    value = decodeURIComponent(value);
                }catch{}
            }
            return value;
        },
        submitCapture(){
            if (this.installParams.mode === 'capture' && !this.saving && !this.disabled) {
                return this.$refs.installer?.submitCapture();
            }
        },
        closeDrawer(){
            if (this.saving) return;
            if (!this.$slots.footer) this.visible = false;
            this.$emit('close');
        },
        installed(moduleName){
            this.$emit('installed',moduleName);
            // this.closeDrawer();
        },
        installedStatusSuccess(moduleName){
            this.$emit('installedStatusSuccess',moduleName);
        },
        configured(result){
            this.$emit('configured',result);
        },
        needInstall(dependency, callback){
            dependency = typeof dependency === 'string' ? {identifie:dependency, name:dependency} : dependency;
            const key = dependency.releaseName || dependency.identifie || dependency.name;
            this.idObj[key] = {
                show: false,
                callback: callback,
                dependency,
            }
            this.$nextTick(()=>{
                this.idObj[key].show = true;
            });
        },
    },

}
</script>

<style>

</style>
