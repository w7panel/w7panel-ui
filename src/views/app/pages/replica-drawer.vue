<template>
    <a-drawer visible width="min(800px, 96vw)" :title="app.metadata.name + ' · 实例副本数'"
        :mask-closable="false" :closable="!saving" :esc-to-close="!saving" :cancel-button-props="{disabled: saving}"
        :ok-button-props="{disabled: loading}" :on-before-ok="submitReplicas" @cancel="$emit('close')">
        <a-alert v-if="warning" type="warning" class="mb-20">{{ warning }}</a-alert>
        <a-spin v-if="loading" />
        <a-form v-else :model="form" :disabled="saving" auto-label-width>
            <a-form-item label="当前实例数量">{{app.spec.replicas}}</a-form-item>
            <a-form-item label="实例数量">
                <div style="width:100%;">
                    <div class="df ai-c">
                        <a-radio-group v-model="form.isAuto">
                            <a-radio :value="false">手动调节</a-radio>
                            <a-radio :value="true" :disabled="!!warning">自动调节</a-radio>
                        </a-radio-group>
                    </div>
                    <div class="c-99">
                        <span v-if="form.isAuto">满足任一设定条件，则自动调节实例（pod）数目</span>
                        <span v-else>直接设定实例数量</span>
                    </div>
                    <div v-if="form.isAuto" class="mt-20 padding-20" style="background:var(--color-neutral-1);">
                        <div v-if="otherMetrics.length" class="mb-10 c-99">保存时将保留其他 {{ otherMetrics.length }} 项触发策略。</div>
                        <div class="df">
                            <span>触发策略</span>
                            <div class="df df-c fc ml-10">
                                <div v-for="(item,index) in form.list" :key="index" class="df" style="margin-bottom:10px;">
                                    <a-select v-model="item.name">
                                        <a-option label="cpu" value="cpu"></a-option>
                                        <a-option label="内存" value="memory"></a-option>
                                    </a-select>
                                    <a-select v-model="item.type" class="ml-10">
                                        <a-option :label="{cpu:'cpu',memory:'内存'}[item.name]+'使用率'" value="Utilization"></a-option>
                                        <a-option :label="{cpu:'cpu',memory:'内存'}[item.name]+'使用量'" value="AverageValue"></a-option>
                                    </a-select>
                                    <a-input v-model="item.value" placeholder="请输入" class="ml-10">
                                        <template #append>
                                            <span v-if="item.type=='Utilization'">%</span>
                                            <span v-else-if="item.name=='cpu'">毫核</span>
                                            <span v-else-if="item.name=='memory'">Mi</span>
                                        </template>
                                    </a-input>
                                    <icon-close :size="20" class="mt-6 cursor ml-10 c-99 df-s0" @click="form.list.splice(index,1)"></icon-close>
                                </div>
                                <a-button type="outline" @click="form.list.push({name:'cpu',type:'Utilization',value:''})">添加</a-button>
                            </div>
                        </div>
                        <div class="mt-20 df">
                            <span>实例范围</span>
                            <div class="df ml-10">
                                <a-input v-model="form.min" type="number" style="width:150px;" />
                                <span style="margin:0 10px;">~</span>
                                <a-input v-model="form.max" type="number" style="width:150px;" />
                            </div>
                        </div>
                    </div>
                    <template v-else>
                        <a-input-number v-model="form.replicas" :min="0" :precision="0" placeholder="请输入实例数量" mode="button" class="mt-20" style="width:200px;" />
                        <div v-if="getSchedulingGroup(app, app.metadata.namespace)" class="mt-10 c-99">
                            提交当前实例数量可取消排队中的扩容。
                        </div>
                    </template>
                </div>
            </a-form-item>
        </a-form>
    </a-drawer>
</template>

<script>
import { k8sproxy } from '@/utils/api';
import { getSchedulingGroup, resolveManualReplicaPatch } from '@/utils/appgroup';
import { quantity, patchWorkload } from '@/utils/app-overview.mjs';

const metricUnit = name => name === 'cpu' ? 'm' : 'Mi';

export default {
    props: { app: { type: Object, required: true } },
    emits: ['close', 'saved'],
    data() {
        return {
            loading: true, saving: false, warning: '', hpa: null, otherMetrics: [],
            form: { replicas: this.app.spec.replicas ?? 1, isAuto: false, min: '1', max: '10', list: [] },
        };
    },
    computed: {
        hpaCollection() {
            return '/apis/autoscaling/v2/namespaces/' + encodeURIComponent(this.app.metadata.namespace) + '/horizontalpodautoscalers';
        },
        hpaPath() { return this.hpaCollection + '/' + encodeURIComponent(this.app.metadata.name); },
    },
    async created() {
        try {
            const { data } = await k8sproxy.get(this.hpaPath, { noAlert: true });
            const target = data.spec.scaleTargetRef;
            if (target.kind !== this.app.kind || target.name !== this.app.metadata.name
                || (target.apiVersion && !target.apiVersion.startsWith('apps/'))) {
                this.warning = '同名自动调节策略属于其他工作负载，仅可手动调节。';
                return;
            }
            this.hpa = data.metadata;
            this.form.isAuto = true;
            this.form.min = String(data.spec.minReplicas ?? 1);
            this.form.max = String(data.spec.maxReplicas ?? 10);
            const metrics = data.spec.metrics || [];
            const editable = metric => metric.type === 'Resource' && ['cpu', 'memory'].includes(metric.resource?.name)
                && ['Utilization', 'AverageValue'].includes(metric.resource.target?.type);
            this.otherMetrics = metrics.filter(metric => !editable(metric));
            this.form.list = metrics.filter(editable).map(({ resource }) => {
                const { name, target } = resource;
                const value = target.type === 'Utilization' ? target.averageUtilization
                    : Number((quantity(target.averageValue) / quantity('1' + metricUnit(name))).toPrecision(12));
                return { name, type: target.type, value: String(value) };
            });
        } catch (error) {
            if (error.response?.status !== 404) {
                this.warning = '未能读取自动调节策略，手动设置的实例数量可能会被自动调节覆盖。';
            }
        } finally {
            this.loading = false;
        }
    },
    methods: {
        getSchedulingGroup,
        async saveManual() {
            const { replicas } = this.form;
            if (!Number.isInteger(replicas) || replicas < 0) throw new Error('请输入非负整数');
            const { metadata, kind } = this.app;
            const path = '/apis/apps/v1/namespaces/' + encodeURIComponent(metadata.namespace)
                + '/' + kind.toLowerCase() + 's/' + encodeURIComponent(metadata.name);
            const patch = await resolveManualReplicaPatch(k8sproxy, this.app, replicas);
            await patchWorkload(k8sproxy, { app: this.app, path }, patch);
            if (this.hpa) {
                try {
                    await k8sproxy.delete(this.hpaPath, {
                        noAlert: true, data: { apiVersion: 'v1', kind: 'DeleteOptions', preconditions: { uid: this.hpa.uid } },
                    });
                } catch (error) {
                    if (error.response?.status !== 404) return '副本数量已提交，但自动调节策略未删除，实例数量可能发生变化。';
                }
            }
        },
        async saveAuto() {
            const name = this.app.metadata.name;
            const metrics = this.form.list.filter(item => item.value).map(({ name, type, value }) => ({
                type: 'Resource',
                resource: { name, target: type === 'Utilization' ? { type, averageUtilization: Number(value) }
                    : { type, averageValue: value + metricUnit(name) } },
            }));
            const data = {
                apiVersion: 'autoscaling/v2', kind: 'HorizontalPodAutoscaler',
                metadata: { name, uid: this.hpa?.uid, resourceVersion: this.hpa?.resourceVersion },
                spec: {
                    scaleTargetRef: { apiVersion: 'apps/v1', kind: this.app.kind, name },
                    minReplicas: Number(this.form.min), maxReplicas: Number(this.form.max), metrics: [...metrics, ...this.otherMetrics],
                },
            };
            if (!this.hpa) return k8sproxy.post(this.hpaCollection, data, { noAlert: true });
            return k8sproxy.patch(this.hpaPath, data, {
                noAlert: true, headers: { 'Content-Type': 'application/strategic-merge-patch+json' },
            });
        },
        async submitReplicas() {
            if (this.loading || this.saving || (this.form.isAuto && this.warning)) return false;
            this.saving = true;
            try {
                let warning;
                if (this.form.isAuto) await this.saveAuto();
                else warning = await this.saveManual();
                if (warning) this.$message.warning(warning);
                else this.$message.success('修改成功');
                this.$emit('close');
                this.$emit('saved');
                return true;
            } catch (error) {
                this.$message.error(error.response?.status === 409 ? '配置已变化，请刷新后重试'
                    : error.response?.data?.message || error.message || '修改副本数失败');
                return false;
            } finally {
                this.saving = false;
            }
        },
    },
};
</script>
