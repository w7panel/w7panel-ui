<template>
    <div>
        <div v-if="!lockedContainer && containers.length > 1" class="padding-20 df ai-c">
            <span class="mr-10">容器</span>
            <a-select :model-value="selectedContainer || containers[0]" :disabled="confirmingSwitch" aria-label="容器"
                size="small" style="width: 220px" @change="switchContainer">
                <a-option v-for="name in containers" :key="name" :value="name">{{ name }}</a-option>
            </a-select>
        </div>
        <app-files ref="files" :key="sessionKey" v-bind="$attrs" :data="data"
            :target-container="lockedContainer || selectedContainer" @workload-ready="loadedWorkload = $event" />
    </div>
</template>

<script>
import AppFiles from './files.vue';

function routeContainer({query}) {
    for (const value of [query.containerName, query.container].flat()) {
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return '';
}

export default {
    inheritAttrs: false,
    components: { AppFiles },
    props: ['data'],
    data() {
        return { selectedContainer: '', loadedWorkload: null, confirmingSwitch: false };
    },
    computed: {
        lockedContainer() {
            return routeContainer(this.$route);
        },
        containers() {
            return (this.data || this.loadedWorkload)?.spec?.template?.spec?.containers
                ?.map(container => container.name).filter(Boolean) || [];
        },
        workloadKey() {
            return JSON.stringify([this.$route.path, this.$route.query.namespace]);
        },
        sessionKey() {
            return JSON.stringify([this.workloadKey, this.$route.query.ip,
                this.lockedContainer || this.selectedContainer]);
        },
    },
    watch: {
        workloadKey() {
            this.selectedContainer = '';
            this.loadedWorkload = null;
        },
        lockedContainer() {
            this.selectedContainer = '';
        },
    },
    beforeRouteUpdate(to, from) {
        if (to.path === from.path && routeContainer(to) !== routeContainer(from)) {
            return this.confirmContainerSwitch();
        }
    },
    methods: {
        async switchContainer(name) {
            if (this.lockedContainer || !this.containers.includes(name)
                || name === (this.selectedContainer || this.containers[0])) return;
            const session = this.sessionKey;
            if (await this.confirmContainerSwitch() && session === this.sessionKey) {
                this.selectedContainer = name;
            }
        },
        async confirmContainerSwitch() {
            if (this.confirmingSwitch) return false;
            const files = this.$refs.files;
            if (files?.savingFile || files?.upload.uploading) {
                this.$message.warning('请等待文件保存或上传完成，再切换容器');
                return false;
            }
            if (files?.fileCatch.length || files?.mfEdit) {
                this.$message.warning('请先使待生效的永久文件生效，再切换容器');
                return false;
            }
            if (!files?.file.openTabs.some(tab => tab.modified)) return true;
            this.confirmingSwitch = true;
            return new Promise(resolve => {
                this.$modal.confirm({
                    title: '切换容器',
                    content: '编辑器中有未保存的修改，确定要放弃修改并切换容器吗？',
                    okText: '放弃并切换',
                    cancelText: '继续编辑',
                    maskClosable: false,
                    closable: false,
                    onOk: () => resolve(true),
                    onCancel: () => resolve(false),
                });
            }).finally(() => { this.confirmingSwitch = false; });
        },
    },
};
</script>
