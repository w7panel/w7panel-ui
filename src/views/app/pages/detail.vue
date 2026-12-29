<template>
    <div>
        <detail-content :data="data" :group="groupIdentity?.resource" :can-edit="canEdit" @refresh="$emit('refresh')">
            <template #actions>
                <a-space v-if="canEdit || debug" :size="12" class="mb-20">
                    <a-button v-if="canEdit" type="primary" @click="$emit('editApp')"><template #icon><icon-edit /></template>修改</a-button>
                    <a-button v-if="debug" @click="showYAML=true" type="outline">YAML详情</a-button>
                </a-space>
            </template>
        </detail-content>
        <a-drawer :width="800" :visible="showYAML" @cancel="showYAML=false" unmountOnClose :footer="false">
            <template #title>YAML详情</template>
            <detail-yaml v-if="debug" :data="data" @refresh="$emit('refresh')" />
        </a-drawer>
    </div>
</template>

<script setup>
import { ref } from 'vue';
import DetailContent from './detail-content.vue';
import DetailYaml from './detail-yaml.vue';
import { getUserInfo, getPermission } from '@/utils/auth';

defineProps(['data', 'title', 'groupIdentity']);
defineEmits(['editApp', 'refresh']);
const debug = getUserInfo()?.['w7.cc/debug'] === 'true';
const canEdit = getPermission()?.includes('app/apps/edit');
const showYAML = ref(false);
</script>
