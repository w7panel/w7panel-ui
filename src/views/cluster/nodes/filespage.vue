<template>
    <div class="node-files-page padding-20 df df-c">
        <Breadcrumb :routes="routes" />
        <div class="node-files-content bg-white fc">
            <file-component :is_component="true" origin="nodes" :ip="$route.query.ip" />
        </div>
    </div>
</template>

<script>
import fileComponent from '@/views/app/pages/files.vue'
export default {
    data(){
        return {
            
            routes: [
                {name:'root'},
                {
                    name: "cluster",
                    label: "集群管理",
                },
                {
                    name: "cluster-nodes",
                    label: "节点管理",
                },
                {
                    name: "cluster-nodes-files",
                    label: "文件管理",
                },
            ],
        }
    },
    components: {
        fileComponent
    }
}
</script>

<style scoped>
.node-files-page { height: 100%; }
.node-files-content { min-height: 0; }
</style>
