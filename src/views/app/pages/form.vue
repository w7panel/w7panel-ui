<template>
    <div class="padding-20">
        <div class="page-title df ai-c">{{ $route.params.id ? '修改应用' : '添加应用' }}</div>
        <div class="bg-white padding-20 df">
            <div class="editor">
                <app-form ref="editor" :key="[editorProps.resourceNamespace, editorProps.kind, editorProps.id].join('/')" v-bind="editorProps" />
                <a-button class="mt-20" type="primary" :loading="saving"
                    :disabled="!editor?.data?.spec || (!!editorProps.id && !editor.editBaseline)"
                    @click="submit">提交</a-button>
            </div>
            <yaml-view ref="preview" class="ml-30 preview" :data="yamlData" />
        </div>
    </div>
</template>

<script>
import { shallowRef } from 'vue';
import { useNamespaceStore } from '@/store';
import AppForm from '@/components/app-form.vue';
import YamlView from '@/components/yaml-view.vue';

export default {
    components: { AppForm, YamlView },
    props: ['data'],
    setup() {
        return { editor: shallowRef(), preview: shallowRef() };
    },
    data() {
        return { saving: false };
    },
    computed: {
        editorProps() {
            const { group, kind, id } = this.$route.params;
            return {
                id, groupname: group,
                kind: this.data?.kind ? this.data.kind.toLowerCase() + 's' : kind || 'deployments',
                resourceNamespace: this.data?.metadata?.namespace || useNamespaceStore().namespace,
                parent: false,
                afterName: '',
            };
        },
        yamlData() {
            return this.preview?.show && this.editor?.data?.spec ? this.editor.buildFormData() : {};
        },
    },
    methods: {
        async submit() {
            if (this.saving) return;
            const { groupname, resourceNamespace } = this.editorProps;
            const editor = this.editor;
            const kind = editor.form.kind;
            this.saving = true;
            try {
                const saved = await editor.submit();
                if (!saved?.metadata?.name || this.editor !== editor) return;
                return this.$router.push(groupname ? {
                    name: 'app-detail-detail',
                    params: { group: groupname, kind, id: saved.metadata.name },
                    query: { resourceNamespace },
                } : { name: 'app-apps' });
            } finally {
                this.saving = false;
            }
        },
    },
};
</script>

<style scoped>
.editor { flex: 1; min-width: 0; overflow-x: auto; }
.preview { max-height: calc(100vh - 180px); overflow: auto; }
</style>
