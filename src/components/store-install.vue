<template>
    <div class="df df-c ai-c">
        <a-result v-if="clusterInstallUnsupported" status="warning"
            title="当前集群不支持安装该应用"
            :subtitle="clusterInstallUnsupportedDescription">
            <template #extra>
                <a-button type="primary" @click="goBackMarket">返回上一页</a-button>
            </template>
        </a-result>
        <div v-else-if="!batchCapture" class="toptitle df jc-c" :style="{width:is_component?'800px':'1000px'}">
            <img v-if="info.icon" :src="info.icon" alt="" class="icon" @error="info.icon=''" />
            <icon-common v-else class="icon"  />
            <div class="df df-c jc-b" style="padding:0px 10px 0px;">
                <div class="fs-24 c-ee">{{ info.title }}</div>
                <div>
                    <div class="fs-14 c-99">标识：{{ identifie }}</div>
                    <div v-if="infoversion" class="fs-14 c-99 mt-4">版本：{{ infoversion }}</div>
                </div>
            </div>
        </div>
        <div v-if="!batchCapture && !clusterInstallUnsupported" class="df ai-c progress c-00-6">
            <template v-if="registryLogin.required">
                <div class="df ai-c" :class="{'c-blue': step !== 0}">
                    <div v-if="step === 0" class="no">1</div>
                    <div v-else class="over df ai-c jc-c"><icon-check /></div>
                    <div class="fs-14 lh-1">仓库登录</div>
                </div>
                <div class="line" :class="{active: step !== 0}"></div>
            </template>
            <div class="df ai-c" :class="{'c-blue':step>=2}">
                <div v-if="step<=2" class="no">{{ registryLogin.required ? 2 : 1 }}</div>
                <div v-if="step>2" class="over df ai-c jc-c"><icon-check /></div>
                <div class="fs-14 lh-1">环境变量配置</div>
            </div>
            <div class="line" :class="{active:step>2}"></div>
            <div class="df ai-c" :class="{'c-blue':step==3}">
                <div class="no">{{ registryLogin.required ? 3 : 2 }}</div>
                <div class="fs-14 lh-1">{{ isCaptureMode ? '保存配置' : '安装' }}</div>
            </div>
        </div>

        <div v-if="!clusterInstallUnsupported" class="install-panel" :class="{ 'mt-40': !batchCapture }">
            <a-spin v-if="loadingCapture" tip="加载配置中…" />
            <a-result v-else-if="captureError" status="error" :title="captureError">
                <template #extra><a-button @click="init()">重新加载</a-button></template>
            </a-result>
            <div v-else-if="step === 0">
                <a-alert class="mb-20">该制品为私有，需要使用源仓库账号登录并取得拉取权限。</a-alert>
                <a-form :model="registryLogin" layout="vertical">
                    <a-form-item label="源仓库"><a-input :model-value="registryLogin.registry" readonly /></a-form-item>
                    <a-form-item v-if="registryLogin.secrets.length" label="登录配置">
                        <a-select v-model="registryLogin.secret" @change="selectSourceRegistrySecret">
                            <a-option v-for="item in registryLogin.secrets" :key="item.key" :value="item.key">{{ item.name }}</a-option>
                            <a-option value="">使用其他账号</a-option>
                        </a-select>
                    </a-form-item>
                    <a-form-item v-if="!registryLogin.secret" label="用户名"><a-input v-model="registryLogin.username" autocomplete="username" /></a-form-item>
                    <a-form-item v-if="!registryLogin.secret" label="密码"><a-input-password v-model="registryLogin.password" autocomplete="current-password" /></a-form-item>
                    <a-form-item v-if="!registryLogin.secret"><a-checkbox v-model="registryLogin.save">保存为镜像仓库登录配置</a-checkbox></a-form-item>
                    <a-alert v-if="registryLogin.error" type="error" class="mb-20">{{ registryLogin.error }}</a-alert>
                    <div class="df jc-c"><a-button type="primary" :loading="registryLogin.loading" @click="loginSourceRegistry">登录并继续</a-button></div>
                </a-form>
            </div>
            <div v-else-if="step==2">
                <a-tabs v-model:active-key="form.activeIdentifie" type="card-gutter" class="zpkinstalltabs">
                    <a-tab-pane v-for="item in form.forms" :disabled="!batchCapture || formReadOnly" :key="item.identifie">
                        <template #title>
                            <span>{{item.name}}</span>
                            <!-- item.isInstall 选择是否安装 -->
                            <a-switch v-if="!item.requireInstall" v-model="item.isInstall" @click.stop size="small" class="ml-10" @change="switchChange(item.identifie)" ></a-switch>
                        </template>
                        <a-empty v-if="item.error" :description="item.error" />
                        <div v-else class="install-content">
                            <a-alert v-if="installAlert[form.activeIdentifie] && installAlert[form.activeIdentifie].length" type="warning" class="mb-20">
                                <template #title>依赖安装检测，请及时处理未安装应用</template>
                                <div>
                                    <div v-for="item in installAlert[form.activeIdentifie]" :key="item.name" class="fs-14 c-99 mt-10">
                                        <!-- item.isInstall 是否已经安装某个依赖 -->
                                        <span :class="isCaptureMode||(!item.releaseNameConflict&&(item.isInstall||item.allReplace))?'c-green':'c-red'" class="va-middle">检测到{{item.title || item.name}}，</span>
                                        <span>
                                            <span v-if="isCaptureMode" class="va-middle c-green">将在初始化时按依赖顺序安装</span>
                                            <span v-else-if="item.releaseNameConflict" class="va-middle c-red">安装名称冲突，请重新加载安装配置</span>
                                            <span v-else-if="item.isInstall" class="va-middle c-green">已安装</span>
                                            <span v-else-if="item.allReplace" class="va-middle c-green">无需安装</span>
                                            <span v-else class="va-middle c-red">未安装</span>
                                            <icon-check-circle-fill v-if="isCaptureMode||(!item.releaseNameConflict&&(item.isInstall||item.allReplace))" class="va-middle ml-4 c-green fs-14" />
                                            <icon-close-circle-fill v-else class="va-middle ml-4 c-red fs-14" />
                                            
                                            <a-button v-if="!isCaptureMode&&item.releaseNameConflict" size="mini" class="ml-10 super-mini-btn" type="outline" @click="reloadInstallConfig">
                                                重新加载
                                            </a-button>
                                            <a-tooltip v-else-if="!isCaptureMode&&!item.isInstall" :content="item.required?'强制安装，必须先安装该应用后才可进行下一步操作':'不强制安装，可通过自定义填写对应的配置项来取消安装'">
                                                <a-button size="mini" class="ml-10 super-mini-btn" type="outline" @click="$emit('needInstall',item,reloadInstallConfig);">
                                                    <template #icon><icon-download /></template>
                                                    <span v-if="item.required">必选安装</span>
                                                    <span v-else>可选安装</span>
                                                </a-button>
                                            </a-tooltip>
                                        </span>
                                    </div>
                                </div>
                            </a-alert>
                            <a-alert v-if="item.requireParentReleaseName && (!rpList[item.parentIdentifie]||!rpList[item.parentIdentifie].length)" type="warning" class="mb-20">
                                <template #title>依赖安装检测，请及时处理未安装应用</template>
                                <div class="fs-14 c-99 mt-10">
                                    <span class="c-red va-middle">未安装主应用</span>
                                    <icon-close-circle-fill class="va-middle ml-4 c-red fs-14" />
                                    <a-button v-if="!isCaptureMode" size="mini" class="ml-10 super-mini-btn" type="outline" @click="$emit('needInstall',item.parentIdentifie,reloadInstallConfig);">
                                        <template #icon><icon-download /></template>
                                        <span>去安装</span>
                                    </a-button>
                                </div>
                            </a-alert>
                            <a-alert v-if="item.identifie === form.forms[0]?.identifie && (crdNotice.names.length || crdNotice.existingNames.length)" type="warning" class="mb-20 crd-notice">
                                <template #title>本次<span class="crd-notice-emphasis">操作</span>涉及应用资源模板（CRDs）<span v-if="!crdNotice.upgrade" class="crd-notice-emphasis">安装</span>，请确认：</template>
                                <div v-if="crdNotice.names.length">{{ crdNotice.upgrade ? '本次将更新以下 CRD：' : '本次将新建以下 CRD：' }}</div>
                                <ul class="crd-notice-list">
                                    <li v-for="name in crdNotice.names.slice(0, crdNotice.expanded ? undefined : 3)" :key="name">{{ name }}</li>
                                </ul>
                                <div v-if="crdNotice.existingNames.length">以下 CRD 已存在，本次安装将复用：</div>
                                <ul v-if="crdNotice.existingNames.length" class="crd-notice-list">
                                    <li v-for="name in crdNotice.existingNames.slice(0, crdNotice.expanded ? undefined : Math.max(0, 3 - crdNotice.names.length))" :key="name">{{ name }}</li>
                                </ul>
                                <button v-if="crdNotice.names.length + crdNotice.existingNames.length > 3" type="button" class="crd-notice-toggle" :aria-expanded="crdNotice.expanded" @click="crdNotice.expanded = !crdNotice.expanded">{{ crdNotice.expanded ? '收起详情 ∧' : '查看详情 ∨' }}</button>
                            </a-alert>
                            <a-alert v-if="item.identifie === form.forms[0]?.identifie && crdNotice.error" type="error" class="mb-20">{{ crdNotice.error }}</a-alert>
                            <domain-parse-alert v-if="item === primaryForm && form.requireDomain" class="install-domain-hint" />
                            <a-alert v-if="item.warning" type="error" class="mb-20">{{ item.warning }}</a-alert>
                            <a-form :ref="'form-'+item.identifie" :model="item" auto-label-width
                                :disabled="formReadOnly">
                                <a-form-item v-if="!configConsole.isConsole && item.domainGroups?.[0]?.param === 'default' && configIngress.length > 1 && item === primaryForm" label="域名规则">
                                    <a-select v-model="form.ingressSeletorName" :disabled="domainReadOnly || form.ingressDisabled || item.domainGroups[0].hostLocked">
                                        <a-option v-for="config in configIngress" :key="config.name" :value="config.name">{{config.name}}</a-option>
                                    </a-select>
                                </a-form-item>
                                <a-form-item v-if="configConsole.isConsole && item === primaryForm && (!batchCapture || item.domainGroups.length) && configConsole.domains.length && configConsole.isSelect" label="选择部署域名">
                                    <a-select v-model="form.fullDomain" :disabled="domainReadOnly" placeholder="请选择" @change="selectDomain">
                                        <a-option v-for="dm in configConsole.domains" :key="dm.deployItemId" :disabled="dm.enabled===false" :label="dm.siteUrl" :value="dm.deployItemId" />
                                    </a-select>
                                    <a-button v-if="configConsole.canInput" :disabled="domainReadOnly" class="ml-10" type="primary" @click="configConsole.isSelect=false;if(item.domainGroups[0]) item.domainGroups[0].hostLocked=form.ingressDisabled">解锁</a-button>
                                </a-form-item>
                                <a-form-item v-if="configConsole.isConsole && item === primaryForm && (!batchCapture || item.domainGroups.length) && configConsole.domains.length && !configConsole.isSelect && configConsole.canInput">
                                    <a-button type="primary" :disabled="domainReadOnly" @click="configConsole.isSelect=true;selectDomain()">锁定</a-button>
                                </a-form-item>
                                <install-domain-groups v-if="item.domainGroups?.length" :disabled="domainReadOnly" :ref="'domains-'+item.identifie" v-model="item.domainGroups" @update:model-value="syncInheritedDomainGroups" :namespace="namespaceActive" :white-list="whiteList || []" :primary-locked="configConsole.isConsole && configConsole.domains.length > 0 && configConsole.isSelect && item === primaryForm" />
                                <div v-if="item.identifie==form.forms[0].identifie">
                                    <!-- <a-form-item v-if="ingressclassList.length > 1" label="ingressClass" field="ingressclass" :rules="[{required:true,validator:(value,cb)=>{!form.ingressclass?cb('请选择ingressclass'):cb()}}]">
                                        <template #label>
                                            <span class="ingressClass">镜像仓库</span>
                                        </template>
                                        <a-select v-model="form.ingressclass" placeholder="请选择ingressClass">
                                            <a-option v-for="i in ingressclassList" :key="i" :label="i" :value="i"></a-option>
                                        </a-select>
                                    </a-form-item> -->
                                </div>

                                <!-- <a-form-item v-if="item.requireParentReleaseName" label="选择主应用" field="parentReleaseName" :rules="[{required:true,message:'请选择主应用'}]">
                                    <template #label>
                                        <span class="form-label">选择主应用</span>
                                    </template>
                                    <a-select v-model="item.parentReleaseName" label="主应用" placeholder="请选择">
                                        <a-option v-for="opt in rpList[item.parentIdentifie]" :key="opt.name" :label="opt.title+'('+opt.name+')'" :value="opt.name"></a-option>
                                    </a-select>
                                    <span v-if="!rpList[item.parentIdentifie]||!rpList[item.parentIdentifie].length" class="ml-20 c-blue cursor" style="flex-shrink:0;" @click="$emit('needInstall',item.parentIdentifie,reloadInstallConfig);">去安装</span>
                                </a-form-item> -->

                                <a-form-item v-if="item.requirePvc" label="存储" field="pvcname" :rules="[{required:true,message:'请选择存储'}]">
                                    <template #label>
                                        <span class="form-label">存储</span>
                                    </template>
                                    <div class="df df-c" style="flex:1;">
                                        <div class="df ai-c">
                                            <a-select v-model="item.pvcname" :disabled="item.pvcDisabled || formReadOnly" placeholder="请选择存储">
                                                <a-option v-for="item in storages" :key="item.name" :value="item.name">{{item.name}}</a-option>
                                            </a-select>
                                            <span v-if="item.volumesMounts?.length" class="ml-10 c-blue cursor storage-details-toggle" role="button" tabindex="0" :aria-expanded="item.storageDetailsExpanded"
                                                @click="item.storageDetailsExpanded = !item.storageDetailsExpanded"
                                                @keydown.enter.prevent="item.storageDetailsExpanded = !item.storageDetailsExpanded"
                                                @keydown.space.prevent="item.storageDetailsExpanded = !item.storageDetailsExpanded">
                                                <icon-up v-if="item.storageDetailsExpanded" /><icon-down v-else />
                                                <span>{{ item.storageDetailsExpanded ? '收起' : '详情' }}</span>
                                            </span>
                                        </div>
                                        <table v-if="item.storageDetailsExpanded && item.volumesMounts?.length" class="com-table mt-16"><tbody>
                                            <tr>
                                                <td>类型</td>
                                                <td>mountPath</td>
                                                <td>subPath</td>
                                            </tr>
                                            <tr v-for="(itemVm,index) in item.volumesMounts" :key="index">
                                                <td>{{ volumesTypes[itemVm.type] }}</td>
                                                <td>{{ itemVm.mountPath }}</td>
                                                <td>
                                                    <div v-if="item.isUpgrade">{{ itemVm.subPath }}</div>
                                                    <a-input v-else v-model="itemVm.subPath" :disabled="formReadOnly" placeholder="请输入"></a-input>
                                                </td>
                                            </tr>
                                        </tbody></table>
                                    </div>
                                </a-form-item>
                                
                                <!-- <a-form-item v-if="item.requireBuild && !(mirror.length==1 && mirror[0] && mirror[0].value=='registry.local.w7.cc/default')" label="镜像仓库" field="registry" :rules="[{required:true,message:'请选择镜像仓库'}]">
                                    <template #label>
                                        <span class="form-label">镜像仓库</span>
                                    </template>
                                    <a-select v-model="item.registry" placeholder="请选择">
                                        <a-option v-for="mr in mirror" :key="mr.value" :value="mr.value">{{mr.label}}</a-option>
                                    </a-select>
                                    <span @click="imgShow=true;" class="ml-10 c-blue cursor" style="flex-shrink:0;">新建</span>
                                </a-form-item> -->

                                <a-form-item v-if="item.startParams.some(sp => isResourceParam(sp) && !sp.hidden)" label="资源配置">
                                    <div class="install-resource-fields">
                                        <div class="df ai-c install-resource-toggle">
                                            <a-switch v-model="item.resourceNoLimit" :disabled="formReadOnly || (batchCapture && !item.startParams.some(p => isResourceParam(p) && !p.hidden && !p.lock))" />
                                            <span class="ml-10">不限制资源</span>
                                        </div>
                                        <div class="install-resource-hint">开启后不限制资源。关闭后可填写，留空的项目仍不限制。</div>
                                        <!-- Reset the form item's cached validation when the limit switch changes. -->
                                        <template v-for="(sp,index) in item.startParams" :key="(sp.param || sp.name) + ':' + item.resourceNoLimit">
                                            <a-form-item v-if="isResourceParam(sp) && !sp.hidden" :label="sp.title" :field="'startParams['+index+'].value'"
                                                label-align="left" :label-col-props="{flex:'0 0 64px'}" :wrapper-col-props="{flex:'1'}"
                                                v-bind="paramValidation(sp, item)">
                                                <a-input v-model="sp.value" :disabled="item.resourceNoLimit || sp.lock || formReadOnly"
                                                    :input-attrs="{'aria-label':sp.title, inputmode:'decimal'}" placeholder="不限制">
                                                    <template v-if="sp.unit" #append>{{ sp.unit }}</template>
                                                </a-input>
                                            </a-form-item>
                                        </template>
                                    </div>
                                </a-form-item>
                                <div v-for="(sp,index) in item.startParams" :key="sp.param || sp.name">
                                    <a-form-item v-if="!isResourceParam(sp) && !sp.hidden && ((batchCapture && sp.module_name) || !['%DOMAIN_HOST%', '%DOMAIN_URL%', '%DOMAIN_SSL_URL%'].includes(sp.values_text))" @change="testInstallStatus" :label="sp.title" :field="'startParams['+index+'].value'"
                                        v-bind="paramValidation(sp, item)">
                                        <template #label>
                                            <span class="form-label">{{sp.title}}</span>
                                        </template>
                                        <div class="fc df df-c">
                                            <div class="df" style="align-items:center;gap:8px">
                                                <a-input-password v-if="sp.type==='password' || sp.password" :disabled="sp.lock || formReadOnly" v-model="sp.value" :aria-label="sp.title" autocomplete="new-password" placeholder="请输入" />
                                                <a-input v-else-if="sp.type=='text'" v-model="sp.value" :input-attrs="{'aria-label':sp.title}" :disabled="sp.lock || formReadOnly" :spellcheck="false" placeholder="请输入" />
                                                <a-select v-else-if="sp.type=='pvc'" :model-value="sp.value" @update:model-value="v => sp.value = v ?? ''" :disabled="sp.lock || formReadOnly" :allow-clear="!sp.required" placeholder="请选择存储分区">
                                                    <a-option v-for="storage in storages" :key="storage.name" :label="storage.name" :value="storage.name" />
                                                </a-select>
                                                <a-textarea v-else-if="sp.type=='textarea'" v-model="sp.value" :aria-label="sp.title" :disabled="sp.lock || formReadOnly" placeholder="请输入" :auto-size="{minRows: 2, maxRows: 20}"/>
                                                <a-select v-else-if="sp.type=='multiselect'" :aria-label="sp.title" :model-value="sp.value ? String(sp.value).split(',') : []" multiple :disabled="sp.lock || formReadOnly" placeholder="请选择" @update:model-value="value => { sp.value = value.join(','); testInstallStatus(); }">
                                                    <a-option v-for="opt in sp.options" :key="opt" :label="opt" :value="opt" />
                                                </a-select>
                                                <a-select v-else-if="sp.type=='select'" :aria-label="sp.title" :model-value="sp.value" @update:model-value="v => sp.value = v ?? ''" :allow-clear="sp.allowClear" :disabled="sp.lock || formReadOnly" :spellcheck="false" placeholder="请选择">
                                                    <a-option v-for="opt in sp.options" :key="opt" :label="opt" :value="opt" />
                                                </a-select>
                                                <span v-if="sp.unit" style="flex-shrink:0">{{ sp.unit }}</span>
                                            </div>
                                            <div v-if="sp.type=='storage'" class="df">
                                                <a-select v-if="sp.form&&sp.form.storageClassName" v-model="sp.form.storageClassName.value" :disabled="sp.form.storageClassName.lock || formReadOnly" @change="sp.value=sp.form.storageClassName.value+(sp.form.storageSize?.value || '')" placeholder="请选择">
                                                    <a-option v-for="opt in storageClassNames" :key="opt" :label="opt" :value="opt"></a-option>
                                                </a-select>
                                                <a-input v-if="sp.form&&sp.form.storageSize" v-model="sp.form.storageSize.value" :disabled="sp.form.storageSize.lock || formReadOnly" type="number" :spellcheck="false" placeholder="请填写存储大小" class="ml-20">
                                                    <template #append>Gi</template>
                                                </a-input>
                                                <custom-checkbox v-if="sp.form&&sp.form.storageRwMode" v-model="sp.form.storageRwMode.value" :disabled="sp.form.storageRwMode.lock || formReadOnly" checked-value="ReadWriteMany" unchecked-value="ReadWriteOnce" class="ml-20 df-s0">多写</custom-checkbox>
                                            </div>
                                            <div v-if="sp.description" class="mt-4 c-aa">{{sp.description}}</div>
                                        </div>
                                    </a-form-item>
                                </div>
                                <a-empty v-if="!item.warning && !item.domainGroups?.length && !item.startParams.some(sp=>!sp.hidden) && !item.requirePvc && !item.requireBuild && !item.requireParentReleaseName" class="install-empty" description="没有配置项" />
                            </a-form>
                        </div>
                    </a-tab-pane>
                </a-tabs>
                <div v-if="!batchCapture" class="df ai-c jc-b mt-30">
                    <a-button @click="prevStep">上一步</a-button>
                    <a-button type="primary" @click="nextStep">{{ isCaptureMode && form.activeIdentifie==form.installForm?.[form.installForm.length-1] ? '保存配置' : '下一步' }}</a-button>
                </div>
            </div>
            <div v-else-if="step==3">
                <div>
                    <div class="df df-c ai-c">
                        <icon-check-circle-fill v-if="complete.status==1" role="img" aria-label="安装成功" style="font-size:80px;color:rgb(var(--green-6));" />
                        <icon-close-circle-fill v-else-if="complete.status==2" role="img" aria-label="安装失败" class="c-red" style="font-size:80px;" />
                        <IconQuestionCircle v-else-if="complete.status==4" style="font-size:80px;color:rgb(var(--orange-6));" />
                        <img v-else src="@/assets/image/loading.png" style="width:60px; height:auto;" class="loader" alt="" />
                        <div v-if="complete.status === 4 || (complete.status === 3 && complete.message)" class="fs-18 mt-16 c-99">
                            <div v-if="complete.status==4">任务结果无法确认</div>
                            <div v-if="complete.message" class="mt-12">{{complete.message}}</div>
                        </div>
                    </div>
                    <div class="task mt-20">
                        <a-tabs v-if="complete.job" type="card-gutter" class="zpkinstalltabs" style="padding-top:20px;">
                            <a-tab-pane key="install" :title="info.title || identifie || releaseName">
                                <div class="item df ai-c">
                                    <div class="fc df ai-c" style="overflow:hidden;">
                                        <span class="df-s0 c-blue cursor" :title="complete.job.name" @click="openLog(complete.job)">helm安装</span>
                                        <span class="fc ml-20 c-99 txt-overhidden cursor" :title="[complete.job.jobState?.text, complete.job.jobState?.reason, complete.job.log].filter(Boolean).join(' · ')" @click="openLog(complete.job)">
                                            <span :class="{'c-red':complete.job.jobState?.error}">{{ complete.job.jobState?.text || (complete.job.phase === 'deployed' ? '已完成' : complete.job.phase === 'failed' ? '任务失败' : '等待任务启动') }}</span>
                                            <span v-if="complete.job.jobState?.reason && (complete.job.jobState.error || !complete.job.log)"> · {{ complete.job.jobState.reason }}</span>
                                            <span v-if="complete.job.log"> · {{ complete.job.log }}</span>
                                        </span>
                                    </div>
                                    <div class="df-s0 ml-20">
                                        <template v-if="complete.job.phase === 'deployed'">
                                            <icon-check-circle-fill class="c-green" />
                                            <span class="ml-6">正常</span>
                                        </template>
                                        <template v-else-if="complete.job.phase === 'failed'">
                                            <icon-close-circle-fill class="c-red" />
                                            <span class="ml-6">失败</span>
                                        </template>
                                        <span v-else-if="complete.job.phase === 'unknown'">结果未知</span>
                                        <template v-else>
                                            <icon-loading />
                                            <span class="ml-6">执行中...</span>
                                        </template>
                                    </div>
                                </div>
                            </a-tab-pane>
                        </a-tabs>
                    </div>
                    <div class="mt-20 df ai-c jc-c">
                        <a-button type="outline" @click="$router.push('/app/appgroup/'+appGroup+(isHelm?'/helm/detail':''))">管理应用</a-button>
                        <a-button type="primary" class="ml-20" @click="goBackList" >返回列表</a-button>
                        <a-button v-if="complete.status==2 || complete.status==4" class="ml-20" type="primary" @click="rebuild">重新部署</a-button>
                    </div>
                </div>
            </div>
        </div>
        <template v-if="!batchCapture">
        <zone-drawer :show="sdShow" @close="closeSD"></zone-drawer>
        <jobLog installation title="安装日志" :show-tabs="false" :namespace="logs.namespace" :show="logs.show" :name="logs.name" @close="logs.show=false"></jobLog>
        <imageform-drawer :show="imgShow" @close="closeIMG"></imageform-drawer>
        </template>
    </div>
</template>

<script>
import { logicalGroupName, getAppGroupTitle, appGroupIdentity, clusterGroupName, groupPath, groupListPath, getAppGroupApi } from '@/utils/appgroup';
import { panelApi } from '@/utils/api';
import { installParamDefaults } from '@/utils/app-install-params';
import { isResourceParam, resourceParamValue, resourceParamError } from '@/utils/app-install-resources';
import { k8sproxy } from '@/utils/api';
import {
    getAppGroupApplicationType,
    getAppGroupIdentifie,
    getAppGroupListRouteName,
} from '@/utils/appgroup';

import axios from 'axios';
import { showRepoHtmlNotice } from '@/utils/app-install-notice';
import { useNamespaceStore,useLoadingStore } from '@/store';
import zoneDrawer from '@/views/storage/zone-drawer.vue';
import imageformDrawer from '@/views/config/sercet/imageform-drawer.vue';
import jobLog from '@/components/job-log.vue';
import customCheckbox from './custom-checkbox.vue';
import { getK8sinfo, getUserInfo } from '@/utils/auth';
import { loadDomainWhiteList } from '@/utils/domain-white-list';
import shortuuid from 'short-uuid';
import domainParseAlert from '@/components/domain-parse-alert.vue';
import InstallDomainGroups from '@/components/install-domain-groups.vue';
import { createDomainGroups, domainBindings, domainGroupEnvs, domainGroupError, domainHost, syncDefaultDomainGroups } from '@/utils/app-install-domain-group-values';

// 安装进度摘要：启动阶段来自 Pod 状态，终态优先使用 Job 条件。
function installJobStatus(job, pod, events = []) {
    const condition = job?.status?.conditions?.find(c => c.status === 'True' && ['Failed', 'Complete'].includes(c.type));
    if (condition) return { text: condition.type === 'Complete' ? '已完成' : '任务失败', error: condition.type === 'Failed', reason: condition.message || condition.reason || '' };
    const latest = [...events].sort((a, b) => new Date(b.lastTimestamp || b.eventTime || b.metadata?.creationTimestamp || 0) - new Date(a.lastTimestamp || a.eventTime || a.metadata?.creationTimestamp || 0));
    if (!pod) {
        const warning = latest.find(e => e.type === 'Warning');
        return { text: warning ? '安装任务启动受阻' : '正在准备安装任务', error: Boolean(warning), reason: warning?.message || '' };
    }
    const status = pod.status || {};
    if (status.phase === 'Succeeded') return { text: '已完成', error: false, reason: '' };
    const states = [...(status.initContainerStatuses || []), ...(status.containerStatuses || [])];
    const waiting = states.find(c => c.state?.waiting && !['ContainerCreating', 'PodInitializing'].includes(c.state.waiting.reason));
    if (waiting) {
        const state = waiting.state.waiting;
        const imageError = ['ErrImagePull', 'ImagePullBackOff', 'InvalidImageName'].includes(state.reason);
        return { text: imageError ? '镜像拉取失败' : '安装任务启动异常', error: true, reason: state.message || state.reason };
    }
    const terminated = states.find(c => c.state?.terminated?.exitCode > 0);
    if (terminated || status.phase === 'Failed') return { text: '安装任务执行失败', error: true, reason: terminated?.state.terminated.message || terminated?.state.terminated.reason || status.message || status.reason || '' };
    const scheduled = status.conditions?.find(c => c.type === 'PodScheduled' && c.status === 'False');
    if (scheduled) return { text: '等待分配安装资源', error: scheduled.reason === 'Unschedulable', reason: scheduled.message || scheduled.reason || '' };
    const initializing = status.conditions?.some(c => c.type === 'Initialized' && c.status === 'False');
    if (status.phase === 'Running' && !initializing && !states.some(c => c.state?.waiting)) return { text: '运行中', error: false, reason: '' };
    const event = latest[0];
    return { text: event?.reason === 'Pulling' ? '正在准备安装环境' : '正在启动安装任务', error: event?.type === 'Warning', reason: event?.message || '' };
}

export default {
    props: ['is_component','path_identifie','version','release_name','start_params','install_params','validation','disabled'],
    emits: [ 'complete', 'configured', 'capture-change', 'manifestTypeChange' ],
    data(){
        return {
            registryAuthorization: '',
            registryCredentialHost: '',
            registryLogin: {autoLoginTarget:'',required:false, registry:'', repository:'', secrets:[], secret:'', username:'', password:'', save:false, error:'', loading:false},
            namespaceActive: '',
            loadingCapture: false,
            captureError: '',
            installedOptions: [],
            validatingCapture: false,
            infoversion: '',
            mirror: [],
            storages: [],
            whiteList: [],
            identifie: '',
            step: 1,
            info: {},
            path: '',
            releaseName: '',
            domain: '',
            form: {
                fullDomain: '',
                activeIdentifie: '',
                ingressDisabled: false,
                ingressHost: '',
                ingressHostPre: 'http://',
                installForm: [],
                ingressSeletorName: '',
                requireDomain: true,
                requireDomainHttps: false,
                ingressclass: '',
                forms: [],
                whiteDomain: 0,
            },
            configIngress: [],
            rely: {},
            ingressclassList: [],

            complete: {
                job: null,
            },
            installationName: '',
            installationReference: null,
            statusRequest: null,
            interval: null,
            status: 0,
            appname: '',

            svAnnotations: {}, // 暂存更新应用的annotations

            sdShow: false, // 新建存储的抽屉
            imgShow: false, // 新建镜像的抽屉
            logs: {
                show: false,
                name: '',
                namespace: '',
            },

            installAlert: {},
            crdNotice: {names: [], existingNames: [], expanded: false, error: '', upgrade: false},
            crdPreviewTimer: null,
            crdPreviewRequest: 0,
            pendingReleaseName: '',
            submittingInstall: false,
            dependencyReleaseBindings: {},
            appGroup: '',
            appManifestType: '',
            isHelm: false,

            rpList: {}, // requireParentReleaseName 列表
            storageClassNames: [],

            configConsole: {
                isConsole: false,
                domains: [],
                deployItems: [],
                canInput: false,
                isSelect: true,
            },

            volumesTypes: {
                nfs: 'NFS',
                emptyDir: '临时目录',
                hostPath: '主机目录',
                pvc: 'PVC',
                configmap: 'ConfigMap',
                secret: 'Secret',
            },

            thirdparty_cd_token: '',
			reinstallConfirmed: false,
			clusterInstallUnsupported: false,
        }
    },
    async created(){
        this.namespaceActive = this.installInputParams.namespace
            ? this.installInputParams.namespace
            : useNamespaceStore().namespace;
        this.init();
    },
    components: {
        domainParseAlert,
        jobLog,
        zoneDrawer,
        InstallDomainGroups,
        imageformDrawer,
        customCheckbox,
    },
    unmounted(){
        this.statusRequest = null;
        clearInterval(this.interval);
        clearTimeout(this.crdPreviewTimer);
    },
    watch: {
        step(){this.scheduleCRDPreview()},
        form: {deep: true, handler(){
            if (this.batchCapture && this.step === 2) {
                this.$emit('capture-change', this.buildConfigDraft());
            }
            this.scheduleCRDPreview();
        }},
        'configConsole.isSelect'(){this.scheduleCRDPreview()},
        registryAuthorization(){this.scheduleCRDPreview()},
        reinstallConfirmed(){this.scheduleCRDPreview()},
    },
    computed: {
        batchCapture(){
            return this.isCaptureMode && typeof this.installInputParams.bindInstall === 'function';
        },
        formReadOnly(){
            return !!this.disabled;
        },
        domainReadOnly(){
            return this.formReadOnly || (this.batchCapture && this.whiteList === null);
        },
        primaryForm(){
            return this.batchCapture ? this.form.forms.find(item => item.isRoot) : this.form.forms?.[0];
        },
        primaryDomainGroup(){
            return this.primaryForm?.domainGroups?.find(group => group.host);
        },
        installInputParams(){
            return this.is_component ? (this.install_params || {}) : (this.$route.query || {});
        },
        isCaptureMode(){
            return this.installInputParams.mode === 'capture';
        },
        clusterLevel(){
            return String(getK8sinfo()?.['w7.cc/is-ckm-req']) === 'true' ? 'sub' : 'main';
        },
        clusterInstallUnsupportedDescription(){
            return this.clusterLevel === 'sub'
                ? '该应用分类未开放子集群安装，请选择其他应用或切换集群。'
                : '该应用分类未开放主集群安装，请选择其他应用或切换集群。';
        },
    },
    methods: {
        paramValidation(field, item) {
            if (this.batchCapture && field.lock) return {};
            const rules = isResourceParam(field)
                ? [{ validator: (value, callback) => callback(resourceParamError(field, item.resourceNoLimit) || undefined) }]
                : [{ required: field.required, message: '内容不能为空' }, this.validator(field)];
            const errors = this.validation?.get(item.identifie);
            const help = field.type === 'storage' ? Object.values(field.form).map(f => errors?.get(f.name)).find(Boolean)
                : errors?.get(field.name);
            return help ? { rules, validateStatus: 'error', help } : { rules };
        },
        async resolveSourceRegistryLogin(error, reinstall){
            const login = this.registryLogin;
            const detail = error.response.data.data || {};
            login.registry = detail.registry || '';
            login.repository = detail.repository || '';
            const target = login.registry + '/' + login.repository;
            // Retry once with the matched Secret; a rejected retry must show the login form.
            if(!this.registryAuthorization && login.autoLoginTarget !== target){
                login.autoLoginTarget = target;
                login.loading = true;
                try{
                    await this.loadSourceRegistrySecrets();
                    if(login.secret && login.username && login.password){
                        this.setSourceRegistryAuthorization();
                        if(await this.getInfo(reinstall)){
                            login.required = false;
                            login.error = '';
                            return true;
                        }
                        login.required = true;
                        login.error ||= '无法验证已有仓库登录配置，请重试或使用其他账号';
                        this.step = 0;
                        return false;
                    }
                }finally{login.loading = false}
            }
            login.required = true;
            if(this.registryAuthorization){login.error = error.response.data.error || '账号没有拉取权限'}
            this.step = 0;
            return false;
        },
        setSourceRegistryAuthorization(){
            const login = this.registryLogin;
            this.registryAuthorization = 'Basic '+btoa(String.fromCharCode(...new TextEncoder().encode(login.username+':'+login.password)));
            this.registryCredentialHost = login.registry;
        },
        async loadSourceRegistrySecrets(){
            try{
                const {data} = await k8sproxy.get('/api/v1/namespaces/'+this.namespaceActive+'/secrets?fieldSelector=type=kubernetes.io/dockerconfigjson');
                const matches = [];
                const registry = this.registryLogin.registry;
                const namespace = this.registryLogin.repository.split('/')[0];
                for(const secret of data?.items || []){
                    let config;
                    try{config = JSON.parse(atob(secret.data?.['.dockerconfigjson'] || ''))}catch{continue}
                    let storedNamespace = '';
                    try{storedNamespace=atob(secret.data?.namespace || '')}catch{continue}
                    for(const [address, account] of Object.entries(config.auths || {})){
                        let source;
                        try{source = new URL(address.includes('://') ? address : 'https://'+address)}catch{continue}
                        if(source.host !== registry){continue}
                        const scope = source.pathname.replace(/^\/+|\/+$/g,'');
                        const credentialNamespace = storedNamespace || (scope === 'v1' ? '' : scope);
                        const priority = credentialNamespace === namespace ? 2 : (credentialNamespace ? 0 : 1);
                        let username = account.username || '', password = account.password || '';
                        if(!username && account.auth){
                            try{const decoded=atob(account.auth); const colon=decoded.indexOf(':'); if(colon<0){continue} username=decoded.slice(0,colon);password=decoded.slice(colon+1)}catch{continue}
                        }
                        if(!username || !password){continue}
                        matches.push({key:secret.metadata.name+'@'+address,name:secret.metadata.name,username,password,priority});
                    }
                }
                // Namespace metadata only ranks candidates; the source registry checks pull access.
                matches.sort((a,b)=>b.priority-a.priority);
                this.registryLogin.secrets = matches;
                if(matches.length){this.registryLogin.secret=matches[0].key;this.selectSourceRegistrySecret(matches[0].key)}
            }catch(error){this.registryLogin.error='读取镜像仓库登录配置失败，请手动输入账号密码'}
        },
        selectSourceRegistrySecret(key){
            const account=this.registryLogin.secrets.find(item=>item.key===key);
            this.registryLogin.username=account?.username || '';
            this.registryLogin.password=account?.password || '';
        },
        async loginSourceRegistry(){
            const login=this.registryLogin;
            if(!login.username || !login.password){login.error='请输入用户名和密码';return}
            login.loading=true;login.error='';
            try{
                this.setSourceRegistryAuthorization();
                this.step=1;
                if(!await this.init()){this.step=0;return}
                login.required=false;
                if(login.save && !login.secret){
                    const name='zpk-source-'+this.createName();
                    const config={auths:{[login.registry]:{username:login.username,password:login.password,auth:this.registryAuthorization.slice(6)}}};
                    const encode=value=>btoa(String.fromCharCode(...new TextEncoder().encode(value)));
                    await k8sproxy.post('/api/v1/namespaces/'+this.namespaceActive+'/secrets',{
                        apiVersion:'v1',kind:'Secret',metadata:{name},type:'kubernetes.io/dockerconfigjson',
                        data:{'.dockerconfigjson':encode(JSON.stringify(config)),namespace:encode(login.repository.split('/')[0])},
                    });
                    login.save=false;
                }
            }catch(error){login.required=true;login.error=error?.response?.data?.error || '仓库登录配置保存失败';this.step=0}
            finally{login.loading=false}
        },
        isResourceParam,
        hasOwn(object, key){
            return Object.prototype.hasOwnProperty.call(object || {}, key);
        },
        decodeInstallParam(value){
            let result = String(value ?? '');
            try{
                result = decodeURIComponent(result);
            }catch{}
            return result;
        },
        setAppManifestType(appGroupOrApplicationType){
            const applicationType = typeof appGroupOrApplicationType === 'string'
                ? appGroupOrApplicationType
                : getAppGroupApplicationType(appGroupOrApplicationType);
            if(this.appManifestType === applicationType){return}
            this.appManifestType = applicationType;
            this.$emit('manifestTypeChange', applicationType);
        },
        parseModuleInstallParams(value){
            if(value && typeof value === 'object' && !Array.isArray(value)){
                return value;
            }
            if(typeof value !== 'string' || !value){return {}}
            try{
                return JSON.parse(this.decodeInstallParam(value));
            }catch{
                return {};
            }
        },
        capturedInstallOption(identifie){
            if(!this.isCaptureMode){return null}
            const options = this.batchCapture ? this.installedOptions : this.installInputParams.installOptions;
            return (options || []).find(item=>{
                return this.normalizeDependencyIdentifie(item?.identifie) === this.normalizeDependencyIdentifie(identifie);
            }) || null;
        },
        capturedStartParamValues(identifie){
            const option = this.capturedInstallOption(identifie);
            return Object.fromEntries((option?.envKv || option?.envkv || []).map(item=>[item.name,item.value]));
        },
        moduleInstallParams(identifie, index){
            const input = this.installInputParams || {};
            const modules = input.modules && typeof input.modules === 'object' ? input.modules : {};
            const capturedOption = this.capturedInstallOption(identifie);
            const captured = capturedOption ? {
                enabled: Number(capturedOption.replicas || 0) > 0,
                pvcName: capturedOption.pvcname || '',
                parentReleaseName: capturedOption.parentReleaseName || '',
                dockerRegistrySecretName: capturedOption.dockerRegistrySecretName || '',
                preSubPath: capturedOption.preSubPath,
                volumes: capturedOption.volumes,
                volumesMounts: capturedOption.volumesMounts,
                annotations: capturedOption.annotations,
            } : {};
            const hasDirect = this.hasOwn(input, identifie);
            const hasModule = this.hasOwn(modules, identifie);
            const direct = this.parseModuleInstallParams(hasDirect ? input[identifie] : null);
            const module = this.parseModuleInstallParams(hasModule ? modules[identifie] : null);
            const values = {...captured, ...direct, ...module};
            let provided = Boolean(capturedOption) || (this.is_component ? hasDirect : Boolean(input[identifie])) || hasModule;
            if(Number(index) === 0){
                ['pvcName','preSubPath'].forEach(key=>{
                    if(this.hasOwn(input, key)){
                        values[key] = input[key];
                        provided = true;
                    }
                });
            }
            return {
                provided,
                enabled: capturedOption ? Boolean(values.enabled) : values.enabled !== false,
                values,
            };
        },
        startParamOverrides(identifie, index){
            const input = this.installInputParams || {};
            const moduleParams = this.moduleInstallParams(identifie, index).values;
            const inputStartParams = input.startParams || input.start_params || {};
            const moduleStartParams = moduleParams.startParams || moduleParams.start_params || {};
            return {
                ...(this.start_params || {}),
                ...(inputStartParams && typeof inputStartParams === 'object' ? inputStartParams : {}),
                ...(moduleStartParams && typeof moduleStartParams === 'object' ? moduleStartParams : {}),
            };
        },
        applyStartParamOverrides(form, index){
            const overrides = this.startParamOverrides(form.identifie, index);
            form.startParams?.forEach(param=>{
                if(param.type === 'storage'){
                    Object.values(param.form || {}).forEach(storageParam=>{
                        if(!this.hasOwn(overrides, storageParam.name)){return}
                        storageParam.value = String(overrides[storageParam.name] ?? '');
                        storageParam.lock = true;
                    });
                    return;
                }
                if(!this.hasOwn(overrides, param.name)){return}
                param.value = String(overrides[param.name] ?? '');
                param.lock = true;
            });
        },
        async mainAppTest(){
            this.testModuleNames();
            await this.getAppgroups();
            this.form.forms.map(i=>{
                if(i.requireParentReleaseName){
                    i.parentReleaseName = this.rpList?.[i.parentIdentifie]?.[0]?.name || '';
                }
            })
        },
        selectDomain(){
            let url = this.configConsole.domains?.find(i=>i.deployItemId==this.form.fullDomain)?.siteUrl || '';
            if (!url) return;
            this.form.ingressHostPre = url.match(/^https?:\/\//)?.[0] || '';
            this.form.ingressHost = url.replace(/^https?:\/\//,'') || '';
            this.form.auto_ssl = this.form.ingressHostPre == 'https://';
            this.syncConsoleDomainGroup();
        },
        async init(reinstall = false){
			if(!reinstall){
				this.reinstallConfirmed = false;
			}
            if(this.is_component){
                this.path = this.path_identifie;
                this.releaseName = this.release_name || this.installInputParams.releaseName || this.installInputParams.releasename || '';
            }else{
                // 已收藏的旧升级地址只在 default 使用，原参数值就是该组的对象名。
                this.appGroup = this.$route.query.groupName || this.$route.query.releasename || '';
                this.releaseName = '';
                if(this.$route.query.installNamespace){
                    this.namespaceActive = this.$route.query.installNamespace;
                }
                this.path = decodeURIComponent(this.$route.query.path);
                // 跳转到安装完成
                if(this.$route.query.completeName){
                    this.step = 3;
                    this.installationName = this.$route.query.installationName || '';
                    this.complete.previousId = this.$route.query.previousInstallId || '';
                    this.complete.previousGeneration = Number(this.$route.query.previousGeneration) || 0;
                    if(!this.installationName){
                        await this.getInfo();
                    }
                    this.getStatus(this.$route.query.completeName);
                    return;
                }
            }
            if(this.registryAuthorization){
                let source;
                try{source=new URL(this.path)}catch{}
                if(source?.host!==this.registryCredentialHost){
                    this.registryAuthorization='';this.registryCredentialHost='';
                    Object.assign(this.registryLogin,{autoLoginTarget:'',required:false,username:'',password:'',secrets:[],secret:''});
                }
            }
            this.loadingCapture = this.batchCapture;
            this.captureError = '';
            try {
                if (!this.batchCapture) {
                    await this.getToken();
                    await this.getStorage();
                    await this.getWhiteList();
                }
                if (!await this.getInfo(reinstall)) return false;
            } finally {
                this.loadingCapture = false;
            }
            if (this.batchCapture) {
                this.nextStep();
                this.form.activeIdentifie = this.form.forms.find(item => !item.error)?.identifie || this.form.activeIdentifie;
                return true;
            }
            await this.getMirror();
            await this.getIngressclassList();
            // 第一步域名
            const configuredDomain = this.installInputParams.domain || this.installInputParams.ingressHost;
            this.form.dnsProfileId = this.installInputParams.dnsProfileId || '';
            this.form.autoResolve = this.installInputParams.autoResolve || false;
            if(configuredDomain){
                let domain = this.decodeInstallParam(configuredDomain);
                let match = domain.match(/^(http(s)?:\/\/)(.*)$/)
                if(match){
                    this.form.ingressHostPre = match[1];
                    this.form.ingressHost = match[3];
                    this.form.auto_ssl = this.form.ingressHostPre == 'https://';
                }else{
                    this.form.ingressHost = domain;
                    this.form.ingressHostPre = this.installInputParams.ingressForceHttps ? 'https://' : 'http://';
                    this.form.auto_ssl = Boolean(this.installInputParams.ingressForceHttps);
                }
                this.whiteList = [];
                this.form.ingressDisabled = !this.isCaptureMode;
                this.configConsole.isSelect = false;
            }else{
                if(this.form.requireDomain && this.whiteList?.length && this.whiteList?.[this.form.whiteDomain]?.prefixRandom && !this.form.ingressHost){
                    this.form.ingressHost = this.createShortUuid();
                }
            }
            if(this.installInputParams.ingressSeletorName){
                this.form.ingressSeletorName = this.installInputParams.ingressSeletorName;
            }
            if(this.installInputParams.ingressClass){
                this.form.ingressclass = this.installInputParams.ingressClass;
            }
            const defaultGroup = this.form.forms?.[0]?.domainGroups?.find(group=>group.param === 'default');
            if(defaultGroup && (configuredDomain || this.form.ingressHost)){
                const zone = !configuredDomain && !this.configConsole.isConsole && this.whiteList[this.form.whiteDomain]?.domain;
                Object.assign(defaultGroup, {host: domainHost(this.form.ingressHost + (zone ? '.' + zone : '')), autoSSL: defaultGroup.forceSSL || this.form.auto_ssl, dnsProfileId: this.form.dnsProfileId, autoResolve: !!this.form.autoResolve, hostLocked: this.form.ingressDisabled});
            }
            this.nextStep();
            return true;
        },
        
        getToken(){
            return panelApi.get("/auth/console/info",{noAlert:true}).then(res=>{
                let thirdparty_cd_token = res?.data?.thirdparty_cd_token;
                this.thirdparty_cd_token = thirdparty_cd_token;
            }).catch(()=>{});
        },
        async getWhiteList(){
            try { this.whiteList = await loadDomainWhiteList(); }
            catch (error) { this.$message.error('域名白名单加载失败'); throw error; }
        },
        async rebuild(){
            this.statusRequest = null;
            clearInterval(this.interval);
            this.step = 1;
            let token = '';
            let clusterId = '';
            try{
                let {data} = await panelApi.get('/auth/console/info?code=test');
                token = data.thirdparty_cd_token;
                clusterId = data.cluster_id;
            }catch{}
            await this.$router.push({query:{
                path: this.path,
                groupName: this.appGroup || this.$route.query.completeName,
                installNamespace: this.namespaceActive,
                domain: this.domain,
                insClusterId: clusterId,
                thirdpartyCDToken: token,
                zipUrl: this.$route.query.zipUrl || '',
            }});
            return this.init();
        },
        testInstallStatus(){
            this.installAlert[this.form.activeIdentifie]?.forEach((item,index)=>{
                if(item.required || item.isInstall){return}
                let mn = item.name;
                let arr = this.form.forms?.find(i=>i.identifie==this.form.activeIdentifie)?.startParams?.filter(i=>i.module_name==mn) || [];
                if(!arr.length){return}
                let allReplace = true;
                arr.map(i=>{
                    if(i.values_text==i.value){allReplace = false;}
                });
                this.installAlert[this.form.activeIdentifie][index].allReplace = allReplace;
            });
        },
        normalizeDependencyIdentifie(value){
            return String(value || '').trim().toLowerCase().replaceAll('_','-');
        },
        normalizeDependencyParamName(value){
            return String(value || '').trim();
        },
        isDependencyPVCName(value){
            return this.normalizeDependencyParamName(value).toUpperCase()=='PVC_NAME';
        },
        getFormStartParamFields(form){
            let result = [];
            (form?.startParams || []).forEach(param=>{
                if(param?.type=='storage' && param.form){
                    result.push(...Object.values(param.form));
                    return;
                }
                result.push(param);
            });
            return result;
        },
        getModuleStartParamValue(form,name){
            const sourceName = this.normalizeDependencyParamName(name);
            const fields = this.getFormStartParamFields(form);
            const param = fields.find(item=>{
                return this.normalizeDependencyParamName(item?.name)==sourceName;
            }) || fields.find(item=>item?.values_text===`%${sourceName}%`);
            if(!param){return this.isDependencyPVCName(sourceName) ? form?.pvcname : undefined}
            if(param.values_text=='%STORAGE_SIZE%'){
                return param.value ? String(param.value).replace(/Gi$/i,'') : param.value;
            }
            return param.value;
        },
        findConfigModuleForm(moduleName,currentForm = null){
            const normalizedModuleName = this.normalizeDependencyIdentifie(moduleName);
            if(!normalizedModuleName){return null}
            return (this.form.forms || []).find(item=>{
                return item!==currentForm
                    && this.normalizeDependencyIdentifie(item?.identifie)==normalizedModuleName;
            }) || null;
        },
        syncModuleStartParams(showMessage = true, endIndex = null){
            const forms = this.form.forms || [];
            const lastIndex = endIndex===null ? forms.length-1 : endIndex;
            for(let index=0; index<=lastIndex; index++){
                const current = forms[index];
                if(!current || (!current.requireInstall && !current.isInstall)){continue}
                for(const param of this.getFormStartParamFields(current)){
                    if(!param?.module_name){continue}
                    const sourceForm = this.findConfigModuleForm(param.module_name,current);
                    if(!sourceForm){continue}
                    const valuesText = String(param.values_text || '');
                    const template = /%([^%]+)%/.test(valuesText) ? valuesText : (param.name ? `%${param.name}%` : '');
                    const placeholders = [...template.matchAll(/%([^%]+)%/g)];
                    if(!placeholders.length){continue}
                    let message = '';
                    if(!sourceForm.requireInstall && !sourceForm.isInstall){
                        message = `${current.name || current.identifie} 依赖的 ${sourceForm.name || sourceForm.identifie} 尚未启用`;
                    }
                    let missingName = '';
                    const value = template.replace(/%([^%]+)%/g,(match,name)=>{
                        const sourceValue = this.getModuleStartParamValue(sourceForm,name);
                        if(sourceValue===undefined || sourceValue===null || sourceValue===''){
                            missingName = name;
                            return match;
                        }
                        return String(sourceValue);
                    });
                    if(!message && missingName){
                        message = `${sourceForm.name || sourceForm.identifie} 未提供启动参数 ${missingName}`;
                    }
                    if(message){
                        if(showMessage){this.$message.warning(message)}
                        return false;
                    }
                    param.value = value;
                    param.lock = true;
                    if(this.isDependencyPVCName(param.name)){
                        current.pvcname = value;
                        current.pvcDisabled = true;
                    }
                }
            }
            return true;
        },
        openLog(job){
            this.logs = {show:true, name:job.name, namespace:job.namespace || this.namespaceActive};
        },
        getAppgroups(){
            return k8sproxy.get(groupListPath(this.namespaceActive)).then(res=>{
                let items = res?.data?.items || [];
                let o = {};
                items.map(i=>{
                    let identifie = getAppGroupIdentifie(i).replaceAll('-','_');
                    if(!identifie){return}
                    o[identifie] = o[identifie] || [];
                    o[identifie].push({
                        name: logicalGroupName(i),
                        title: getAppGroupTitle(i),
                    });
                });
                this.rpList = o;
                // console.log('rplist',this.rpList);
            })
        },
        createModuleForms(modules){
            return modules?.map((i,index)=>{
                if(this.batchCapture ? i.isRoot : index==0){
                    this.configIngress = i.ingress || [];
                    if(i.ingress?.length){
                        this.form.ingressSeletorName = i.ingress[0].name;
                    }
                    this.form.requireDomain = i.requireDomain;
                    this.form.requireDomainForce = i.requireDomainForce;
                    this.form.requireDomainHttps = i.requireDomainHttps || false;
                    i.requireDomainHttps && (this.form.ingressHostPre = 'https://');
                    this.form.auto_ssl = this.form.ingressHostPre == 'https://';
                }
                const overrides = this.startParamOverrides(i.identifie, index);
                const capturedValues = this.capturedStartParamValues(i.identifie);
                let startParams = [];
                i?.startParams?.map(j=>{
                    const defaults = installParamDefaults(j);
                    let value = defaults.value;
                    const hasOverride = this.hasOwn(overrides, j.name);
                    const hasCapturedValue = this.hasOwn(capturedValues, j.name);
                    if(hasOverride){
                        value = String(overrides[j.name] ?? '');
                    }else if(hasCapturedValue){
                        value = String(capturedValues[j.name] ?? '');
                        if(j.values_text === '%STORAGE_SIZE%'){
                            value = value.replace(/Gi$/i,'');
                        }
                    }
                    // Render the supplied PVC selector parameter without changing the parameter list.
                    if(j.values_text=='%PVC_NAME%' && !j.module_name){
                        startParams.push({
                            ...j,
                            type: 'pvc',
                            value: hasOverride || hasCapturedValue ? value : (j.required ? (this.storages?.find(storage=>storage.isDefault)?.name || this.storages?.[0]?.name || '') : ''),
                            lock: j.lock || hasOverride,
                        });
                        return;
                    }
                    // 存储设备
                    if(j.values_text=='%STORAGE_SIZE%' || j.values_text=='%STORAGE_CLASS_NAME%' || j.values_text=='%STORAGE_RW_MODE%'){
                        let find = startParams.find(i=>i.type=='storage');
                        let names = {
                            '%STORAGE_SIZE%': 'storageSize',
                            '%STORAGE_CLASS_NAME%': 'storageClassName',
                            '%STORAGE_RW_MODE%': 'storageRwMode',
                        }
                        let defaultVal = {
                            '%STORAGE_SIZE%': '1',
                            '%STORAGE_CLASS_NAME%': this.storageClassNames?.[0],
                            '%STORAGE_RW_MODE%': 'ReadWriteOnce',
                        }
                        if(find){
                            find.form[names[j.values_text]] = {
                                name: j.name,
                                value: hasOverride || hasCapturedValue ? value : defaultVal[j.values_text],
                                values_text: j.values_text,
                                lock: j.lock || hasOverride,
                                module_name: j.module_name,
                            }
                            find.value = find.form?.storageClassName?.value + find.form?.storageSize?.value;
                        }else{
                            let form = {};
                            form[names[j.values_text]] = {
                                name: j.name,
                                value: hasOverride || hasCapturedValue ? value : defaultVal[j.values_text],
                                values_text: j.values_text,
                                lock: j.lock || hasOverride,
                                module_name: j.module_name,
                            }
                            startParams.push({
                                ...j,
                                name: 'storage',
                                title: '存储设备',
                                type: 'storage',
                                form: form,
                                value: form[names[j.values_text]].value,
                                required: true,
                                module_name: j.module_name,
                                description: '',
                            });
                        }
                        return;
                    }
                    startParams.push({
                        ...j,
                        name: j.name,
                        title: j.title,
                        type: defaults.type,
                        options: defaults.options,
                        required: j.required || false,
                        value: value,
                        values_text: j.values_text || '',
                        module_name: j.module_name, // 模块名称
                        description: j.description,
                        lock: j.lock || hasOverride,
                    });
                })
                if (this.isCaptureMode && this.installInputParams.unlockVisibleParams === true) {
                    for (const param of startParams) {
                        if (param.hidden) continue;
                        // A storage group can mix local and referenced settings.
                        const fields = param.type === 'storage' ? Object.values(param.form) : [param];
                        for (const field of fields) field.lock = !!field.module_name;
                        param.lock = fields.every(field => field.lock);
                    }
                }
                let pvcname = i.requirePvc? (this.storages?.find(i=>i.isDefault)?.name || this.storages?.[0]?.name) : '';
                let registry = i.requireBuild? this.mirror?.[0]?.value : '';

                let volumes = i?.volumes || [];
                let volumesMounts = i?.volumesMounts || [];
                volumesMounts = volumesMounts.map(i=>{
                    let find = volumes.find(v=>v.name==i.name);
                    let type = '';
                    if(find?.emptyDir){ type = 'emptyDir'; }
                    if(find?.hostPath){type = 'hostPath';}
                    if(find?.persistentVolumeClaim){type = 'pvc';}
                    if(find?.nfs){type = 'nfs';}
                    if(find?.configMap){type = 'configmap';}
                    if(find?.secret){type = 'secret';}

                    return { ...i, type };
                })
                // 勾选可选安装
                const moduleParams = this.moduleInstallParams(i.identifie, index);
                let isInstall = moduleParams.provided && moduleParams.enabled;
                return {
                    index: index,
                    isRoot: this.batchCapture ? i.isRoot : index === 0,
                    error: this.batchCapture && i.error,
                    warning: this.batchCapture && i.warning,
                    requireParentReleaseName: i.requireParentReleaseName, // 需要主应用
                    parentReleaseName: '',
                    parentIdentifie: i.parentIdentifie, // 主应用
                    requireInstall: i.requireInstall, // 必须安装
                    requirePvc: i.requirePvc, // 必须有存储
                    requireBuild: i.requireBuild, // 必须有镜像仓库
                    registry: registry, // 镜像仓库
                    pvcname: this.batchCapture ? moduleParams.values.pvcName : pvcname, // 存储
                    storageDetailsExpanded: false,
                    volumesMounts: volumesMounts,
                    volumes: volumes,
                    isUpgrade: !this.batchCapture && i.isUpgrade,
                    supportCluster: i.supportCluster || 'all',

                    name: i.name, // 名称
                    identifie: i.identifie, // 标识
                    isInstall: isInstall, // 是否安装
                    domainGroups: createDomainGroups(i.ingress, {...capturedValues, ...overrides},
                        this.capturedInstallOption(i.identifie)?.domainGroups || moduleParams.values.domainGroups || [],
                        this.whiteList, {...i, inheritDefault: !this.batchCapture && index > 0}),
                    startParams: startParams, // 启动参数
                    resourceNoLimit: !startParams.some(param => isResourceParam(param) && this.hasOwn(capturedValues, param.name) && capturedValues[param.name] !== ''),
                    outModuleNames: i.outModuleNames || [], // 依赖应用
                    dependsOnes: i.dependsOnes || [],
                };
            }) || [];
        },
        async getInfo(reinstall = false){
            if(!this.is_component && this.$route.query.completeName){
                let {data} = await k8sproxy.get(getAppGroupApi(this.$route.query.completeName));
                this.info = {
                    ...this.info,
                    title: getAppGroupTitle(data),
                    icon: data?.spec?.info?.icon,
                }
                if(!this.is_component && !this.$route.query.domain){
                    let domain_apps = [];
                    try{
                        domain_apps = JSON.parse(data?.metadata?.annotations?.['w7panel.com/domains'])
                    }catch{}
                    let domain = domain_apps?.[0] || '';
                    this.domain = domain;
                }
                this.identifie = getAppGroupIdentifie(data);
                this.setAppManifestType(data);
                this.path = data.spec.install?.zpkUrl;
                const identity = appGroupIdentity(data, this.$route.query.completeName);
                this.namespaceActive = identity.namespace;
                this.appGroup = identity.groupName;
                this.releaseName = logicalGroupName(data);
                return true;
            }
            return panelApi.get('/zpk/config',{headers: this.registryAuthorization ? {'X-Registry-Authorization':this.registryAuthorization} : {}, params:{
                repoUrl: this.path,
                thirdpartyCDToken: this.installInputParams.thirdpartyCDToken,
                // Capture always needs the install schema, without upgrade locks.
                namespace: this.namespaceActive,
                groupName: this.isCaptureMode ? '' : this.appGroup,
                releaseName: this.isCaptureMode || this.appGroup ? '' : this.releaseName,
                reinstall,
            },noAlert:true}).then(async res=>{
                let modules = res?.data;
                let binding;
                if (this.batchCapture) {
                    if (!Array.isArray(modules) || !modules.length) throw new Error('未获取到制品配置，无法编辑');
                    binding = this.installInputParams.bindInstall(modules);
                    modules = binding.modules;
                    this.installedOptions = binding.installOptions;
                }
                if (!modules) return true;
                if (!this.isClusterInstallSupported(modules)) {
                    this.clusterInstallUnsupported = true;
                    return false;
                }
                this.clusterInstallUnsupported = false;
                this.applyDependencyReleaseBindings(modules);

                const i = this.batchCapture ? modules.find(m => m.isRoot) : modules[0];
                if (i) {
                    this.info = {
                        title: i.name,
                        icon: i.icon,
                    }
                    this.identifie = i.identifie;
                    this.setAppManifestType(i.packageType);

                    this.infoversion = i.version;
                    
                    this.configConsole.isConsole = i?.isConsole || false;
                    this.configConsole.deployItems = i?.deployItems || [];
                    this.configConsole.canInput = this.configConsole.deployItems.filter(i=>i.canDeploy).length > 0;
                    this.configConsole.domains = this.configConsole.deployItems.filter(i=>i.siteUrl).map(i=>{
                        return {
                            deployItemId: i.deployItemId,
                            siteUrl: i.siteUrl,
                            deployUrl: i.deployUrl,
                            releaseName: i.releaseName,
                            enabled: i.enabled,
                        }
                    });
                    if(this.configConsole.isConsole && !this.batchCapture){
                        this.form.auto_ssl = true;
                        this.form.ingressHostPre = 'https://';
                        if(this.configConsole.domains?.length){
                            this.form.fullDomain = this.configConsole?.domains?.[0]?.deployItemId || '';
                            this.selectDomain();
                        }
                    }
                }
                if(this.$route.query.completeName && !this.is_component){ return; }
                
                if (this.batchCapture) {
                    const fields = modules.flatMap(m => m.startParams || []).filter(p => !p.hidden && !p.module_name);
                    const loads = [];
                    if (modules.some(m => m.requirePvc) || fields.some(p => p.type === 'pvc' || p.values_text === '%PVC_NAME%')) {
                        loads.push(this.getStorage().catch(() => { this.storages = []; }));
                    }
                    if (fields.some(p => p.values_text === '%STORAGE_CLASS_NAME%')) loads.push(this.getStorageClasses());
                    if (modules.some(m => m.requireDomain || m.ingress?.length)) {
                        loads.push(this.getWhiteList().catch(() => { this.whiteList = null; }));
                    }
                    await Promise.all(loads);
                } else {
                    await this.getStorageClasses();
                }
                const forms = this.createModuleForms(modules);
                this.form.forms = forms;
                if (binding) {
                    this.form.ingressSeletorName = binding.ingressSeletorName || '';
                    const group = this.primaryForm?.domainGroups[0];
                    if (this.configConsole.isConsole && group) {
                        const selected = this.configConsole.domains.find(d => domainHost(d.siteUrl) === group.host);
                        this.form.fullDomain = selected?.deployItemId || '';
                        this.configConsole.isSelect = !!selected || !this.configConsole.canInput;
                        this.form.ingressHost = group.host;
                        this.form.auto_ssl = group.autoSSL;
                        this.form.dnsProfileId = group.dnsProfileId;
                        this.form.autoResolve = group.autoResolve;
                    }
                }
                this.syncInheritedDomainGroups();
                // Installed values already include resolved dependencies and storage.
                // Running upgrade detection would replace them with the last release.
                if(!binding && this.form.forms.find(i=>i.requireParentReleaseName)){
                    await this.getAppgroups();
                    this.form.forms.map(i=>{
                        if(i.requireParentReleaseName){
                            i.parentReleaseName = this.rpList?.[i.parentIdentifie]?.[0]?.name || '';
                        }
                    })
                }
                
                if (!binding) this.testModuleNames();
                this.filterInstall();
                if (binding) return true;

                const groupName = this.appGroup || clusterGroupName(this.namespaceActive, this.releaseName || res.data[0]?.releaseName);
                for(let i in res.data){
                    const deployName = res.data[i]?.deployName;
                    let identifie = res.data[i]?.identifie;
                    
                    let f = this.form.forms.find(form=>form.identifie==identifie);

                    if(groupName && deployName && !this.isCaptureMode){
                        
                        let { data } = await panelApi.get('/zpk/last-version/env',{params:{
                            groupName, name: deployName,
                            namespace: this.namespaceActive,
                        }}).catch(()=>({data:{}}));

                        f.isInstall = f.isInstall || (data.replicas==1);

                        let envs = data?.envs || {};
                        f.domainGroups = f.domainGroups.map(group=>{
                            const param = group.valueParam || (group.param === 'default' ? (this.hasOwn(envs,'DOMAIN_URL') ? 'DOMAIN_URL' : 'DOMAIN_SSL_URL') : group.param);
                            if(!this.hasOwn(envs,param)) return group;
                            const value = String(envs[param] ?? '');
                            const autoSSL = envs['domainGroups.'+group.param+'.autoSSL'];
                            return {...group, host: domainHost(value), hostLocked: true, inheritDefault: false, autoSSL: !group.sslPassthrough && (group.forceSSL || (autoSSL != null ? String(autoSSL) === 'true' : /^https:\/\//i.test(value))), dnsProfileId: envs['domainGroups.'+group.param+'.dnsProfileId'] || group.dnsProfileId};
                        });
    
                        if(data.preSubPath){ f.preSubPath = data.preSubPath; }
                        if(f.requirePvc && data.pvcName){
                            f.pvcname = data.pvcName;
                            f.pvcDisabled = true;
                        }
    
                        f?.startParams?.forEach(sp=>{
                            sp.value = envs?.[sp.name] || sp.value;
                            if(sp.type=='storage' && sp.form){
                                for(let sfIndex in sp.form){
                                    let spf = sp.form[sfIndex];
                                    if(spf.values_text=='%STORAGE_SIZE%' && envs?.[spf.name]){
                                        spf.value = envs?.[spf.name]?.replace(/[a-zA-Z]+$/,'');
                                        continue;
                                    }
                                    spf.value = envs?.[spf.name] || spf.value;
                                }
                            }
                        });
                        
                        if(i=='0' && this.configConsole.isConsole && this.form?.requireDomain && envs?.DOMAIN_URL){
                            let url = envs.DOMAIN_URL;
                            const domainGroup = f.domainGroups.find(group => group.param === 'DOMAIN_URL' || group.param === 'default');
                            this.form.auto_ssl = domainGroup ? !!domainGroup.autoSSL : /^https:\/\//i.test(url);
                            this.form.ingressHostPre = this.form.auto_ssl ? 'https://' : 'http://';
                            this.form.ingressHost = domainHost(url);
                            this.form.ingressDisabled = true;
                        }
                    }
                    
                    // 从参数获取 pvcname , presubpath
                    const moduleParams = this.moduleInstallParams(identifie, i).values;
                    if(Object.keys(moduleParams).length){
                        let querys = moduleParams;
                        if(this.hasOwn(querys,'pvcName')){
                            f.pvcname = querys.pvcName;
                            f.pvcDisabled = !this.isCaptureMode;
                        }
                        if(this.hasOwn(querys,'parentReleaseName')){
                            f.parentReleaseName = querys.parentReleaseName;
                        }
                        if(this.hasOwn(querys,'dockerRegistrySecretName')){
                            f.registry = querys.dockerRegistrySecretName;
                        }
                        if(this.hasOwn(querys,'preSubPath')){
                            f.preSubPath = querys.preSubPath;
                        }
                        if(Array.isArray(querys.volumes)){
                            f.volumes = querys.volumes;
                        }
                        if(Array.isArray(querys.volumesMounts)){
                            f.volumesMounts = querys.volumesMounts;
                        }
                        if(querys.annotations && typeof querys.annotations === 'object'){
                            this.svAnnotations[identifie] = querys.annotations;
                        }
                    }
                    this.applyStartParamOverrides(f, i);
                }
                this.syncModuleStartParams(false);
                // 更新应用，替换env
                if(!this.releaseName && res?.data?.[0]?.releaseName){ this.releaseName = res.data[0].releaseName; }
				return true;
            }).catch(async error=>{
                if(error?.response?.data?.code === 'ZPK_REGISTRY_AUTH_REQUIRED'){
                    return this.resolveSourceRegistryLogin(error, reinstall);
                }
                if (this.batchCapture) {
                    this.captureError = error?.response?.data?.error || error?.message || '获取安装配置失败';
                    return false;
                }
                if(this.handleRepoNotice(error, null, true)){return false}
				this.$message.error(error?.response?.data?.error || error?.message || '获取安装配置失败');
				return false;
            })
        },
        goBackList(){
            if(this.is_component){this.$emit('close'); return;}
            this.$router.push({name: getAppGroupListRouteName(this.appManifestType)});
        },
        goBackMarket(){
            if(this.is_component){this.$emit('close'); return;}
            if(window.history.length > 1){
                this.$router.back();
                return;
            }
            this.$router.push({name:'app-product-market'});
        },
		isClusterConfigSupported(config){
			const supportCluster = String(config?.supportCluster || 'all').trim();
			return supportCluster === 'all' || supportCluster === this.clusterLevel;
		},
		isClusterInstallSupported(configs){
			if(!Array.isArray(configs) || configs?.[0]?.isUpgrade){return true}
			return configs.every((item,index)=>{
				const moduleParams = this.moduleInstallParams(item?.identifie, index);
				const optionalEnabled = moduleParams.provided && moduleParams.enabled;
				if(index > 0 && !item?.requireInstall && !optionalEnabled){return true}
				return this.isClusterConfigSupported(item);
			});
		},
        closeIMG(v){
            this.imgShow = false;
            v && this.getMirror();
        },
        closeSD(v, name){
            this.sdShow = false;
            v && this.getStorage(name);
        },
        // 获取ingressclass列表
        async getIngressclassList(){
            let { data } = await k8sproxy.get('/apis/networking.k8s.io/v1/ingressclasses');
            this.ingressclassList = data?.items?.map(i=>i.metadata.name) || [];
            this.form.ingressclass = this.ingressclassList?.[0] || '';
        },
        switchChange(identifie){
			const item = this.form.forms.find(i=>i.identifie==identifie);
			if(item?.isInstall && !this.isClusterConfigSupported(item)){
				item.isInstall = false;
				this.$message.warning(`依赖应用“${item.title || item.name || identifie}”不支持当前集群等级，无法启用安装`);
			}
            this.form.installForm = this.form.forms.filter(i=>i.requireInstall || i.isInstall).map(i=>i.identifie);
			let isInstall = item?.isInstall;
            if(this.form.activeIdentifie==identifie && !isInstall){
                this.filterInstall();
            }
            this.syncModuleStartParams(false);
        },
        async startParamsFocus(sp){
            if(!sp.module_name||!/%\w+%/.test(sp.value)){return}
            if(sp.module_name!='w7_mysql5' && sp.module_name!='w7_mysql' && sp.module_name!='w7_redis'){return}
            let result = await this.testRely({identifie:sp.module_name, name:sp.module_name});
            if(result.installed===false){
                this.$emit('needInstall',{identifie:sp.module_name, name:sp.module_name},this.reloadInstallConfig);
            }
        },
        // 检测依赖
        async testModuleNames(){
            this.installAlert = {};
            
            for(let index in this.form.forms){
                let i = this.form.forms[index];
                this.installAlert[i.identifie] = [];
                const declaredDependencyNames = new Set();
                (i.dependsOnes || []).forEach(item=>{
                    [
                        item.identifie,
                        item.subidentifie,
                        item.subidentifie ? `${item.identifie}/${item.subidentifie}` : '',
                    ].filter(Boolean).forEach(name=>{
                        declaredDependencyNames.add(this.normalizeDependencyIdentifie(name));
                    });
                });
                for(let m in i.outModuleNames){
                    let name = i.outModuleNames[m];
                    if(/\./.test(name)){continue}
                    if(declaredDependencyNames.has(this.normalizeDependencyIdentifie(name))){continue}
                    let dependency = {identifie:name, name:name, required:false};
                    let result = await this.testRely(dependency);
                    let title = await this.getTitleByMn(name);
                    this.installAlert[i.identifie].push({
                        ...dependency,
                        name: name,
                        title: title,
                        isInstall: result.installed,
                        releaseNameConflict: result.releaseNameConflict,
                        required: false,
                    });
                }
                for(let m in i.dependsOnes){
                    let item = i.dependsOnes[m];
                    let name = item.identifie;
                    let title = item.name;
                    if(item.subidentifie){
                        name = name + '/' + item.subidentifie;
                        title = item.subname;
                    }
                    if(/\./.test(name)){continue}
                    let result = await this.testRely(item);
                    this.installAlert[i.identifie].push({
                        ...item,
                        name: name,
                        title: title,
                        isInstall: result.installed,
                        releaseNameConflict: result.releaseNameConflict,
                        required: item.required,
                    });
                }
            }
        },
        dependencyReleaseBindingKey(form, dependency){
            return [
                form?.identifie || '',
                dependency?.identifie || '',
                dependency?.subidentifie || '',
                dependency?.from || '',
            ].join('\n');
        },
        applyDependencyReleaseBindings(configs){
            (configs || []).forEach(form => {
                (form?.dependsOnes || []).forEach(dependency => {
                    if(!dependency?.releaseName){return}
                    const key = this.dependencyReleaseBindingKey(form, dependency);
                    const cached = this.dependencyReleaseBindings[key];
                    if(dependency.releaseNameFixed || !cached){
                        this.dependencyReleaseBindings[key] = {
                            releaseName: dependency.releaseName,
                            releaseNameFixed: Boolean(dependency.releaseNameFixed),
                        };
                        return;
                    }
                    dependency.releaseName = cached.releaseName;
                    dependency.releaseNameFixed = cached.releaseNameFixed;
                });
            });
        },
        collectDependencyBindings(){
            const result = new Map();
            (this.form.forms || []).forEach(form=>{
                if(!form || (!form.requireInstall && !form.isInstall)){return}
                (form.dependsOnes || []).forEach(dependency=>{
                    const releaseName = String(dependency?.releaseName || '').trim();
                    if(!releaseName){return}
                    const identifie = dependency?.subidentifie || dependency?.identifie || '';
                    const key = `${this.namespaceActive}\n${releaseName}`;
                    result.set(key, {
                        namespace: this.namespaceActive,
                        releaseName,
                        identifie,
                    });
                });
            });
            return [...result.values()];
        },
        // 获取模块名称
        async getTitleByMn(name){
            const configModule = this.findConfigModuleForm(name);
            if(configModule){
                return configModule.name || configModule.identifie || name;
            }
            return panelApi.get('/zpk/config',{params:{
                repoUrl: 'https://zpk.w7.cc/zpk/respo/info/'+name,
                thirdpartyCDToken: this.installInputParams.thirdpartyCDToken,
            },noAlert:true}).then(res=>{
                return res.data?.[0]?.name;
				}).catch(error=>{
					if(this.handleRepoNotice(error)){return name}
					this.$message.error(error?.response?.data?.error || error?.message || '获取依赖应用信息失败');
				return name;
            })
        },
        validator(sp){
            if(this.isCaptureMode){return {}}
            let find = this.installAlert[this.form.activeIdentifie]?.find(i=>i.name==sp.module_name);
            if(!find || find.isInstall || ((!find.required)&&find.replaceAll)){return {}}
            return {
                validator: (value,cb)=>{
                    if(find.releaseNameConflict){
                        cb('依赖安装名称冲突，请重新加载安装配置');
                        return;
                    }
                    if(!find.required){
                        value == sp.values_text? cb('请安装'+ (find.title || find.name) +'或输入正确的值') : cb();
                    }else{
                        cb('请安装'+ (find.title || find.name))
                    }
                }
            }
        },
        // 检测依赖
        testRely(dependency){
            dependency = typeof dependency === 'string'
                ? {identifie:dependency, name:dependency}
                : (dependency || {});
            const identify = dependency.subidentifie || dependency.identifie || dependency.name;
            if(!String(dependency.releaseName || '').trim()){
                const configModule = this.findConfigModuleForm(identify);
                if(configModule){
                    const installed = Boolean(configModule.requireInstall || configModule.isInstall);
                    if(installed){this.syncModuleStartParams(false)}
                    return Promise.resolve({installed, releaseNameConflict:false});
                }
            }
            return panelApi.get('/zpk/out-depends/env',{
                params:{
                    identifie: identify,
                    groupName: dependency.releaseName ? clusterGroupName(this.namespaceActive, dependency.releaseName) : '',
                    namespace: this.namespaceActive,
                },
                noAlert: true,
            }).then(res=>{
                const releaseNameConflict = Boolean(
                    res.data?.installed
                    && dependency.releaseName
                    && dependency.releaseNameFixed === false
                );
                if(res.data?.installed && !releaseNameConflict){
                    // 如果安装，替换
                    let envs = res.data?.envs || {};
                    const dependencyModuleNames = new Set([
                        dependency.identifie,
                        identify,
                    ].filter(Boolean).map(name=>this.normalizeDependencyIdentifie(name)));
                    this.form.forms.forEach(i=>{
                        i.startParams?.forEach(sp=>{
                            const moduleName = this.normalizeDependencyIdentifie(sp.module_name);
                            if(!dependencyModuleNames.has(moduleName)){return}
                            const template = String(sp.values_text || sp.value || '');
                            sp.value = template.replace(/%([^%]+)%/g, (match, p1) => {
                                return envs[p1] ?? match;
                            });
                        })
                    })
                }
                return {
                    installed: Boolean(res?.data?.installed) && !releaseNameConflict,
                    releaseNameConflict,
                };
            })
        },
        reloadInstallConfig(){
            this.step = 1;
            this.init();
        },
        // 前一项
        filterInstall(){
            this.form.installForm = this.form.forms.filter(i=>i.requireInstall || i.isInstall).map(i=>i.identifie);
            if(!this.form.activeIdentifie){
                this.form.activeIdentifie = this.form.installForm?.[0]?.identifie;
            }else if(!this.form.installForm.find(i=>i.identifie==this.form.activeIdentifie)){
                let index = this.form.forms.findIndex(i=>i.identifie==this.form.activeIdentifie);
                for(let i = index-1; i>=0; i--){
                    if(this.form.installForm.includes(this.form.forms[i].identifie)){
                        this.form.activeIdentifie = this.form.forms[i].identifie;
                        break;
                    }
                }
            }
        },
        // 上一步
        prevStep(){
            if(this.step==2){
                if(this.form.activeIdentifie==this.form.installForm?.[0]){
                    if(this.registryLogin.required){this.step = 0}
                }else{
                    let index = this.form.installForm.findIndex(i=>i==this.form.activeIdentifie);
                    this.form.activeIdentifie = this.form.installForm[index-1];
                }
            }else if(this.step==3){
                this.step = 2;
            }
        },
        syncConsoleDomainGroup(){
            const root = this.primaryForm;
            if(!this.configConsole.isConsole || !this.configConsole.isSelect || !this.form.fullDomain || !root?.domainGroups?.length) return;
            root.domainGroups[0] = {...root.domainGroups[0],host:domainHost(this.form.ingressHost),autoSSL:!root.domainGroups[0].sslPassthrough && (root.domainGroups[0].forceSSL || this.form.auto_ssl),dnsProfileId:this.form.dnsProfileId || root.domainGroups[0].dnsProfileId,autoResolve:!!this.form.autoResolve};
        },
        syncInheritedDomainGroups(){
            this.syncConsoleDomainGroup();
            syncDefaultDomainGroups(this.form.forms);
        },
        validateDomainGroups(activeOnly=false){
            this.syncInheritedDomainGroups();
            const forms = this.form.forms.filter(item=>(item.requireInstall || item.isInstall || item.index === 0) && (!activeOnly || item.identifie === this.form.activeIdentifie));
            for(const item of forms){
                if (this.batchCapture && this.whiteList === null) {
                    const initial = this.capturedInstallOption(item.identifie)?.domainGroups || [];
                    if (JSON.stringify(domainBindings(item.domainGroups)) !== JSON.stringify(domainBindings(initial))) return false;
                }
                if(!(item.domainGroups || []).some(group=>domainGroupError(group))) continue;
                this.form.activeIdentifie = item.identifie;
                this.$nextTick(()=>{
                    const ref = this.$refs['domains-'+item.identifie];
                    (Array.isArray(ref) ? ref[0] : ref)?.validate();
                });
                return false;
            }
            return true;
        },
        async validateModule(identifie) {
            const ref = this.$refs['form-' + identifie];
            const form = Array.isArray(ref) ? ref[0] : ref;
            if (!form || (await form.validate())) {
                this.form.activeIdentifie = identifie;
                return false;
            }
            return true;
        },
        async submitCapture() {
            if (!this.isCaptureMode || this.formReadOnly || this.validatingCapture || this.step !== 2) return;
            this.validatingCapture = true;
            try {
                for (const item of this.form.forms) {
                    if (item.error || !(item.requireInstall || item.isInstall)) continue;
                    if (!await this.validateModule(item.identifie)) return;
                }
                return await this.install();
            } finally {
                this.validatingCapture = false;
            }
        },
        async nextStep(){
            if(this.step==1){
                this.syncInheritedDomainGroups();
                this.step = 2;
                this.form.activeIdentifie = this.form.installForm?.[0];
            }else if(this.step==2){
                const activeIndex = this.form.forms.findIndex(item=>item.identifie==this.form.activeIdentifie);
                if(!this.validateDomainGroups(true)){return}
                if(!this.syncModuleStartParams(true,activeIndex)){return}
                if (!await this.validateModule(this.form.activeIdentifie)) return;
                if(this.form.activeIdentifie==this.form.installForm?.[this.form.installForm.length-1]){
                    if(!this.isCaptureMode){
                        for(let i in this.installAlert[this.form.activeIdentifie]){
                            let item = this.installAlert[this.form.activeIdentifie][i];
                            if(item.releaseNameConflict || (!item.isInstall && item.required)){
                                this.$message.warning('请安装'+item.title);
                                return;
                            }
                        }
                    }
                    this.install();
                }else{
                    let index = this.form.installForm.findIndex(i=>i==this.form.activeIdentifie);
                    const nextIdentifie = this.form.installForm[index+1];
                    const nextIndex = this.form.forms.findIndex(item=>item.identifie==nextIdentifie);
                    if(!this.syncModuleStartParams(true,nextIndex)){return}
                    this.form.activeIdentifie = nextIdentifie;
                }
            }
        },
        buildConfigDraft(){
            const installOptions = this.form.forms.map(i=>{
                let envKv = [];
                i.startParams.map(j=>{
                    if(j.type=='storage'){
                        for(let si in j.form){
                            let fi = j.form[si];
                            envKv.push({
                                name: fi.name,
                                value: fi.values_text=='%STORAGE_SIZE%'
                                    ? (String(fi.value || '').replace(/Gi$/i,'') + 'Gi')
                                    : fi.value,
                            })
                        }
                        return;
                    }
                    envKv.push({ name: j.name, value: isResourceParam(j) ? resourceParamValue(j, i.resourceNoLimit) : j.value,});
                })

                let volumesMounts = i.volumesMounts?.map?.(({type, ...mount})=>mount) || []
                let o = {
                    replicas: (i.requireInstall||i.isInstall)? 1 : 0,
                    identifie: i.identifie,
                    envKv: [...envKv.filter(env=>!i.domainGroups.some(group=>group.param===env.name)), ...domainGroupEnvs(i.domainGroups)],
                    ...(i.domainGroups.length ? {domainGroups:domainBindings(i.domainGroups)} : {}),
                    pvcname: i.pvcname,
                    dockerRegistrySecretName: i.registry,
                    parentReleaseName: i.parentReleaseName,
                    volumesMounts: volumesMounts,
                    volumes: i.volumes,
                }
                if (!this.isCaptureMode) {
                    const registry = this.mirror.find(m => m.value == i.registry);
                    o.registry = {
                        host: registry?.dockerconfigjson?.host || '',
                        username: registry?.dockerconfigjson?.username || '',
                        password: registry?.dockerconfigjson?.password || '',
                        namespace: registry?.namespace || '',
                    };
                }
                if(this.releaseName && this.svAnnotations[i.identifie]){
                    o.annotations = this.svAnnotations[i.identifie];
                }
                if(i.preSubPath){
                    o.preSubPath = i.preSubPath;
                }
                return o;
            })
            return {
                installOptions,
                ingressSeletorName: this.form.ingressSeletorName,
                autoResolve: this.primaryDomainGroup ? !!this.primaryDomainGroup.autoResolve : !!this.form.autoResolve,
            };
        },
        buildInstallParams(){
            let repoUrl = '';
            let releaseName = '';
            if(this.configConsole.isConsole && this.configConsole.domains.length && this.configConsole.isSelect && this.form.fullDomain){
                let find = this.configConsole.domains?.find(i=>i.deployItemId==this.form.fullDomain);
                repoUrl = find?.deployUrl || '';
                releaseName = find?.releaseName || '';
            };
            const primaryGroup = this.primaryDomainGroup;
            let params = {
                ...this.buildConfigDraft(),
                repoUrl: repoUrl || this.path,
                manager: this.installInputParams.manager || undefined,
                registryAuth: this.registryAuthorization || undefined,
                namespace: this.namespaceActive,
                releaseName: releaseName || this.releaseName || (this.pendingReleaseName ||= this.identifie.replaceAll('_','-') + '-' + this.createName()),
                ingressHost: primaryGroup?.host || '',
                ingressForceHttps: primaryGroup ? Boolean(primaryGroup.autoSSL || primaryGroup.forceSSL) : this.form.auto_ssl,
                dnsProfileId: primaryGroup ? (primaryGroup.dnsProfileId || '') : (this.form.dnsProfileId || ''),
                ingressClass: this.form.ingressclass,
                dependencies: this.collectDependencyBindings(),
                clusterId: this.installInputParams.insClusterId || this.installInputParams.clusterId || '',
                thirdpartyCDToken: this.installInputParams.thirdpartyCDToken || this.thirdparty_cd_token,
                panelUrl: window.location.origin,
            }

            if(this.installInputParams.isTrandition){
                params.isTrandition = true;
                params.zipUrl = this.decodeInstallParam(this.installInputParams.zipUrl);
            }
			if(this.reinstallConfirmed){
				params.reinstall = true;
			}
			return params;
        },
        scheduleCRDPreview(){
            clearTimeout(this.crdPreviewTimer);
            const request = ++this.crdPreviewRequest;
            if(this.step !== 2 || this.isCaptureMode){return}
            this.crdNotice.names = [];
            this.crdNotice.existingNames = [];
            this.crdNotice.error = '';
            // 自动预览只处理已填好的域名，必填提示由下一步/安装时的表单校验展示。
            const forms = this.form.forms.filter(item=>item.requireInstall || item.isInstall || item.index === 0);
            if(forms.some(item=>(item.domainGroups || []).some(group=>domainGroupError(group)))){return}
            this.crdPreviewTimer = setTimeout(async()=>{
                try{
                    const upgrade = this.form.forms.some(item=>item.isUpgrade);
                    const response = await panelApi.post(`/zpk/crds/${upgrade ? 'upgrade' : 'install'}-check`, this.buildInstallParams(), {noAlert:true});
                    if(request !== this.crdPreviewRequest){return}
                    this.crdNotice = {names: response?.data?.names || [], existingNames: response?.data?.existingNames || [], expanded: false, error: '', upgrade: upgrade || !!response?.data?.upgrade};
                }catch(error){
                    if(request !== this.crdPreviewRequest){return}
                    this.crdNotice.error = error?.response?.data?.error || error?.message || 'CRD 检测失败';
                }
            }, 600);
        },
        // 安装
        async install(){
            if (this.formReadOnly) return;
            for (const item of this.form.forms.filter(item => item.requireInstall || item.isInstall)) {
                const error = item.startParams.filter(param => isResourceParam(param) && !(this.batchCapture && param.lock))
                    .map(param => resourceParamError(param, item.resourceNoLimit)).find(Boolean);
                if (error) { this.$message.error(error); return; }
            }
            if(!this.validateDomainGroups()){return}
            if(!this.batchCapture && !this.syncModuleStartParams(true)){return}
            clearTimeout(this.crdPreviewTimer);
            ++this.crdPreviewRequest;
            const params = this.buildInstallParams();

            if(this.isCaptureMode){
                const allowedKeys = ['repoUrl','namespace','releaseName','ingressHost','ingressForceHttps','dnsProfileId','autoResolve','ingressClass','ingressSeletorName','isTrandition','zipUrl','dependencies','manager'];
                const spec = Object.fromEntries(allowedKeys.filter(key=>params[key]!==undefined).map(key=>[key,params[key]]));
                spec.installOptions = params.installOptions;
                this.$emit('configured', {spec});
                return;
            }
            try{
                const upgrade = this.form.forms.some(item=>item.isUpgrade);
                const response = await panelApi.post(`/zpk/crds/${upgrade ? 'upgrade' : 'install'}-check`, params, {loading:true,noAlert:true});
                const { names = [], existingNames = [], digest = '' } = response?.data || {};
                this.crdNotice = {names, existingNames, expanded: false, error: '', upgrade: upgrade || !!response?.data?.upgrade};
                if(this.crdNotice.upgrade){params.crdApprovalDigest = digest}
            }catch(error){
                this.crdNotice.error = error?.response?.data?.error || error?.message || 'CRD 检测失败';
                this.$message.error(this.crdNotice.error);
                return;
            }

            return this.submitInstall(params);
        },
        handleRepoNotice(error, params = null, retryConfig = false){
            const canReinstall = !this.isCaptureMode && Boolean(params || retryConfig);
            return showRepoHtmlNotice(error, {
                onReinstall: canReinstall ? () => this.forceReinstall(params, retryConfig) : undefined,
            });
        },
        forceReinstall(params = null, retryConfig = false){
            if(this.isCaptureMode){return}
            if(retryConfig){
                this.reinstallConfirmed = true;
                return this.init(true);
            }
            if(!params){return}
            return this.submitInstall({...params, reinstall:true});
        },
        async previousDeployment(params){
            if(!params.reinstall && !this.crdNotice.upgrade && !this.form.forms.some(item=>item.isUpgrade)) return {};
            const namespace = encodeURIComponent(params.namespace);
            const name = params.releaseName.toLowerCase().replaceAll('_','-');
            const group = await k8sproxy.get(this.appGroup ? getAppGroupApi(this.appGroup) : groupPath(params.namespace, name), {noAlert:true})
                .then(res=>res.data).catch(()=>null);
            const annotations = group?.metadata?.annotations;
            const install = group?.status?.install;
            let source;
            try { source = JSON.parse(annotations?.['w7panel.com/addon-record'] || 'null'); } catch {}
            const recordName = source?.resource === 'installs' && source.namespace === params.namespace ? source.name : name;
            const record = await k8sproxy.get(`/apis/addon.w7panel.com/v1alpha1/namespaces/${namespace}/installs/${encodeURIComponent(recordName)}`, {noAlert:true})
                .then(res=>res.data).catch(()=>null);
            return {
                previousId: record?.status?.installId || install?.id,
                previousGeneration: record?.metadata?.generation,
                previousJob: install?.job,
            };
        },
        async submitInstall(params){
            if(this.submittingInstall) return;
            this.submittingInstall = true;
            try {
                const previous = await this.previousDeployment(params);
                const {data} = await panelApi.put('/zpk/install', params, {loading:true,noAlert:true});
                this.showInstallProgress(data, previous);
            } catch(error) {
                if(this.handleRepoNotice(error, {...params})) return;
                this.$message.error(error?.response?.data?.error || error?.message || (params.reinstall ? '强制安装失败' : '安装失败'));
            } finally {
                this.submittingInstall = false;
            }
        },
        showInstallProgress({groupName, namespace, installationName, dnsResolveError}, previous){
            if(dnsResolveError) this.$message.error(`应用已安装，自动解析失败：${dnsResolveError}`);
            this.installationReference = null;
            this.installationName = installationName || '';
            this.appGroup = groupName;
            this.namespaceActive = namespace || this.namespaceActive;
            this.complete = {job:null,status:3,message:'',...previous};
            this.step = 3;
            if(this.is_component){
                this.$emit('installed', this.identifie);
                this.getStatus(groupName);
            }else{
                this.$router.push({query:{
                    ...this.$route.query, completeName:groupName, installationName, installNamespace:this.namespaceActive,
                    previousInstallId:previous.previousId, previousGeneration:previous.previousGeneration,
                }}).then(()=>this.getStatus(groupName));
            }
        },
        // 安装状态
        async getStatus(name){
            clearTimeout(this.interval);
            const request = Symbol();
            this.statusRequest = request;
            const complete = this.complete;
            const isCurrent = () => this.statusRequest === request && this.complete === complete;
            const clearDetails = () => {
                complete.job = null;
                complete.installId = '';
                if(this.logs?.show) this.logs.show = false;
            };
            let installation, phase;
            let reference = this.installationReference || (this.installationName ? {
                resource:'installs', namespace:this.namespaceActive, name:this.installationName,
            } : null);
            const readInstallation = async () => {
                const scope = reference.resource === 'bootstrapinstalls' ? '' : `/namespaces/${encodeURIComponent(reference.namespace)}`;
                if(!['installs','bootstrapinstalls'].includes(reference.resource) || !reference.name){throw new Error('应用的 Addon 来源记录无效')}
                const response = await k8sproxy.get(`/apis/addon.w7panel.com/v1alpha1${scope}/${reference.resource}/${encodeURIComponent(reference.name)}`, {noAlert:true});
                if(!isCurrent()) return;
                installation = response.data;
                if(reference.uid && installation.metadata?.uid !== reference.uid){throw new Error('应用关联的安装记录已变化')}
                const ref = installation.status?.appGroup;
                if(ref?.namespace && ref.namespace !== this.namespaceActive) throw new Error('应用安装空间不匹配');
                // 由分组反查的声明只能确认当前分组，首次提交则允许回执指定实际单例。
                if(reference.uid && ref?.name && ref.name !== name) throw new Error('安装声明与当前应用分组不匹配');
                name = ref?.name || name;
                if(!reference.uid && installation.spec?.releaseName){
                    this.pendingReleaseName = installation.spec.releaseName;
                }
                const generation = installation.metadata?.generation;
                const current = installation.status?.observedGeneration === generation
                    && (!complete.previousGeneration || generation > complete.previousGeneration);
                phase = current ? installation.status?.phase : '';
                // 上一次执行结束时，控制器可能已确认新代次，但尚未提交新任务。
                const previousAttempt = complete.previousId && installation.status?.installId === complete.previousId;
                if(previousAttempt && (phase === 'Installing' || phase === 'Ready')) phase = '';
                this.complete.status = phase === 'Ready' ? 1 : phase === 'Failed' ? 2 : 3;
                this.complete.message = ['Blocked', 'Failed', 'Ready'].includes(phase) ? (installation.status?.message || '') : '';
            };
            try {
                if(reference){await readInstallation()}
                if(!isCurrent()) return;
                if((complete.previousId || complete.previousGeneration) && reference && !phase){
                    clearDetails();
                    this.interval = setTimeout(()=>this.getStatus(name), 1000);
                    return;
                }
                const path = getAppGroupApi(name);
                const res = await k8sproxy.get(path, {noAlert:true});
                if(!isCurrent()) return;
                const identity = appGroupIdentity(res.data, name);
                if(identity.namespace !== this.namespaceActive) throw new Error('应用安装空间不匹配');
                this.appGroup = identity.groupName;
                if(!this.is_component && this.installationName){
                    this.info.title = getAppGroupTitle(res.data);
                    this.info.icon = res.data?.spec?.info?.icon;
                    this.identifie = getAppGroupIdentifie(res.data);
                    this.path = res.data?.spec?.install?.zpkUrl || this.path;
                }
                const source = res?.data?.metadata?.annotations?.['w7panel.com/addon-record'];
                if(!reference && source){
                    reference = JSON.parse(source);
                    if(!reference?.uid || (reference.resource === 'installs' ? reference.namespace !== this.namespaceActive : reference.namespace)){
                        throw new Error('应用的 Addon 来源记录无效');
                    }
                    this.installationReference = reference;
                    await readInstallation();
                    if(!isCurrent()) return;
                }
                this.setAppManifestType(res?.data);
                this.isHelm = res?.data?.spec?.install?.isHelm;
                // Install 先更新，AppGroup 的部署明细可能仍属于上一次执行。
                const install = res.data?.status?.install;
                const installId = installation?.status?.installId;
                const matches = installId
                    ? installId === install?.id && installId !== complete.previousId
                    : !complete.previousId && !complete.previousGeneration && (phase === 'Ready' || phase === 'Failed');
                const showDetails = !reference || (['Installing', 'Ready', 'Failed'].includes(phase) && matches);
                const attempt = installId || install?.id || '';
                if(!showDetails || complete.installId !== attempt) clearDetails();
                if(!reference){
                    const deployStatus = install?.phase;
                    this.complete.status = deployStatus === 'deployed' ? 1 : deployStatus === 'failed' ? 2 : deployStatus === 'unknown' ? 4 : 3;
                }
                if(this.is_component && this.complete.status === 1){this.$emit('installedStatusSuccess', this.identifie)}
                if(showDetails) {
                    complete.installId = attempt;
                    const job = install?.job;
                    const sameJob = other => job?.name && job.name === other?.name && job.namespace === other.namespace;
                    const current = sameJob(complete.job);
                    if(!current && this.logs?.show) this.logs.show = false;
                    complete.job = job?.name && !sameJob(complete.previousJob)
                        ? {...(current ? complete.job : {}), ...job, phase:install.phase}
                        : null;
                    if(!this.is_component && !this.$route.query.domain){
                        let domains = [];
                        try{domains = JSON.parse(res?.data?.metadata?.annotations?.['w7panel.com/domains'] ?? '[]')}catch{}
                        this.domain = domains?.[0] || '';
                    }
                    if(complete.job) await this.getStatusApp();
                }
            } catch(error) {
                if(!isCurrent()) return;
                clearDetails();
                if(reference && !installation && error?.response?.status === 404){
                    this.complete.status = 2;
                    this.complete.message = '安装记录已删除';
                    return;
                }
                if(!reference || error?.response?.status !== 404){
                    this.complete.message = error?.response?.data?.error || error?.message || '读取安装进度失败';
                    this.complete.status = 3;
                } else if(this.complete.status === 1){
                    this.complete.status = 3;
                    this.complete.message = '';
                }
            }
            if(!isCurrent()) return;
            if([1,4].includes(this.complete.status)){return}
            const waitingForDetails = phase === 'Installing' && !complete.job;
            this.interval = setTimeout(()=>this.getStatus(name), waitingForDetails ? 1000 : 6000);
        },
        async getStatusApp(){
            const item = this.complete.job;
            if(!item) return;
            const groupName = this.appGroup;
            const namespace = item.namespace || this.namespaceActive;
            const update = values => {
                if (this.appGroup !== groupName || this.complete.job !== item) return;
                Object.assign(item, values);
            };
            try {
                const [jobResult, podsResult] = await Promise.all([
                    k8sproxy.get(`/apis/batch/v1/namespaces/${namespace}/jobs/${item.name}`, { noAlert: true }),
                    k8sproxy.get(`/api/v1/namespaces/${namespace}/pods`, { params: { labelSelector: 'job-name='+item.name }, noAlert: true }),
                ]);
                const job = jobResult?.data;
                const pod = [...(podsResult?.data?.items || [])].sort((a,b) => new Date(b.metadata?.creationTimestamp || 0) - new Date(a.metadata?.creationTimestamp || 0))[0];
                update({ missingJobCount: 0 });
                update({ jobState: installJobStatus(job, pod) });
                // 容器未启动时查询事件，补充资源不足、创建失败等具体原因。
                const states = [...(pod?.status?.initContainerStatuses || []), ...(pod?.status?.containerStatuses || [])];
                if (!pod || pod.status?.phase === 'Pending' || states.some(c => c.state?.waiting)) {
                    const resources = [job, pod].filter(r => r?.metadata?.uid);
                    const results = await Promise.all(resources.map(resource => k8sproxy.get(`/api/v1/namespaces/${namespace}/events`, {
                        params: { fieldSelector: `involvedObject.uid=${resource.metadata.uid}` }, noAlert: true,
                    }).catch(() => null)));
                    update({ jobState: installJobStatus(job, pod, results.flatMap(r => r?.data?.items || [])) });
                }
                if (!pod) { update({ log: '' }); return; }
                const containers = [...(pod.spec?.containers || []), ...(pod.spec?.initContainers || [])];
                for (const container of containers) {
                    const state = states.find(c => c.name === container.name)?.state;
                    if (!state?.running && !state?.terminated) continue;
                    try {
                        const res = await k8sproxy.get(`/api/v1/namespaces/${namespace}/pods/${pod.metadata.name}/log`, {
                            params: { container: container.name, tailLines: 50 }, noAlert: true,
                        });
                        const lines = String(res.data || '').split('\n').filter(line => line.trim());
                        update({ log: (lines[lines.length-1] || '').replace(/\u001b\[\d{1,3}(;1)?m/g, '') });
                        return;
                    } catch { /* 当前容器日志不可用时继续尝试其他容器。 */ }
                }
                update({ log: '' });
            } catch (error) {
                if (this.complete.job !== item) return;
                if (error?.response?.status === 404) {
                    item.missingJobCount = (item.missingJobCount || 0) + 1;
                    if (item.phase === 'deployed' || item.phase === 'failed') {
                        update({ jobState: { text: item.phase === 'deployed' ? '已完成，任务记录已清理' : '任务失败，记录已清理', error: item.phase === 'failed' }, log: '' });
                    } else if (item.missingJobCount >= 3 || item.phase === 'unknown') {
                        update({ phase: 'unknown', jobState: { text: '任务记录已消失', error: true, reason: '安装结果无法确认，请检查应用后重新部署' }, log: '' });
                        if (!this.installationName && !this.installationReference && this.complete.status === 3) this.complete.status = 4;
                    } else {
                        update({ jobState: { text: '正在确认任务状态', error: false }, log: '' });
                    }
                    return;
                }
                update({ jobState: { text: '状态获取失败', error: true, reason: '请点击任务查看详情，稍后自动重试' } });
            }
        },
        // 存储
        async getStorageClasses(){
            try {
                const { data } = await k8sproxy.get('/apis/storage.k8s.io/v1/storageclasses', this.batchCapture ? { noAlert: true } : undefined);
                this.storageClassNames = (data.items || []).map(i => i.metadata.name)
                    .filter(name => name !== 'longhorn' && name !== 'longhorn-static');
            } catch {}
        },
        getStorage(selectedName){
            let customs = [];
            let defaultStorage = '';
            const options = this.batchCapture ? { noAlert: true } : undefined;
            return k8sproxy.get('/api/v1/namespaces/'+ this.namespaceActive +'/configmaps/longhorn-volumes-config', options).then(res=>{
                customs = res?.data?.data?.customs?.split(',') || [];
                defaultStorage = res?.data?.data?.default || '';
            }).then(()=>{
                return k8sproxy.get('/api/v1/namespaces/'+ this.namespaceActive +'/persistentvolumeclaims', options)
            }).then(res=>{
                let data = res?.data || [];
                let list = data.items || [];
                list = list.filter(i=>!i.metadata.deletionTimestamp).map(item=>{
                    item.created_at = window.formatDate(item.metadata.creationTimestamp);
                    return {
                        title: item?.metadata?.annotations?.title,
                        name: item?.metadata?.name,
                        size: item?.spec?.resources?.requests?.storage,
                        storage_class: item?.spec?.storageClassName,
                        created_at: item.created_at,
                        creationTimestamp: new Date(item?.metadata?.creationTimestamp || 0).getTime(),
                    };
                })
                list = list.filter(i=>customs.includes(i.name));
                list.map(i=>{
                    if(i.name==defaultStorage){
                        i.isDefault = true;
                    }
                })
                list.sort((a,b)=>(b.creationTimestamp - a.creationTimestamp));
                if(selectedName && !list.some(i=>i.name==selectedName)) list.unshift({name:selectedName});
                this.storages = list;

                if(this.form.forms?.length){
                    this.form.forms.forEach(i=>{
                        if(i.requirePvc){
                            i.pvcname = selectedName || this.storages?.find(i=>i.isDefault)?.name || this.storages?.[0]?.name;
                        }
                    })
                    this.syncModuleStartParams(false);
                }
            });
        },
        // 镜像仓库
        getMirror(){
            return k8sproxy.get('/api/v1/namespaces/'+ this.namespaceActive +'/secrets?fieldSelector=type=kubernetes.io/dockerconfigjson').then(res=>{
                let list = res?.data?.items || [];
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

                    return {
                        label: (dockerconfigjson.host) +'/'+ atob(i?.data?.namespace || ''),
                        namespace: atob(i?.data?.namespace || ''),
                        value: i?.metadata?.name || '',
                        dockerconfigjson: dockerconfigjson,
                    }
                });
                
                this.mirror = [
                    {
                        label: "registry.local.w7.cc/default",
                        namespace: "default",
                        value: 'registry.local.w7.cc',
                        dockerconfigjson: {
                            host: "registry.local.w7.cc",
                            password: "w7-secret",
                            username: "admin",
                        },
                    },
                    ...list,
                ];

                if(this.form.forms?.length){
                    this.form.forms.forEach(i=>{
                        if(i.requireBuild){
                            i.registry = this.mirror?.[0]?.value;
                        }
                    })

                }
            })
        },
        createName(length){
            let len = length || 8;
            let s = 'abcdefghijklmnopqrstuvwxyz';
            let p = '';
            for(var i=0; i<len; i++){
                p = p + s[parseInt(Math.random()*s.length)]
            }
            return p;
        },
        createShortUuid(){
            return shortuuid.generate().toLocaleLowerCase();
        },
    },

}
</script>

<style scoped>
.install-panel{width:720px;max-width:100%;min-width:0}
.install-content{padding:20px 30px}
.install-empty{padding:20px 0}
.install-content .fc{width:100%;min-width:0}
.install-content .fc > div:first-child{display:flex;min-width:0}
@media(max-width:640px){
    .install-content{padding:12px 10px 20px}
    .install-content :deep(.arco-form-item){display:block}
    .install-content :deep(.arco-form-item-label-col){justify-content:flex-start;width:100%!important;padding-right:0}
    .install-content :deep(.arco-form-item-wrapper-col){width:100%;max-width:100%}
    .install-content :deep(.arco-form-item-content){flex-wrap:wrap}
}
.mb-16{margin-bottom:16px;}
.mb-20{margin-bottom:20px;}
.toptitle{padding:10px 0 30px; border-bottom:1px solid #EFEFEF;}
.toptitle .icon{width:80px; height:80px; border-radius:8px;}

.progress{padding:50px 0 10px;}
.progress .over{width:20px; height:20px; margin-right:4px; border-radius:50%; border:1px solid #2D5FFF;}
.progress .no{width:20px; height:20px; line-height:20px; margin-right:4px; border-radius:50%; border:1px solid var(--color-text-3); color:var(--color-text-3); text-align:center;}
.progress .c-blue{color:#2D5FFF;}
.progress .c-blue .no{background:#2D5FFF; border-color:#2D5FFF; color:#ffffff;}
.progress .line{border-top:1px solid #cccccc; width:80px; margin:0 20px;}
.progress .line.active{border-color:#2D5FFF;}

.task .item{padding:20px; border-bottom:1px solid var(--color-neutral-3);}
.task .item:last-child{border-bottom:none;}

.txt-overhidden{overflow:hidden; text-overflow:ellipsis; white-space:nowrap;}

.loader{animation: spin 3s linear infinite; vertical-align:middle;}
@keyframes spin {
    0% { transform: rotate(0deg); }
    100% { transform: rotate(360deg); }
}
.form-label{display:inline-block;width:max-content;white-space:pre-wrap;overflow-wrap:anywhere;word-break:normal;line-height:1.5;max-width:160px;vertical-align:middle;}
.install-domain-hint :deep(.arco-alert){margin:0 0 20px;}
.install-resource-fields{width:100%;}
.storage-details-toggle{display:inline-flex;align-items:center;gap:4px;flex-shrink:0;font-size:14px;line-height:20px;white-space:nowrap;}
.install-resource-toggle{min-height:32px;}
.install-resource-hint{margin:4px 0 16px;color:var(--color-text-3);font-size:12px;line-height:20px;}
.install-resource-fields :deep(.arco-form-item){margin-bottom:12px;}
.install-resource-fields :deep(.arco-form-item:last-child){margin-bottom:0;}
.crd-notice-emphasis{color:#ff3b30;}
.crd-notice :deep(.arco-alert-title){font-size:16px;}
.crd-notice-list{margin:8px 0 0;padding-inline-start:18px;}
.crd-notice-toggle{border:0;background:none;color:rgb(var(--primary-6));font-size:12px;padding:0;padding-inline-start:18px;cursor:pointer;}
</style>
<style>
.zpkinstalltabs .arco-tabs-tab-disabled{color:var(--color-text-2);}
.zpkinstalltabs .arco-tabs-tab-active.arco-tabs-tab-disabled{color:rgb(var(--primary-6));}
.super-mini-btn{height:20px; padding:0 4px;}
.super-mini-btn .arco-btn-icon{line-height:20px;}
</style>
