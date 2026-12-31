<template>
    <div>
        <detail-content :data="data" :group-identity="groupIdentity" :can-edit="canEdit" @refresh="$emit('refresh')">
            <template #actions>
                <a-space v-if="canEdit || debug" :size="12" class="mb-20">
                    <a-button v-if="canEdit" type="primary" @click="$emit('editApp')"><template #icon><icon-edit /></template>修改</a-button>
                    <a-button v-if="debug" @click="showYAML=true" type="outline">YAML详情</a-button>
                </a-space>
            </template>
        </detail-content>
        <detail-yaml v-if="debug && showYAML" :data="data" @close="showYAML=false" @refresh="$emit('refresh')" />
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
