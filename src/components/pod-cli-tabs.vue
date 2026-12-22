<template>
    <a-tabs
        type="card-gutter"
        class="pod-cli-tabs"
        v-model:active-key="activeIndex"
        :editable="true"
        @add="handleAdd"
        @delete="handleDelete"
        show-add-button
        auto-switch
        justify
    >
        <a-tab-pane v-for="(item, index) of tabs" :key="item.key" :title="item.name" :closable="index!==0">
            <web-shell
                :ref="(el) => setShellRef(item.key, el)"
                :show="item.key===activeIndex"
                :keep-alive-on-hide="true"
                :type="type"
                :ip="ip"
                :pod="pod"
                :origin="origin"
                :namespace="namespace"
                :containerName="containerName"
                :defaultCommand="defaultCommand"
                @opened="$emit('opened')"
            ></web-shell>
        </a-tab-pane>
    </a-tabs>
</template>

<script>
import webShell from './web-shell.vue';

export default {
    props: ['ip', 'type', 'pod', 'origin', 'namespace', 'containerName', 'defaultCommand'],
    emits: ['opened'],
    components: { webShell },
    data() {
        return { activeIndex: '1', tabs: [{ key: '1', name: '终端命令 1' }], id: 2, shellRefs: {} };
    },
    methods: {
        setShellRef(key, el){
            if (el) {
                this.shellRefs[key] = el;
                return;
            }
            delete this.shellRefs[key];
        },
        closeShellByKey(key){
            const shell = this.shellRefs[key];
            if (shell && typeof shell.closeSocketGracefully === 'function') {
                shell.closeSocketGracefully();
            }
            delete this.shellRefs[key];
        },
        handleAdd(){
            this.tabs.push({
                key: String(this.id),
                name: '终端命令 ' + this.id,
            });
            this.id ++;
            this.activeIndex = this.tabs[this.tabs.length-1].key;
        },
        handleDelete(key){
            this.closeShellByKey(key);
            const index = this.tabs.findIndex(i => i.key === key);
            if (index < 0) return;
            const fallback = this.tabs.find(i => i.key !== key);
            this.tabs.splice(index, 1);
            if (fallback) {
                this.activeIndex = fallback.key;
            }
        },
    },
}
</script>

<style scoped>
.pod-cli-tabs { height: 100%; }
.pod-cli-tabs :deep(.arco-tabs-content) { flex: 1; min-height: 0; }
.pod-cli-tabs :deep(.arco-tabs-content-list),
.pod-cli-tabs :deep(.arco-tabs-pane) { height: 100%; }
</style>
