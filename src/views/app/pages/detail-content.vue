<template>
    <section class="detail-section">
        <slot name="actions" />
        <a-form :model="form" label-suffix="" auto-label-width label-align="left" class="overview">
            <div>
                <div class="form-title">基本信息</div>
                <a-form-item label="应用名称">{{ form.title || form.name }}</a-form-item>
                <a-form-item label="应用标识">{{ form.name }}</a-form-item>
                <a-form-item label="内网域名">
                    <span>{{localDomain}}</span>
                    <span class="c-blue cursor ml-10 nowrap" @click="onekeyCopy(localDomain)">复制</span>
                </a-form-item>
                <a-form-item v-if="form.headless" label="无头服务域名">
                    <div class="df ai-c" style="flex:1;">
                        <a-select v-model="podValue" style="flex:0;">
                            <a-option v-for="item in podList" :key="item.name" :label="item.name" :value="item.name"></a-option>
                        </a-select>
                        <span>.{{form.name}}-headless.default.svc.cluster.local</span>
                        <span class="c-blue cursor ml-10 nowrap" @click="onekeyCopy(`${podValue}.${form.name}-headless.default.svc.cluster.local`)">复制</span>
                    </div>
                </a-form-item>
            </div>
            <div>
                <div class="form-title">全局设置</div>
                <a-form-item label="资源限制">
                    <div class="resource-summary pod-summary">
                        <span v-for="(item, index) in podResources" :key="item.label">
                            {{ item.label }} {{ item.text }}
                            <a-link v-if="index === podResources.length-1 && canEdit && group && data" class="ml-10"
                                aria-label="修改资源限制" @click="editPod=data">修改</a-link>
                        </span>
                    </div>
                </a-form-item>
                <a-form-item v-if="$route.params.kind!='daemonsets'" label="实例副本数">
                    <span>{{ form.replicas }}</span>
                    <span v-if="canEdit" class="c-blue cursor ml-10" @click="openChangeReplicas">修改</span>
                </a-form-item>
                <a-form-item label="更新方式">
                    <span>{{form.update.typeText}}</span>
                    <span v-if="canEdit" class="c-blue cursor ml-10" @click="form.update.openForm=true">修改</span>
                </a-form-item>
                <a-form-item label="调度策略">
                    <span class="scheduling-summary">{{ scheduling }}</span>
                    <span v-if="canEdit" class="c-blue cursor ml-10" @click="openScheduling">修改</span>
                </a-form-item>
            </div>
        </a-form>
    </section>

    <pod-resource-modal v-if="editPod && canEdit && group" :app="editPod" :group="group"
        @close="editPod=null" @saved="$emit('refresh')" />

    <detail-env :data="data" :group="group" :can-edit="canEdit" class="detail-section">
        <a-form :model="form" label-suffix="" auto-label-width label-align="left" class="detail-resources">
            <div class="form-title">数据卷（Volumes）</div>
            <app-form-volumes :data="data" :readonly="true"></app-form-volumes>

            <div class="form-title mt-20">容器（Containers）</div>
            <a-tabs :key="data?.metadata?.uid || data?.metadata?.name" auto-switch>
                <a-tab-pane v-for="(form, index) in ctnForms" :key="index" :title="form.name" style="padding:10px 16px 10px;">
                    <!-- --------pane start-------- -->

                    <a-form-item label="应用镜像">
                        <span>{{ form.image }}</span>
                        <span v-if="canEdit" class="c-blue cursor ml-10" @click="openAppImageForm(index)">修改</span>
                    </a-form-item>
                    <a-form-item label="镜像仓库">
                        <span>{{mirror[form.imagePullSecrets] || '无'}}</span>
                    </a-form-item>
                    <a-form-item label="镜像拉取策略">
                        <span>{{ imagePolicy[form.imagePullPolicy] || form.imagePullPolicy}}</span>
                    </a-form-item>
                    
                    <a-form-item label="挂载点">
                        <table class="com-table ftable mt-10" style="width:800px;"><tbody>
                            <tr class="thead">
                                <td>数据卷</td>
                                <td>目标路径</td>
                                <td>数据卷子路径</td>
                                <td>权限</td>
                            </tr>
                            <tr v-for="(item,index) in form.volumeMounts" :key="index" style="background:var(--color-neutral-1);">
                                <td>{{ item.name }}</td>
                                <td>{{ item.mountPath }}</td>
                                <td>{{ item.subPath }}</td>
                                <td>{{ item.readOnly?'只读':'读写' }}</td>
                            </tr>
                        </tbody></table>
                    </a-form-item>

                    <a-form-item label="资源限制">
                        <div class="resource-summary">
                            <span v-for="item in form.resources" :key="item.label">{{ item.label }} {{ item.text }}</span>
                            <template v-if="form.gpuEnabled">
                                <span>GPU数量 {{ form.gpuNumber }} 个</span>
                                <span>GPU算力 {{ form.gpuCompute }}%</span>
                                <span>GPU显存 {{ form.gpuVm }} MB</span>
                            </template>
                        </div>
                    </a-form-item>
                    <a-form-item label="环境变量">
                        <div class="df df-c">
                            <table class="com-table" style="width:800px;"><tbody>
                                <tr class="thead"><td>变量名</td><td>值</td><td>基数单位</td></tr>
                                <tr v-for="(item,index) in form.env" :key="index" style="background:var(--color-neutral-1);">
                                    <td>{{item.name}}</td>
                                    <td>{{item.value}}</td>
                                    <td>{{item.divisor||'-'}}</td>
                                </tr>
                                <tr v-if="!form.env || !form.env.length" style="background:var(--color-neutral-1);">
                                    <td colspan="3" class="txt-c c-99">暂无数据</td>
                                </tr>
                            </tbody></table>
                        </div>
                    </a-form-item>

                    <a-form-item label="环境变量来源">
                        <div class="df df-c">
                            <table class="com-table" style="width:800px;"><tbody>
                                <tr class="thead"><td>类型</td><td>资源名称</td><td>变量前缀</td><td>可选引用</td></tr>
                                <tr v-for="(item,index) in form.envFrom" :key="index" style="background:var(--color-neutral-1);">
                                    <td>{{item.type}}</td>
                                    <td>{{item.name}}</td>
                                    <td>{{item.prefix||'-'}}</td>
                                    <td>{{item.optional?'是':'否'}}</td>
                                </tr>
                                <tr v-if="!form.envFrom || !form.envFrom.length" style="background:var(--color-neutral-1);">
                                    <td colspan="4" class="txt-c c-99">暂无数据</td>
                                </tr>
                            </tbody></table>
                        </div>
                    </a-form-item>
                    
                    <a-form-item label="端口">
                        <div class="df df-c">
                            <table class="com-table" style="width:800px;"><tbody>
                                <tr class="thead"><td>端口</td><td>协议</td><td>主机端口</td></tr>
                                <tr v-for="(item,index) in form.ports" :key="index" style="background:var(--color-neutral-1);">
                                    <td>{{item.containerPort}}</td>
                                    <td>{{item.protocol}}</td>
                                    <td>{{item.hostPort||0}}</td>
                                </tr>
                                <tr v-if="!form.ports ||!form.ports.length" style="background:var(--color-neutral-1);">
                                    <td colspan="3" class="txt-c c-99">暂无数据</td>
                                </tr>
                            </tbody></table>
                        </div>
                    </a-form-item>

                    <a-form-item label="运行命令">
                        <div class="df df-c">
                            <div v-for="(item,index) in form.command" :key="index" style="padding:4px 0;">{{item}}</div>
                            <div v-if="!form.command ||!form.command.length"> 无 </div>
                        </div>
                    </a-form-item>

                    <a-form-item label="运行参数">
                        <div class="df df-c">
                            <div v-for="(item,index) in form.args" :key="index" style="padding:4px 0;">{{item}}</div>
                            <div v-if="!form.args ||!form.args.length"> 无 </div>
                        </div>
                    </a-form-item>

                    <a-form-item label="生命周期">
                        <div style="flex:1;">
                            <a-form-item label="启动后执行" style="margin-bottom:0;">{{ form.post_start }}</a-form-item>
                            <a-form-item label="结束前执行" style="margin-bottom:0;">{{ form.pre_stop }}</a-form-item>
                        </div>
                    </a-form-item>

                    <a-form-item label="容器健康检查">
                        <a-collapse v-if="form.healthProbeInit" class="health-collapse" v-model="collapse" style="width:600px;">
                            <a-collapse-item v-if="form.healthProbeInit.liveness_probe" header="存活检查" name="1">
                                <a-form-item label="检查方法" label-width="100px">{{ form.healthProbeInit.liveness_probe.type }}</a-form-item>
                                <div v-if="form.healthProbeInit.liveness_probe.type=='httpGet' && form.healthProbeInit.liveness_probe.httpGet">
                                    <a-form-item label="检查协议" label-width="100px">{{ form.healthProbeInit.liveness_probe.httpGet.scheme }}</a-form-item>
                                    <a-form-item label="host" label-width="100px">{{ form.healthProbeInit.liveness_probe.httpGet.host || '无' }}</a-form-item>
                                    <a-form-item label="检查端口" label-width="100px">{{ form.healthProbeInit.liveness_probe.httpGet.port }}</a-form-item>
                                    <a-form-item label="httpHeader" label-width="100px">
                                        <div>
                                            <div v-for="(item,index) in form.healthProbeInit.liveness_probe.httpGet.httpHeaders" :key="index">{{ item.name }} : {{ item.value }}</div>
                                            <div v-if="!form.healthProbeInit.liveness_probe.httpGet.httpHeaders || !form.healthProbeInit.liveness_probe.httpGet.httpHeaders.length">无</div>
                                        </div>
                                    </a-form-item>
                                    <a-form-item label="请求路径">{{ form.healthProbeInit.liveness_probe.httpGet.path }}</a-form-item>
                                </div>
                                <div v-if="form.healthProbeInit.liveness_probe.type=='tcpSocket' && form.healthProbeInit.liveness_probe.tcpSocket">
                                    <a-form-item label="host" label-width="100px">{{ form.healthProbeInit.liveness_probe.tcpSocket.host }}</a-form-item>
                                    <a-form-item label="检查端口" label-width="100px">{{ form.healthProbeInit.liveness_probe.tcpSocket.port }}</a-form-item>
                                </div>
                                <div v-if="form.healthProbeInit.liveness_probe.type=='exec' && form.healthProbeInit.liveness_probe.exec">
                                    <a-form-item label="执行命令" label-width="100px">
                                        <div>
                                            <div v-for="item in form.healthProbeInit.liveness_probe.exec.command" :key="item" class="commend">{{ item }}</div>
                                        </div>
                                    </a-form-item>
                                </div>
                                <a-form-item label="启动延时" label-width="100px">{{ form.healthProbeInit.liveness_probe.initialDelaySeconds || 0 }}秒</a-form-item>
                                <a-form-item label="响应超时" label-width="100px">{{ form.healthProbeInit.liveness_probe.timeoutSeconds || 0 }}秒</a-form-item>
                                <a-form-item label="间隔时间" label-width="100px">{{ form.healthProbeInit.liveness_probe.periodSeconds || 0 }}秒</a-form-item>
                                <a-form-item label="不健康阈值" label-width="100px">{{ form.healthProbeInit.liveness_probe.failureThreshold || 0 }}次</a-form-item>
                            </a-collapse-item>

                            <a-collapse-item v-if="form.healthProbeInit.readiness_probe" header="就绪检查" name="2">
                                <a-form-item label="检查方法" label-width="100px">{{ form.healthProbeInit.readiness_probe.type }}</a-form-item>
                                <div v-if="form.healthProbeInit.readiness_probe.type=='httpGet' && form.healthProbeInit.readiness_probe.httpGet">
                                    <a-form-item label="检查协议" label-width="100px">{{ form.healthProbeInit.readiness_probe.httpGet.scheme }}</a-form-item>
                                    <a-form-item label="host" label-width="100px">{{ form.healthProbeInit.readiness_probe.httpGet.host || '无' }}</a-form-item>
                                    <a-form-item label="检查端口" label-width="100px">{{ form.healthProbeInit.readiness_probe.httpGet.port }}</a-form-item>
                                    <a-form-item label="httpHeader" label-width="100px">
                                        <div>
                                            <div v-for="(item,index) in form.healthProbeInit.readiness_probe.httpGet.httpHeaders" :key="index">{{ item.name }} : {{ item.value }}</div>
                                            <div v-if="!form.healthProbeInit.readiness_probe.httpGet.httpHeaders || !form.healthProbeInit.readiness_probe.httpGet.httpHeaders.length">无</div>
                                        </div>
                                    </a-form-item>
                                    <a-form-item label="请求路径" label-width="100px">{{ form.healthProbeInit.readiness_probe.httpGet.path }}</a-form-item>
                                </div>
                                <div v-if="form.healthProbeInit.readiness_probe.type=='tcpSocket' && form.healthProbeInit.readiness_probe.tcpSocket">
                                    <a-form-item label="host" label-width="100px">{{ form.healthProbeInit.readiness_probe.tcpSocket.host }}</a-form-item>
                                    <a-form-item label="检查端口" label-width="100px">{{ form.healthProbeInit.readiness_probe.tcpSocket.port }}</a-form-item>
                                </div>
                                <div v-if="form.healthProbeInit.readiness_probe.type=='exec' && form.healthProbeInit.readiness_probe.exec">
                                    <a-form-item label="执行命令" label-width="100px">
                                        <div>
                                            <div v-for="item in form.healthProbeInit.readiness_probe.exec.command" :key="item" style="padding:6px; line-height:20px;">{{ item }}</div>
                                        </div>
                                    </a-form-item>
                                </div>
                                <a-form-item label="启动延时" label-width="100px">{{ form.healthProbeInit.readiness_probe.initialDelaySeconds || 0 }}秒</a-form-item>
                                <a-form-item label="响应超时" label-width="100px">{{ form.healthProbeInit.readiness_probe.timeoutSeconds || 0 }}秒</a-form-item>
                                <a-form-item label="间隔时间" label-width="100px">{{ form.healthProbeInit.readiness_probe.periodSeconds || 0 }}秒</a-form-item>
                                <a-form-item label="不健康阈值" label-width="100px">{{ form.healthProbeInit.readiness_probe.failureThreshold || 0 }}次</a-form-item>
                            </a-collapse-item>
                        </a-collapse>
                        <div v-else >无</div>
                    </a-form-item>

                    <a-form-item label="初始化容器">{{ form.isInitContainers?'是':'否' }}</a-form-item>

                    <a-form-item label="特权容器">{{form.privileged?'是':'否'}}</a-form-item>

                    <a-form-item label="容器权限细化">
                        <div class="mt-4">
                            <div class="df">
                                <div style="width:60px;padding:4px 0;">drop</div>
                                <div class="df df-c">
                                    <div v-for="(item,index) in form.capabilities_drop" :key="index" style="padding:4px 0;">{{item}}</div>
                                    <div v-if="!form.capabilities_drop ||!form.capabilities_drop.length" style="padding:4px 0;"> 无 </div>
                                </div>
                            </div>
                            <div class="df mt-20">
                                <div style="width:60px;padding:4px 0;">add</div>
                                <div class="df df-c">
                                    <div v-for="(item,index) in form.capabilities_add" :key="index" style="padding:4px 0;">{{item}}</div>
                                    <div v-if="!form.capabilities_add ||!form.capabilities_add.length" style="padding:4px 0;"> 无 </div>
                                </div>
                            </div>
                        </div>
                    </a-form-item>

                    <a-form-item label="挂载文件用户">{{ form.fsGroup || '-' }}</a-form-item>
                    
                    <a-form-item label="运行用户">
                        <span v-if="form.runAsNonRoot">非root运行</span>
                        <span v-if="form.allowPrivilegeEscalation">特权升级</span>
                        <span v-if="form.runAsUser" class="ml-10">用户id：{{form.runAsUser}}</span>
                        <span v-if="form.runAsGroup" class="ml-10">用户组id：{{form.runAsGroup}}</span>
                        <span v-if="!form.allowPrivilegeEscalation && !form.runAsUser && !form.runAsGroup">-</span>
                    </a-form-item>

                    <!-- ------pane end-------- -->
                </a-tab-pane>
            </a-tabs>
        </a-form>
    </detail-env>

    <div>
        <a-drawer v-if="scheduleDraft" visible title="调度策略" width="min(960px, 100vw)"
            :ok-loading="savingSchedule" :mask-closable="false" @ok="saveScheduling" @cancel="scheduleDraft = null">
            <a-form :model="scheduleDraft" auto-label-width label-align="left">
                <a-form-item label="调度节点">
                    <node-select :ns="scheduleDraft.source.spec.template.spec.affinity" @select="scheduleDraft.affinity = $event" />
                </a-form-item>
                <a-form-item label="容忍度">
                    <a-checkbox v-model="scheduleDraft.tolerate">容忍节点封锁</a-checkbox>
                </a-form-item>
            </a-form>
        </a-drawer>
        <a-drawer :width="700" :visible="form.update.openForm" title="更新方式" @ok="submitStrategy" @cancel="form.update.openForm=false;">
            <div>
                <a-form ref="updateform" :model="form.update" auto-label-width>
                    <a-form-item label="更新方式" :label-col-style="{flex:'0 0 68px!important'}">
                        <a-select v-model="form.update.type">
                            <a-option v-for="(value,key) in form.update.typeList" :key="key" :value="key">{{value}}</a-option>
                        </a-select>
                    </a-form-item>
                    <div v-if="form.update.type=='1'">
                        <a-form-item v-if="data.kind!='StatefulSet'" field="minReadySeconds" label="更新间隔" :label-col-style="{flex:'0 0 68px!important'}" :rules="[{required:true, message:'请输入更新间隔'}]">
                            <a-input v-model="form.update.minReadySeconds" type="number" placeholder="请输入">
                                <template #append>秒</template>
                            </a-input>
                        </a-form-item>
                        <a-form-item v-if="data.kind!='StatefulSet'" label="更新策略" :label-col-style="{flex:'0 0 68px!important'}">
                            <a-radio-group v-model="form.update.strategy">
                                <a-radio v-for="(value,key) in form.update.strategyList" :key="key" :value="key">{{value}}</a-radio>
                            </a-radio-group>
                        </a-form-item>
                        <a-form-item label="策略配置" :label-col-style="{flex:'0 0 68px!important'}">
                            <div v-if="data.kind!='StatefulSet'" style="flex:1;background:var(--color-neutral-1);padding:10px;padding-bottom:0;">
                                <a-form-item :label="form.update.strategy=='1'?'pods':'maxSurge'" v-if="form.update.strategy!='2'" field="maxSurge" :rules="[{required:true, message:'请输入正确的值'}]">
                                    <a-input v-model="form.update.maxSurge" placeholder="请输入"/>
                                    <template #extra>
                                        <span>{{form.update.strategy=='1'?'Pod将批量启动或停止':'允许超出所需规模最大的pod数量'}}</span>
                                    </template>
                                </a-form-item>
                                <a-form-item :label="form.update.strategy=='2'?'pods':'maxUnavailable'" v-if="form.update.strategy!='1'" field="maxUnavailable" :rules="[{required:true, message:'请输入正确的值'}]">
                                    <a-input v-model="form.update.maxUnavailable" placeholder="请输入" />
                                    <template #extra>
                                        <span>{{form.update.strategy=='2'?'Pod将批量启动或停止':'允许最大不可用的Pod数量'}}</span>
                                    </template>
                                </a-form-item>
                            </div>
                            <div v-else style="background:var(--color-neutral-1);padding:10px;padding-bottom:0;">
                                <a-form-item label="partition" field="partition" :rules="[{required:true, message:'请输入正确的值'}]">
                                    <a-input v-model="form.update.partition" placeholder="请输入" />
                                </a-form-item>
                            </div>
                        </a-form-item>
                    </div>
                    <!-- <a-form-item>
                        <a-button type="primary" @click="submitStrategy">确定</a-button>
                    </a-form-item> -->
                </a-form>
            </div>
        </a-drawer>
        <a-drawer :width="800" :visible="replicasForm.dialog" title="实例副本数" @ok="submitReplicas" @cancel="replicasForm.dialog=false;">
            <a-form :model="replicasForm" auto-label-width>
                <a-form-item label="当前实例数量">{{replicasForm.replicasNow}}</a-form-item>
                <a-form-item label="实例数量">
                    <div style="width:100%;">
                        <div class="df ai-c">
                            <a-radio-group v-model="replicasForm.isAuto">
                                <a-radio :value="false">手动调节</a-radio>
                                <a-radio :value="true">自动调节</a-radio>
                            </a-radio-group>
                        </div>
                        <div class="c-99">
                            <span v-if="replicasForm.isAuto">满足任一设定条件，则自动调节实例（pod）数目</span>
                            <span v-else>直接设定实例数量</span>
                        </div>
                        <div v-if="replicasForm.isAuto" class="mt-20 padding-20" style="background:var(--color-neutral-1);">
                            <div class="df">
                                <span>触发策略</span>
                                <div class="df df-c fc ml-10">
                                    <div v-for="(item,index) in replicasForm.list" :key="index" class="df" style="margin-bottom:10px;">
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
                                        <icon-close :size="20" class="mt-6 cursor ml-10 c-99 df-s0" @click="replicasForm.list.splice(index,1)"></icon-close>
                                    </div>
                                    <a-button type="outline" @click="replicasForm.list.push({name:'cpu',type:'Utilization',value:''})">添加</a-button>
                                </div>
                            </div>
                            <div class="mt-20 df">
                                <span>实例范围</span>
                                <div class="df ml-10">
                                    <a-input v-model="replicasForm.min" type="number" style="width:150px;" />
                                    <span style="margin:0 10px;">~</span>
                                    <a-input v-model="replicasForm.max" type="number" style="width:150px;" />
                                </div>
                            </div>
                        </div>
                        <template v-else>
                            <a-input-number v-model="replicasForm.replicas" :min="0" :precision="0" placeholder="请输入实例数量" mode="button" class="mt-20" style="width:200px;" />
                            <div v-if="getSchedulingGroup(data, namespaceActive, data?.kind || 'Deployment')" class="mt-10 c-99">
                                提交当前实例数量可取消排队中的扩容。
                            </div>
                        </template>
                    </div>
                </a-form-item>
            </a-form>
            
            <template #footer>
                <!-- <div v-if="userInfo['k3k.io/cluster-mode']=='shared'&&userInfo['w7.cc/user-mode']=='cluster'" class="df jc-e" style="margin-bottom:10px;">
                    <test-resource
                        :cpu="form.cpu+form.cpuDw"
                        :memory="form.memory"
                        :replica="replicasForm.isAuto? Math.max(replicasForm.max,replicasForm.min) : replicasForm.replicas"
                        :novisible="false"
                        @changeStatus="v=>{replicasForm.passed=v}"
                        @onlyshow="v=>{}"
                    ></test-resource>
                </div> -->
                
                <div class="df ai-c jc-e">
                    <a-button @click="replicasForm.dialog=false;">取消</a-button>
                    <a-button class="ml-20" type="primary" :loading="submitLoading" @click="submitReplicas">确定</a-button>
                </div>
            </template>
        </a-drawer>
        <a-drawer :width="700" :visible="appImageForm.show" title="应用镜像修改" @ok="submitAppImageForm" @cancel="appImageForm.show=false;">
            <a-form :model="appImageForm" auto-label-width>
                <a-form-item label="容器名称">
                    <span>{{appImageForm.containerName}}</span>
                </a-form-item>
                <a-form-item label="应用镜像">
                    <a-input v-model="appImageForm.image" @input="testImageForm" :spellcheck="false" placeholder="应用镜像" />
                </a-form-item>
                <a-form-item label="镜像仓库">
                    <a-select v-model="appImageForm.imagePullSecrets" :options="mirrorOptions" placeholder="请选择">
                        <template #label="{ data }">
                            <span>{{data?.label+(data.namespace?'/':'')+data.namespace}}</span>
                        </template>
                        <template #option="{data}">
                            <div class="df ai-c jc-b">
                                <span class="custom-label">{{ data.label+(data.namespace?'/':'')+data.namespace }}</span>
                            </div>
                        </template>
                    </a-select>
                </a-form-item>
                <a-form-item label="镜像拉取策略">
                    <a-select v-model="appImageForm.imagePullPolicy" placeholder="请选择">
                        <a-option v-for="(value,key) in imagePolicy" :key="key" :label="value" :value="key"></a-option>
                    </a-select>
                </a-form-item>
            </a-form>
        </a-drawer>
    </div>
</template>

<script>
import { k8sproxy } from '@/utils/api';
import DetailEnv from './detail-env.vue';
import PodResourceModal from './pod-resource-modal.vue';
import NodeSelect from '@/components/node/node-select.vue';
import { schedulingSummary, schedulingPatch, toleratesCordon } from '@/utils/workload-scheduling.mjs';
import { gpuForm, resourceForm, resourceSummary } from '@/utils/workload-resources.mjs';
import { getSchedulingGroup, resolveManualReplicaPatch } from '@/utils/appgroup';
import axios from 'axios'
import { useNamespaceStore } from '@/store';
import { getUserInfo } from '@/utils/auth';
import CryptoJS  from 'crypto-js';
// import testResource from '@/components/test-resource.vue';
import appFormVolumes from '@/components/app-form-volumes.vue';

export default {
    props: ['data', 'canEdit', 'group'],
    emits: ['refresh'],
    data(){
        return {
            accounts: [],
            // data: {},
            configmap: [],
            scheduleDraft: null,
            editPod: null,
            savingSchedule: false,
            form: {
                update: {},
            },
            collapse: [],
            submitLoading: false,
            ctnForms: [],
            
            imagePolicy: {
                Always: "总是拉取镜像",
                IfNotPresent: "本地有不拉取",
                Never: "不拉取",
            },

            // editReplicas: 0,
            // changeReplicasEdit: false,
            replicasForm: {
                dialog: false,
                replicasNow: 1,
                replicas: 1,
                isAuto: false,
                list: [],
                min: '1',
                max: '10',
                passed: true,

            },

            changeServerEdit: false,
            changeImageEdit: false,
            changeCtnIndex: -1,
            changeIPSEdit: '',

            sans:[],
            mirror: {},
            mirrorOptions: [],

            namespaceActive: 'default',
            clusterDns: '',
            userInfo: {},

            localDomain: '',
            podList: [],
            podValue: '',

            appImageForm: {
                show: false,
                ctnIndex: -1,
                containerName: '',
                image: '',
                imagePullSecrets: '',
                imagePullPolicy: '',
            },
        }
    },
    computed:{
        scheduling(){
            return schedulingSummary(this.data?.spec?.template?.spec);
        },
        podResources(){
            const pod = this.data?.spec?.template;
            return resourceSummary(resourceForm(pod?.spec?.resources, pod?.metadata?.annotations || {}));
        },
    },
    components: {
        DetailEnv,
        PodResourceModal,
        NodeSelect,
        appFormVolumes,
    },
    watch:{
        data(v,ov){
            this.editPod = null;
            this.getData();
            this.getPodList();
        },
    },
    async created(){
        this.userInfo = getUserInfo();
        
        this.namespaceActive = this.data?.metadata?.namespace || useNamespaceStore().namespace;
        
        // getMirror 必须等待，其他可以并行
        await this.getMirror();
        
        // 并行请求优化
        Promise.all([
            this.getData(),
            this.getSans(),
            this.getPodList()
        ]);
        // this.getConfigmap();
    },
    methods: {
        getSchedulingGroup,
        openScheduling(){
            const spec = this.data.spec.template.spec;
            this.scheduleDraft = { source: this.data, affinity: spec.affinity, tolerate: toleratesCordon(spec) };
        },
        async saveScheduling(){
            if (this.savingSchedule || !this.scheduleDraft) return;
            const { source, affinity, tolerate } = this.scheduleDraft;
            const patch = schedulingPatch(source, affinity, tolerate);
            if (!patch) {
                this.scheduleDraft = null;
                return;
            }
            this.savingSchedule = true;
            try {
                const path = '/apis/apps/v1/namespaces/' + this.namespaceActive + '/' + this.$route.params.kind + '/' + source.metadata.name;
                await k8sproxy.patch(path, patch, { noAlert: true, headers: { 'Content-Type': 'application/merge-patch+json' } });
                this.scheduleDraft = null;
                this.$message.success('调度策略已修改');
                this.$emit('refresh');
            } catch (error) {
                this.$message.error(error.response?.status === 409 ? '应用已更新，请刷新后重新编辑调度策略'
                    : error.response?.data?.message || '调度策略修改失败');
            } finally {
                this.savingSchedule = false;
            }
        },
        getDataUpdate(data){
            let spec = data?.spec || {};
            let source = spec.updateStrategy || {};
            let quickUpdate = 'OnDelete';
            if(this.data.kind == 'Deployment'){
                source = spec.strategy || {};
                quickUpdate = 'Recreate';
            }

            let update = {
                openForm: false,
                typeText: source?.type==quickUpdate? '快速更新' : '滚动更新',
                strategyList: {
                    '1': '启动新的Pod，停止旧的Pod',
                    '2': '停止旧的Pod，启动新的Pod',
                    '3': '自定义',
                },
                strategy: '1',
                typeList: {
                    '1': '滚动更新（推荐）',
                    '2': '快速更新',
                },
                type: source?.type == quickUpdate? '2' : '1',
                minReadySeconds: String(spec.minReadySeconds || 0),
                maxSurge: source?.rollingUpdate?.maxSurge !== undefined ? String(source?.rollingUpdate?.maxSurge) : '',
                maxUnavailable: source?.rollingUpdate?.maxUnavailable !== undefined ? String(source?.rollingUpdate?.maxUnavailable) : '',
                partition: source?.rollingUpdate?.partition !== undefined ? String(source?.rollingUpdate?.partition) : '',
            }

            if(source?.type!=quickUpdate && this.data.kind!='StatefulSet'){
                if((update.maxSurge!=0 && update.maxSurge!='0%') && (update.maxUnavailable=='0%' || update.maxUnavailable==0)){
                    update.strategy = '1';
                }else if((update.maxSurge=='0%' || update.maxSurge==0) && (update.maxUnavailable!='0%' && update.maxUnavailable!=0)){
                    update.strategy = '2';
                }else if((update.maxSurge!=0 && update.maxSurge!='0%') && (update.maxUnavailable!='0%' && update.maxUnavailable!=0)){
                    update.strategy = '3';
                }
            }
            return update;
        },
        submitStrategy(){
            // console.log(this.form.update)

            let ud = this.form.update;

            let source = 'updateStrategy';
            let quickUpdate = 'OnDelete';
            if(this.data.kind == 'Deployment'){
                source = 'strategy';
                quickUpdate = 'Recreate';
            }
            
            this.$refs.updateform.validate((err) => {
                if (err) {
                    this.$refs.updateform.scrollToField(Object.keys(err)[0]);
                    return;
                }

                if(ud.strategy=='1'){ ud.maxUnavailable = 0; }
                if(ud.strategy=='2'){ ud.maxSurge = 0; }
                
                k8sproxy.patch("/apis/apps/v1/namespaces/"+ this.namespaceActive +"/"+ this.$route.params.kind +"/"+this.$route.params.id, [{
                    op: 'replace',
                    path: '/spec/minReadySeconds',
                    value: (ud.type=='2'||this.data.kind=='StatefulSet')? 0 : (Number(ud.minReadySeconds) || 0),
                },{
                    op: 'replace',
                    path: '/spec/'+ source,
                    value: {
                        ...(ud.type=='2'? {
                            type: quickUpdate,
                        } : {
                            rollingUpdate: this.data.kind=='StatefulSet'? {
                                partition: parseInt(ud.partition),
                            } : {
                                maxSurge: /%$/.test(String(ud.maxSurge))? String(ud.maxSurge) : Number(ud.maxSurge),
                                maxUnavailable: /%$/.test(String(ud.maxUnavailable))? String(ud.maxUnavailable) : Number(ud.maxUnavailable),
                            },
                            type: 'RollingUpdate'
                        })
                    },
                }],{
                    headers: {'Content-Type': 'application/json-patch+json'},
                }).then(res=>{
                    this.changeImageEdit = false;
                    this.$message.success("修改成功");
                    this.$emit('refresh');
                }).catch(()=>{})
            });
        },
        getPodList(){
            if(!Object.keys(this.data)?.length){return}
            let selector = this.data?.spec?.selector?.matchLabels || {};
            let label = Object.keys(selector).map(key=>`${key}=${selector[key]}`).join(',');
            k8sproxy.get("/api/v1/namespaces/"+ this.namespaceActive +"/pods",{
                params:{labelSelector: label},
                loading:true
            }).then(res=>{
                let items = res?.data?.items || [];
                this.podList = items.map(item=>{
                    return {
                        key: item?.metadata?.name,
                        name: item?.metadata?.name,
                    }
                });
                this.podValue = this.podList?.[0]?.name || '';
            })
        },
        translateToHostName(name, namespace, clusterName) {
            const namePrefix = `${name}-${namespace}-${clusterName}`;
            const nameKey = `${name}+${namespace}+${clusterName}`;
            const nameSuffix = CryptoJS.enc.Hex.stringify(CryptoJS.enc.Utf8.parse(nameKey));
            const fullPath = `${namePrefix}-${nameSuffix}`;

            if (fullPath.length < 64) return fullPath;

            const hash = CryptoJS.SHA256(fullPath).toString(CryptoJS.enc.Hex);
            const validChar = /[a-z0-9]/.test(fullPath[56]) 
                ? fullPath.substring(0, 57) + "-" + hash.substring(0, 5)
                : fullPath.substring(0, 56) + "-" + hash.substring(0, 6);

            return validChar;
        },
        openChangeReplicas(){
            k8sproxy.get('/apis/autoscaling/v2/namespaces/'+this.namespaceActive+'/horizontalpodautoscalers/'+this.$route.params.id,{noAlert:true}).then(res=>{
                this.replicasForm = {
                    ...this.replicasForm,
                    already: true,
                    dialog: true,
                    replicasNow: this.form.replicas,
                    replicas: this.form.replicas,
                    isAuto: true,
                    min: String(res?.data?.spec?.minReplicas || 1),
                    max: String(res?.data?.spec?.maxReplicas || 10),
                    list: res?.data?.spec?.metrics?.map(i=>{
                        let value = i?.resource?.target?.type=='Utilization'? i?.resource?.target?.averageUtilization : i?.resource?.target?.averageValue;
                        if(i?.resource?.target?.type=='AverageValue'){
                            if(i?.resource?.name=='cpu'){
                                if(/\d$/.test(value)){ value = Number(value) * 1000; }
                                if(/k$/.test(value)){ value = Number(value.replace(/k$/,'')) * 1000 * 1000; }
                                if(/m$/.test(value)){ value = Number(value.replace(/m$/,'')); }
                            }else if(i?.resource?.name=='memory'){
                                if(/Ti$/.test(value)){ value = Number(value.replace(/Ti$/,'')) * 1024 * 1024; }
                                if(/Gi$/.test(value)){ value = Number(value.replace(/Gi$/,'')) * 1024; }
                                if(/Mi$/.test(value)){ value = Number(value.replace(/Mi$/,'')); }
                            }
                        }
                        return {
                            name: i?.resource?.name,
                            type: i?.resource?.target?.type,
                            value: value !== undefined && value !== null ? String(value) : '',
                        }
                    }) || [],
                }
            }).catch(()=>{
                this.replicasForm = {
                    ...this.replicasForm,
                    already: false,
                    dialog: true,
                    min: '1',
                    max: '10',
                    replicasNow: this.form.replicas,
                    replicas: this.form.replicas,
                    isAuto: false,
                    list: [],
                }
            })
        },
        async submitReplicas(){
            if(this.userInfo?.['k3k.io/cluster-mode']=='shared' && !this.replicasForm.passed){
                this.$message.error('检测失败，剩余配额不足')
                return;
            }
            if(this.submitLoading){ return; }
            this.submitLoading = true;
            if(!this.replicasForm.isAuto){
                const path = "/apis/apps/v1/namespaces/"+ this.namespaceActive +"/"+ this.$route.params.kind +"/"+this.$route.params.id;
                const hpaPath = '/apis/autoscaling/v2/namespaces/'+this.namespaceActive+'/horizontalpodautoscalers/'+this.$route.params.id;
                try {
                    const replicas = this.replicasForm.replicas;
                    if (!Number.isInteger(replicas) || replicas < 0) {
                        this.$message.error('请输入非负整数');
                        return;
                    }
                    const patch = await resolveManualReplicaPatch(k8sproxy, this.data, replicas);
                    await k8sproxy.patch(path, patch, {
                        headers: {'Content-Type': 'application/strategic-merge-patch+json'}
                    });
                    k8sproxy.delete(hpaPath,{noAlert:true});
                    this.replicasForm.dialog = false;
                    this.$message.success("修改成功");
                    this.$emit('refresh');
                } catch (error) {
                    this.$message.error(error?.response?.data?.message || error?.message || '修改副本数失败');
                } finally {
                    this.submitLoading = false;
                }
            }else{
                let metrics = this.replicasForm.list.filter(i=>i.value).map((i)=>{
                    let dw = i.type=='Utilization'? '' : (i.name=="cpu"?'m':'Mi');
                    let value = i.type=='Utilization'? Number(i.value) : (i.value + dw);
                    return {
                        type: 'Resource',
                        resource: {
                            name: i.name,
                            target: {
                                type: i.type,
                                [{Utilization:'averageUtilization',AverageValue:'averageValue'}[i.type]]: value,
                            },
                        }
                    }
                })
                let data = {
                    apiVersion: 'autoscaling/v2',
                    kind: 'HorizontalPodAutoscaler',
                    metadata: {
                        name: this.$route.params.id,
                    },
                    spec: {
                        scaleTargetRef: {
                            apiVersion: 'apps/v1',
                            kind: this.data.kind,
                            name: this.$route.params.id,
                        },
                        minReplicas: Number(this.replicasForm.min),
                        maxReplicas: Number(this.replicasForm.max),
                        metrics: metrics,
                    },
                }
                if(!this.replicasForm.already){
                    k8sproxy.post('/apis/autoscaling/v2/namespaces/'+this.namespaceActive+'/horizontalpodautoscalers', data).then(res=>{
                        this.replicasForm.dialog = false;
                        this.$message.success("修改成功");
                        this.$emit('refresh');
                    }).finally(()=>{ this.submitLoading = false; })
                }else{
                    k8sproxy.patch('/apis/autoscaling/v2/namespaces/'+this.namespaceActive+'/horizontalpodautoscalers/'+this.$route.params.id, data, {
                        headers: {'Content-Type': 'application/strategic-merge-patch+json'}
                    }).then(res=>{
                        this.replicasForm.dialog = false;
                        this.$message.success("修改成功");
                        this.$emit('refresh');
                    }).finally(()=>{ this.submitLoading = false; })
                }
                    
            }
        },
        getClusterDns(){
            k8sproxy.get('/api/v1/namespaces/kube-system/configmaps/cluster-dns').then(res=>{
                this.clusterDns = res?.data?.data?.clusterDomain || '';
                this.localDomain = `${this.form.name}.${this.namespaceActive}.svc${this.clusterDns? ('.'+this.clusterDns) : ''}`;
                if(this.userInfo?.['k3k.io/cluster-mode']=='shared'){
                    this.localDomain = this.translateToHostName(this.form.name,this.namespaceActive, this.userInfo?.['w7.cc/k3k-name'])+'.'+(this.userInfo?.['w7.cc/k3k-namespace']) + '.svc' + (this.clusterDns? ('.'+this.clusterDns) : '');
                }
            })
        },
        
        testImage(index){
            let form = this.ctnForms[index]
            let host = form.image.replace(/\/.*$/,'')?.trim();
            let ns = form.image.match(/^([^/]+)\/([^\/]+)/)?.[2];
            let find = this.mirrorOptions.find(i=>{
                return i.label==host && i.namespace==ns;
            });
            if(find){ form.imagePullSecrets = find.value; }
            else{ form.imagePullSecrets = ''; }
        },
        getMirror(){
            return k8sproxy.get('/api/v1/namespaces/'+ this.namespaceActive +'/secrets?fieldSelector=type=kubernetes.io/dockerconfigjson').then(res=>{
                let list = res?.data?.items || [];
                let o = {};
                list = list.map(i=>{
                    let dockerconfigjson = {};
                    if(i?.data['.dockerconfigjson']){
                        let dj = {}
                        try{
                            dj = JSON.parse(atob(i?.data['.dockerconfigjson']));
                        } catch(e){}
                        if(dj?.auths){
                            let o = Object.keys(dj?.auths).map(i=>({
                                host: i,
                                username: dj?.auths[i]?.username || '',
                                password: dj?.auths[i]?.password || '',
                            }));
                            o.length && (dockerconfigjson = o[0]);
                        }
                    }
                    let label = dockerconfigjson.host || i?.metadata?.name || '';
                    let namespace = atob(i?.data?.namespace || '');
                    o[i.metadata.name] = label+(namespace?'/':'')+namespace;
                    
                    return {
                        label: dockerconfigjson.host || i?.metadata?.name || '',
                        namespace: atob(i?.data?.namespace || ''),
                        value: i?.metadata?.name || '',
                    }
                });
                
                this.mirror = o;
                this.mirrorOptions = [
                    {label: '无', value:'', namespace: ''},
                    ...list,
                ]
                console.log(this.mirrorOptions);
            })
        },
        
        openAppImageForm(index){
            let form = this.ctnForms[index];
            this.changeIPSEdit = form.imagePullSecrets;
            this.appImageForm = {
                show: true,
                ctnIndex: index,
                containerName: form.name,
                image: form.image,
                imagePullSecrets: form.imagePullSecrets,
                imagePullPolicy: form.imagePullPolicy,
            };
        },
        testImageForm(){
            let host = this.appImageForm.image.replace(/\/.*$/,'')?.trim();
            let ns = this.appImageForm.image.match(/^([^/]+)\/([^\/]+)/)?.[2];
            let find = this.mirrorOptions.find(i=>{
                return i.label==host && i.namespace==ns;
            });
            this.appImageForm.imagePullSecrets = find ? find.value : '';
        },
        submitAppImageForm(){
            let idx = this.appImageForm.ctnIndex;
            // 写回 ctnForms
            this.ctnForms[idx].image = this.appImageForm.image;
            this.ctnForms[idx].imagePullSecrets = this.appImageForm.imagePullSecrets;
            this.ctnForms[idx].imagePullPolicy = this.appImageForm.imagePullPolicy;

            // 复用 changeImage 的提交逻辑
            this.changeCtnIndex = idx;
            this.changeImage();
            this.appImageForm.show = false;
        },
        changeImage(){
            let data = JSON.parse(JSON.stringify(this.data));
            let containers = data.spec.template.spec.containers;
            let patchCtn = {
                name: containers[this.changeCtnIndex].name,
                image: this.ctnForms[this.changeCtnIndex].image,
                imagePullPolicy: this.ctnForms[this.changeCtnIndex].imagePullPolicy
            }
            let imagePullSecrets = data?.spec?.template?.spec?.imagePullSecrets || [];
            let v = this.ctnForms[this.changeCtnIndex].imagePullSecrets;
            if(!this.changeIPSEdit){
                if(v){ imagePullSecrets.push({name: v}) }
            }else{
                let findIndex = imagePullSecrets.findIndex(i=>i.name==this.changeIPSEdit)
                if(findIndex>-1){
                    if(v){
                        imagePullSecrets[findIndex] = {name: v}
                    }else{
                        imagePullSecrets.splice(findIndex,1);
                    }
                }
            }

            k8sproxy.patch("/apis/apps/v1/namespaces/"+ this.namespaceActive +"/"+ this.$route.params.kind +"/"+this.$route.params.id, {
                spec:{
                    template:{
                        spec:{
                            containers: [patchCtn],
                        }
                    }
                }
            },{
                headers: {'Content-Type': 'application/strategic-merge-patch+json'},
            }).then(res=>{
                return k8sproxy.patch("/apis/apps/v1/namespaces/"+ this.namespaceActive +"/"+ this.$route.params.kind +"/"+this.$route.params.id,[{
                    op: "replace",
                    path: "/spec/template/spec/imagePullSecrets",
                    value: imagePullSecrets,
                }],{
                    headers: {'Content-Type': 'application/json-patch+json'},
                });
            }).then(()=>{
                this.changeImageEdit = false;
                this.$message.success("修改成功");
                this.$emit('refresh');
            }).catch(()=>{})
        },
        // serverChange(){
        //     if(!this.form.serviceAccountName){return}
        //     let find = this.sans.find(i=>i.value==this.form.serviceAccountName)
        //     if(!find){this.$message.warning("请输入正确的服务账号");return}
        //     if(find.value==this?.data?.spec?.template?.spec?.serviceAccountName){this.changeServerEdit = false; return}
            
        //     k8sproxy.patch("/apis/apps/v1/namespaces/"+ this.namespaceActive +"/"+ this.$route.params.kind +"/"+this.$route.params.id, {spec:{template:{spec:{serviceAccountName:find.value}}}}, {
        //         headers: {'Content-Type': 'application/strategic-merge-patch+json'}
        //     }).then(res=>{
        //         this.changeServerEdit = false;
        //         this.$message.success("修改成功");
        //         this.$emit('refresh');
        //     }).catch(()=>{})
        // },
        querySearch(searchStr,cb){
            if(searchStr){
                this.accounts = this.sans.filter(i=>i.value.includes(searchStr));
            }else{
                this.accounts = this.sans;
            }
        },
        getData(){
            if(!this.data){return}
            
            this.getClusterDns();

            let imagePS = this.data?.spec?.template?.spec?.imagePullSecrets || [];

            let ctnForms = [];
            
            let icl = JSON.parse(JSON.stringify(this?.data?.spec?.template?.spec?.initContainers||[]))
            let cl = JSON.parse(JSON.stringify(this?.data?.spec?.template?.spec?.containers||[]))
            
            let arr = [
                ...cl.map(i=>{
                    i.isInitContainers = false;
                    return i;
                }),
                ...icl.map(i=>{
                    i.isInitContainers = true;
                    return i;
                }),
            ];

            arr.map((containers,cid)=>{
                let form = gpuForm(containers.resources, this.data.spec.template.spec);
                form.resources = resourceSummary(resourceForm(containers.resources));

                let ctn = containers;
                // 健康检查
                let healthProbeInit = null;
                if(ctn?.livenessProbe || ctn?.readinessProbe){
                    healthProbeInit = {};
                    if(ctn.livenessProbe){healthProbeInit.liveness_probe = ctn.livenessProbe;}
                    if(ctn.readinessProbe){healthProbeInit.readiness_probe = ctn.readinessProbe;}
                }
                if(ctn.livenessProbe){
                    healthProbeInit.liveness_probe = ctn.livenessProbe;
                    let l = healthProbeInit.liveness_probe;
                    switch(true){
                        case !!l.httpGet: l.type = 'httpGet'; break;
                        case !!l.tcpSocket: l.type = 'tcpSocket'; break;
                        case !!l.exec: l.type = 'exec'; break;
                    }
                }
                if(ctn.readinessProbe){
                    healthProbeInit.readiness_probe = ctn.readinessProbe;
                    let l = healthProbeInit.readiness_probe;
                    switch(true){
                        case !!l.httpGet: l.type = 'httpGet'; break;
                        case !!l.tcpSocket: l.type = 'tcpSocket'; break;
                        case !!l.exec: l.type = 'exec'; break;
                    }
                }
                
                // 生命周期
                let lifecycle = ctn?.lifecycle;
                if(!lifecycle){
                    form.post_start = [];
                    form.pre_stop = [];
                }else{
                    let sarr = lifecycle?.postStart?.exec?.command || [];
                    let earr = lifecycle?.preStop?.exec?.command || [];
                    form.post_start = sarr.length? sarr : [];
                    form.pre_stop = earr.length? earr : [];
                }
                // 特级容器
                form.privileged = ctn?.securityContext?.privileged || false;
                
                // 挂载文件用户
                form.fsGroup = ctn?.securityContext?.fsGroup || '';
                // 容器权限细化
                form.capabilities_add = ctn?.securityContext?.capabilities?.add || [];
                form.capabilities_drop = ctn?.securityContext?.capabilities?.drop || [];

                // 端口
                let ports = ctn?.ports || [];
                let hostPorts = {};
                try{
                    hostPorts = JSON.parse(this.data?.metadata?.annotations?.['w7.cc.app/ports']);
                } catch(e){}
                ports = ports.map(i=>({
                    name: i.name,
                    containerPort: i.containerPort,
                    protocol: i.protocol, // || 'TCP'
                    hostPort: hostPorts[i.containerPort] || 0,
                }))
                // env
                let env = ctn?.env || [];
                env = env?.map(v=>{
                    let type = 'custom';
                    if(v.value){
                        type = 'custom';
                    }else if(v.valueFrom?.fieldRef?.fieldPath){
                        type = 'field';
                    }else if(v.valueFrom?.resourceFieldRef?.resource){
                        type = 'resource_field';
                    }
                    let divisor = v.valueFrom?.resourceFieldRef?.divisor;
                    let o = {
                        name: v.name,
                        value: v.value || v?.valueFrom?.fieldRef?.fieldPath || v?.valueFrom?.resourceFieldRef?.resource,
                        type: type,
                        ...(divisor?{divisor:divisor}:{}),
                    }
                    if(o.name == 'RELEASE_NAME_SUFFIX' && o.value){
                        o.disabled = true;
                    }
                    return o;
                })

                let envFrom = (ctn?.envFrom || []).map(v=>{
                    if(v?.secretRef){
                        return {
                            type: 'Secret',
                            name: v.secretRef.name || '',
                            prefix: v.prefix || '',
                            optional: v.secretRef.optional === true,
                        };
                    }
                    return {
                        type: 'ConfigMap',
                        name: v?.configMapRef?.name || '',
                        prefix: v?.prefix || '',
                        optional: v?.configMapRef?.optional === true,
                    };
                });

                let volumeMounts = ctn?.volumeMounts || [];
                volumeMounts = volumeMounts.map(i=>{
                    i.readOnly = i.readOnly || false;
                    return i;
                })

                // 镜像仓库
                let imagePullSecrets = '';
                imagePS.map(i=>{
                    let find = this.mirrorOptions.find(mo=>mo.value==i.name);
                    let l = find?.label + '/' + find?.namespace;
                    if(l==ctn.image || ctn.image.startsWith(l+'/')){
                        imagePullSecrets = i.name;
                    }
                })

                form = {
                    ...form,
                    name: containers.name,
                    headless: this.data?.metadata?.annotations?.['w7.cc/create-headless-svc'] == 'true',
                    ports: ports,
                    env: env,
                    envFrom: envFrom,
                    image: ctn?.image,
                    healthProbeInit: healthProbeInit,
                    imagePullPolicy: ctn?.imagePullPolicy,
                    volumeMounts: volumeMounts,
                    
                    command: ctn?.command || [],
                    args: ctn?.args || [],
                    imagePullSecrets: imagePullSecrets,
                    isInitContainers: containers.isInitContainers,

                    // 启动用户
                    runAsNonRoot: ctn?.securityContext?.runAsNonRoot || false,
                    allowPrivilegeEscalation: ctn?.securityContext?.allowPrivilegeEscalation || false,
                    runAsUser: ctn?.securityContext?.runAsUser ?? '',
                    runAsGroup: ctn?.securityContext?.runAsGroup ?? '',
                }
                
                ctnForms.push(form);
            })
            this.ctnForms = ctnForms;

            this.form = {
                ...this.form,
                name: this.data?.metadata?.name,
                title: (this.data?.metadata?.annotations?.['w7panel.com/title'] || this.data?.metadata?.annotations?.title || '').trim(),
                headless: this.data?.metadata?.annotations?.['w7.cc/create-headless-svc'] == 'true',
                numberReady: this?.data?.status?.numberReady,
                replicas: this?.data?.spec?.replicas,
                // serviceAccountName: this?.data?.spec?.template?.spec?.serviceAccountName,

            }

            this.form.update = this.getDataUpdate(this.data);
        },
        getSans(){
            k8sproxy.get("/api/v1/namespaces/"+ this.namespaceActive +"/serviceaccounts").then(res=>{
                this.sans = res.data.items.map(v=>({
                    label: v.metadata.name,
                    value: v.metadata.name
                }));
            })
        },
        onekeyCopy(text){
            var textarea = document.createElement('textarea');
            document.body.appendChild(textarea);
            textarea.style.position = 'fixed';
            textarea.style.clip = 'rect(0 0 0 0)';
            textarea.style.top = '10px';
            textarea.value = text;
            textarea.select();
            let copy = document.execCommand('copy', true);
            document.body.removeChild(textarea);
            if(copy){
                this.$message.success("复制成功");
            }else{
                this.$message.warning('复制失败，请手动复制');
            }
        },
        // 修改副本数
        // handleChange(callback){
        //     if(this.editReplicas == this.form.replicas){
        //         this.changeReplicasEdit = false;
        //         return;
        //     }
        //     this.disabled = true;
            
        //     k8sproxy.patch("/apis/apps/v1/namespaces/"+ this.namespaceActive +"/"+ this.$route.params.kind +"/"+this.$route.params.id,{spec:{replicas: this.editReplicas}},{
        //         headers: {'Content-Type': 'application/strategic-merge-patch+json'}
        //     }).then(res=>{
        //         this.disabled = false;
        //         this.changeReplicasEdit = false;
        //         this.form.replicas = this.editReplicas;
        //         this.$message.success("修改成功");
        //         callback && callback();
        //     }).finally(()=>{this.disabled = false;})
        // },
    },
}
</script>

<style scoped>
.detail-section{padding:20px;background:var(--color-bg-2);overflow-wrap:anywhere;}
.detail-section + .detail-section{margin-top:16px;}
.overview{flex-flow:row wrap;gap:20px 48px;}
.overview > div{flex:1 1 360px;min-width:0;}
.overview :deep(.arco-form-item){margin-bottom:12px;}
.overview :deep(.arco-form-item:last-child){margin-bottom:0;}
.detail-resources :deep(.arco-form-item-content){overflow-x:auto;}
.resource-summary{display:flex;align-items:center;flex-wrap:wrap;gap:6px 24px;}
.pod-summary{column-gap:16px;}
.scheduling-summary{overflow-wrap:anywhere;min-width:0;}
.form-title{margin-bottom:16px;font-size:16px;font-weight:500;}
.back{ height:50px; padding:0 20px; line-height:50px; background:#fff; box-shadow:0 0 10px rgba(0,0,0,0.1); }
.health-collapse .commend + .commend{margin-top:5px;}
</style>
<style>
#mirror_select_box .arco-select-option-content{display:block; width:100%;}
#mirror_select_box .arco-select-option-content .custom-label{white-space: pre-wrap; word-break: break-all; }
.health-collapse .arco-form-item{margin-bottom:10px;}
.health-collapse .arco-form-item-wrapper-col{min-height:0;}
.health-collapse .arco-form-item-label-col,
.health-collapse .arco-form-item-content{line-height:18px; min-height:18px;}
</style>
