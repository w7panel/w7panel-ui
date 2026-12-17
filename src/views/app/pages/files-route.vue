<template>
    <div>
        <app-files ref="files" :key="sessionKey" v-bind="$attrs" :data="data"
            :target-container="lockedContainer || selectedContainer"
            :target-pod="selectedPod?.name" :target-pod-uid="selectedPod?.uid"
            @workload-ready="loadedWorkload = $event" @instances-ready="setInstances">
            <template #targets="{ initializing }">
                <div v-if="instances.length > 1 || (instances.length && selectedPod && !currentPod)"
                    class="file-target-select file-pod-select">
                    <span>容器实例</span>
                    <a-select :model-value="currentPod?.name" aria-label="容器实例" placeholder="请选择容器实例"
                        size="small" :disabled="initializing || confirmingSwitch" @change="switchPod">
                        <a-option v-for="pod in instances" :key="pod.name" :value="pod.name">{{ pod.name }}</a-option>
                    </a-select>
                </div>
                <div v-if="!lockedContainer && containers.length > 1" class="file-target-select">
                    <span>容器</span>
                    <a-select :model-value="selectedContainer || containers[0]"
                        :disabled="(initializing && !currentPod) || confirmingSwitch" aria-label="容器"
                        size="small" @change="switchContainer">
                        <a-option v-for="name in containers" :key="name" :value="name">{{ name }}</a-option>
                    </a-select>
                </div>
            </template>
        </app-files>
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
        return { selectedContainer: '', loadedWorkload: null, confirmingSwitch: false,
            instances: [], currentPod: null, selectedPod: null };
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
                this.lockedContainer || this.selectedContainer, this.selectedPod]);
        },
    },
    watch: {
        sessionKey() {
            this.instances = [];
            this.currentPod = null;
        },
        '$route.query.ip'() {
            this.selectedPod = null;
        },
        workloadKey() {
            this.selectedContainer = '';
            this.selectedPod = null;
            this.loadedWorkload = null;
        },
        lockedContainer() {
            this.selectedContainer = '';
            this.selectedPod = null;
        },
    },
    beforeRouteUpdate(to, from) {
        if (to.path === from.path && routeContainer(to) !== routeContainer(from)) {
            return this.confirmTargetSwitch('容器');
        }
    },
    methods: {
        setInstances({ pods, current }) {
            this.instances = pods;
            this.currentPod = current;
        },
        async switchPod(name) {
            const pod = this.instances.find(item => item.name === name);
            if (!pod || name === this.currentPod?.name) return;
            const session = this.sessionKey;
            if (await this.confirmTargetSwitch('实例') && session === this.sessionKey) {
                this.selectedPod = pod;
            }
        },
        async switchContainer(name) {
            if (this.lockedContainer || !this.containers.includes(name)
                || name === (this.selectedContainer || this.containers[0])) return;
            const session = this.sessionKey;
            if (await this.confirmTargetSwitch('容器') && session === this.sessionKey) {
                this.selectedPod = this.currentPod || this.selectedPod;
                this.selectedContainer = name;
            }
        },
        async confirmTargetSwitch(target) {
            if (this.confirmingSwitch) return false;
            const files = this.$refs.files;
            if (files?.savingFile || files?.upload.uploading) {
                this.$message.warning(`请等待文件保存或上传完成，再切换${target}`);
                return false;
            }
            if (files?.fileCatch.length || files?.mfEdit) {
                this.$message.warning(`请先使待生效的永久文件生效，再切换${target}`);
                return false;
            }
            if (!files?.file.openTabs.some(tab => tab.modified)) return true;
            this.confirmingSwitch = true;
            return new Promise(resolve => {
                this.$modal.confirm({
                    title: `切换${target}`,
                    content: `编辑器中有未保存的修改，确定要放弃修改并切换${target}吗？`,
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

<style scoped>
.file-target-select { display: flex; align-items: center; gap: 8px; width: 220px; max-width: 100%; }
.file-pod-select { width: 320px; }
.file-target-select > span { flex: none; }
.file-target-select :deep(.arco-select) { min-width: 0; }
</style>
