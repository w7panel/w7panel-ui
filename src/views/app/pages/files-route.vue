<template>
    <div class="files-route">
        <app-files ref="files" :key="sessionKey" v-bind="$attrs" :data="data"
            :target-container="lockedContainer || selectedContainer"
            :target-pod="selectedPod" :target-pod-uid="$route.query.filePodUid || undefined"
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

function sameQueryValue(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}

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
        return { loadedWorkload: null, confirmingSwitch: false, instances: [], currentPod: null };
    },
    computed: {
        lockedContainer() {
            return routeContainer(this.$route);
        },
        selectedContainer() {
            return this.$route.query.fileContainer || '';
        },
        selectedPod() {
            return this.$route.query.filePod || '';
        },
        containers() {
            return (this.data || this.loadedWorkload)?.spec?.template?.spec?.containers
                ?.map(container => container.name).filter(Boolean) || [];
        },
        workloadKey() {
            return JSON.stringify([this.$route.path, this.$route.query.namespace, this.$route.query.resourceNamespace]);
        },
        sessionKey() {
            return JSON.stringify([this.workloadKey, this.$route.query.ip,
                this.lockedContainer || this.selectedContainer, this.selectedPod, this.$route.query.filePodUid]);
        },
    },
    watch: {
        sessionKey() {
            this.instances = [];
            this.currentPod = null;
        },
        workloadKey() {
            this.loadedWorkload = null;
        },
    },
    beforeRouteUpdate(to, from) {
        if (to.path !== from.path || !sameQueryValue(to.query.namespace, from.query.namespace)
            || !sameQueryValue(to.query.resourceNamespace, from.query.resourceNamespace)) return;
        const lock = routeContainer(to);
        if (lock !== routeContainer(from) || (!lock && !sameQueryValue(to.query.fileContainer, from.query.fileContainer))) {
            return this.confirmTargetSwitch('容器');
        }
        if (!sameQueryValue(to.query.filePod, from.query.filePod)
            || !sameQueryValue(to.query.filePodUid, from.query.filePodUid)) {
            return this.confirmTargetSwitch('实例');
        }
    },
    methods: {
        setInstances({ pods, current }) {
            this.instances = pods;
            this.currentPod = current;
        },
        switchPod(name) {
            const pod = this.instances.find(item => item.name === name);
            if (!pod || name === this.currentPod?.name) return;
            return this.$router.replace({
                query: { ...this.$route.query, filePod: pod.name, filePodUid: pod.uid },
                hash: this.$route.hash,
            });
        },
        switchContainer(name) {
            if (this.lockedContainer || !this.containers.includes(name)
                || name === (this.selectedContainer || this.containers[0])) return;
            const pod = this.currentPod;
            const query = { ...this.$route.query, fileContainer: name };
            if (pod) {
                query.filePod = pod.name;
                query.filePodUid = pod.uid;
            }
            return this.$router.replace({ query, hash: this.$route.hash });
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
.files-route { height: 100%; }
.file-target-select { display: flex; align-items: center; gap: 8px; width: 220px; max-width: 100%; }
.file-pod-select { width: 320px; }
.file-target-select > span { flex: none; }
.file-target-select :deep(.arco-select) { min-width: 0; }
</style>
