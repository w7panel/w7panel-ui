<template>
    <div class="com-container df df-c" :class="{'kilo-layout': selectMenu[0]=='4'}">
        <route-breadcrumb />
        <div>
            <a-button v-if="permission.includes('cluster/nodes/add')" type="primary" @click="openForm()"><template #icon><icon-plus /></template>注册节点</a-button>
            <!-- <a-button v-if="permission.includes('cluster/nodes/gpu')" type="outline" class="ml-10" @click="clscf.dialog=true;">GPU管理</a-button> -->
            <!-- <a-button type="outline" class="ml-10" @click="nodebindshow=true;">专用存储管理</a-button> -->
            <a-button type="outline" class="ml-10" @click="openClusterInfo">集群认证信息</a-button>
            <a-button type="outline" class="ml-10" @click="systemInfoVisible=true">集群系统信息</a-button>
        </div>
        
        <a-layout class="fc" style="margin-top:20px;">
            <a-layout-sider :width="160">
                <a-menu
                    v-model:selected-keys="selectMenu"
                    @menu-item-click="v=>selectMenu = [v]"
                >
                    <a-menu-item key="1">节点管理</a-menu-item>
                    <a-menu-item key="2">存储节点管理</a-menu-item>
                    <a-menu-item key="3">GPU节点管理</a-menu-item>
                    <a-menu-item v-if="isFounder && !isSubCluster" key="oversold">超卖管理</a-menu-item>
                    <a-menu-item v-if="isFounder" key="4">组网管理</a-menu-item>
                </a-menu>
            </a-layout-sider>
            <a-layout-content class="ml-6 bg-white" :class="{'padding-20': selectMenu[0]!='4', 'kilo-content': selectMenu[0]=='4'}">
                <a-table v-if="selectMenu[0]=='1'" :data="list" class="nodestable" :scroll="{ x: 1600 }" :pagination="false" :bordered="false">
                    <template #columns>
                        <a-table-column title="节点名称" fixed="left" :width="300">
                            <template #cell="{ record }">
                                <div>
                                    <span>
                                        <span class="point" :class="record.ready?'green':'red'"></span>
                                        <span>{{record.name}}</span>
                                    </span>
                                    <!-- <span v-if="item.master">（主）</span> -->
                                </div>
                                <div class="mt-4">
                                    <!-- <a-tag color="arcoblue" size="small" bordered>{{record.master?'master':'agent'}}</a-tag> -->
                                    <a-tag v-if="record.controlPlane" color="arcoblue" size="small" bordered>control-plane</a-tag>
                                    <a-tag v-else color="arcoblue" size="small" bordered>agent</a-tag>

                                    <a-tag v-if="record.customTag" class="ml-10" color="arcoblue" size="small" bordered>{{record.customTag}}</a-tag>
                                    <a-tag v-if="record.storageTag" class="ml-10" color="arcoblue" size="small" bordered>storage</a-tag>
                                </div>
                            </template>
                        </a-table-column>
                        
                        <a-table-column title="IP" :width="350">
                            <template #cell="{ record }">
                                <div>
                                    <div>
                                        <span class="va-middle">{{record.internalIP}}</span>
                                        <a-tooltip content="复制">
                                            <span class="opt-icon" @click="onekeyCopy(record.internalIP)">
                                                <icon-copy />
                                            </span>
                                        </a-tooltip>
                                    </div>
                                    <div class="df ai-c">
                                        <span class="va-middle">{{record.publicIp || '-'}}（公网）</span>
                                        <a-tooltip v-if="record.publicIp" content="复制">
                                            <span class="opt-icon" style="margin-left:0;" @click="onekeyCopy(record.publicIp)"><icon-copy /></span>
                                        </a-tooltip>
                                        <a-tooltip v-if="!isSubCluster" content="修改公网 IP">
                                            <span class="opt-icon" style="margin-left:0;" @click="openPublicIp(record)"><icon-pen /></span>
                                        </a-tooltip>
                                    </div>
                                </div>
                            </template>
                        </a-table-column>
                        
                        <a-table-column title="podCIDR">
                            <template #cell="{ record }">{{record.podCIDR}}</template>
                        </a-table-column>
    
                        <a-table-column title="环境">
                            <template #cell="{ record }">
                                <div class="df df-c">
                                    <span>{{record.osImage}}</span>
                                    <!-- <span>{{item.Hostname}}</span> -->
                                    <span>{{record.containerRuntimeVersion}}</span>
                                </div>
                            </template>
                        </a-table-column>
                        
                        <a-table-column title="cpu / 内存">
                            <template #cell="{ record }">
                                <div class="df df-c">
                                    <span>{{record.usedCpu?record.usedCpu+'核 / ':''}}{{record.cpu}}核</span>
                                    <span>{{record.usedMemory?record.usedMemory+'G / ':''}}{{record.memory}}G</span>
                                </div>
                            </template>
                        </a-table-column>
                        <a-table-column title="封锁" fixed="right" :width="100">
                            <template #cell="{ record }">
                                <a-switch v-model="record.unschedulable" @change="unschedulable(record)"></a-switch>
                            </template>
                        </a-table-column>
                        <a-table-column title="操作" fixed="right" :width="280">
                            <template #cell="{ record }">
                                <div class="options">
    
                                    <a-tooltip v-if="debug" content="yaml">
                                        <i class="opt-icon" @click="openYaml(record)"><icon-code /></i>
                                    </a-tooltip>
                                     <!-- v-if="permission.includes('cluster-nodes-files')" -->
                                    <a-tooltip v-if="fileeditor && record.ready" content="文件管理">
                                        <span class="opt-icon" @click="toFile(record)">
                                            <icon-folder />
                                        </span>
                                    </a-tooltip>
                                     <!-- v-if="permission.includes('terminal')" -->
                                    <a-tooltip v-if="webshell" content="命令执行">
                                        <span class="opt-icon" @click="toWebshell(record)">
                                            <icon-code-square  />
                                        </span>
                                    </a-tooltip>
                                    <a-tooltip content="标签">
                                        <span class="opt-icon" @click="openSetLabels(record)">
                                            <icon-tag />
                                        </span>
                                    </a-tooltip>
                                    <a-popconfirm content="将列出当前节点可驱逐的 Pod，跳过受保护的 Pod。是否继续？" @ok="openFuu(record)" position="lt" class="popconfirm-delete" type="warning" :ok-button-props="{status:'danger'}">
                                        <a-tooltip content="驱逐">
                                            <span class="opt-icon">
                                                <icon-loop />
                                            </span>
                                        </a-tooltip>
                                    </a-popconfirm>
                                    <a-popconfirm content="将先清理该节点上的 Longhorn 副本，是否继续" @ok="toDelete(record)" position="lt" class="popconfirm-delete" type="warning" :ok-button-props="{status:'danger'}">
                                        <a-tooltip content="删除">
                                            <span class="opt-icon">
                                                <icon-delete />
                                            </span>
                                        </a-tooltip>
                                    </a-popconfirm>
                                </div>
                            </template>
                        </a-table-column>
                    </template>
                </a-table>
                <div v-if="selectMenu[0]=='2'">
                    <div v-if="!hasLonghornSystem" class="mt-40">
                        <a-empty>longhorn组件未安装，<span class="c-blue cursor" @click="insLonghorn">点击安装</span></a-empty>
                    </div>
                    <a-tabs v-else default-active-key="1">
                        <a-tab-pane key="1" title="节点规划">
                            <div v-if="hasLonghornSystem">
                                <a-alert class="mt-10">
                                    <div>添加存储节点，是用来规划可以使用哪些节点的硬盘来创建存储分区。</div>
                                    <div>设置专用节点，是用来规划存储专用节点，限制这些节点只能用于存储服务，非存储服务无法部署在这些节点且已经部署的会被驱逐。</div>
                                </a-alert>
                                <nb-page ref="nbpage" class="mt-10" :list="list" @submit="getList()"></nb-page>
                            </div>
                            <div v-else >
                                <a-empty>longhorn组件未安装，<span class="c-blue cursor" @click="insLonghorn">点击安装</span></a-empty>
                            </div>
                            
                        </a-tab-pane>
                        <a-tab-pane key="2" title="存储配置">
                            <nd-set></nd-set>
                        </a-tab-pane>
                    </a-tabs>
                </div>
                <div v-if="selectMenu[0]=='3'">
                    <set-gpu :show="selectMenu[0]=='3'" @close="clscf.dialog=false;" />
                </div>
                <oversold v-if="isFounder && !isSubCluster && selectMenu[0]=='oversold'" />
                <div v-if="isFounder && selectMenu[0]=='4'" class="kilo-page">
                    <div v-if="kiloStatus=='loading'" class="kilo-status">正在检查组网组件…</div>
                    <a-empty v-else-if="kiloStatus=='missing'" class="mt-40">组网组件未安装，<span class="c-blue cursor" @click="installKilo.show=true">点击安装</span></a-empty>
                    <a-empty v-else-if="kiloStatus=='installing'" class="mt-40">组网组件尚未安装完成，<span class="c-blue cursor" @click="testKilo">刷新状态</span></a-empty>
                    <a-empty v-else-if="kiloStatus=='error'" class="mt-40">组网组件加载失败，<span class="c-blue cursor" @click="testKilo">重试</span></a-empty>
                    <gateway-plugin-microapp v-else-if="kiloMicroApp" :microapp="kiloMicroApp" route="#/" instance-name="w7panel-kilo" @error="kiloStatus='error'" />
                </div>
            </a-layout-content>
        </a-layout>
        
        <a-drawer :width="800" :visible="setlabel.show" @ok="submitSetlabel" @cancel="setlabel.show=false;" :popup-container="$popupContainer">
            <template #title>编辑标签</template>
            <a-form :model="setlabel" auto-label-width class="mt-20">
                <a-form-item>
                    <div class="fc df df-c">
                        <div>
                            <div v-for="(item,index) in setlabel.reserve" :key="index" class="df ai-c mb-10">
                                <a-input v-model="item.key" size="large" disabled :spellcheck="false" style="width:300px;" placeholder="键名称"></a-input>
                                <span style="width:40px; text-align:center;">=</span>
                                <a-input v-model="item.value" size="large" disabled :spellcheck="false" style="width:300px;" placeholder="键值"></a-input>
                            </div>
                            <div v-for="(item,index) in setlabel.custom" :key="index" class="df ai-c mb-10">
                                <a-input v-model="item.key" size="large" @blur="checkReserve(item.key)" :spellcheck="false" style="width:300px;" placeholder="键名称"></a-input>
                                <span style="width:40px; text-align:center;">=</span>
                                <a-input v-model="item.value" size="large" :spellcheck="false" style="width:300px;" placeholder="键值"></a-input>
                                <icon-close class="fs-20 ml-10 cursor c-99" @click="setlabel.custom.splice(index,1)" />
                            </div>
                        </div>
                        <div class="df df-c ai-s mt-10">
                            <span class="c-blue cursor fs-16 " @click="setlabel.custom.push({key:'',value:''})">新增</span>
                            <div class="lh-14 c-99 mt-10">
                                <div>标签键名称不超过63个字符,仅支持英文、数字、'/'、'-',且不允许以('/')开头。支持使用前缀，更多说明 <a href="https://kubernetes.io/zh-cn/docs/concepts/overview/working-with-objects/labels/#%e8%af%ad%e6%b3%95%e5%92%8c%e5%ad%97%e7%ac%a6%e9%9b%86" target="blank" class="c-blue">查看详情</a></div>
                                <div>标签键值只能包含字母、数字及分隔符("-"、"_"、".")，且必须以字母、数字开头和结尾</div>
                            </div>
                        </div>
                    </div>
                </a-form-item>
            </a-form>
        </a-drawer>

        <a-modal v-model:visible="fuu.show" title="重分应用" width="900px" :popup-container="$popupContainer">
            <template #title>重分应用</template>
            <div class="df df-c pods">
                <div v-for="item in fuu.list" :key="item.uid" class="item df ai-c jc-b">
                    <span class="c-blue">{{item.namespace}}/{{item.name}}</span>
                    <span v-if="item.check" class="fs-20 c-green"><icon-check /></span>
                    <span v-else-if="fuu.start" class="fs-12 c-99">等待中...</span>
                </div>
            </div>
            <template #footer>
                <a-button @click="fuu.show=false">取消</a-button>
                <a-button type="primary" :disabled="!fuu.list.length || fuu.start" @click="delfuu">确定</a-button>
            </template>
        </a-modal>

        <a-modal v-model:visible="nodeDelete.show" title="清理 Longhorn 副本" width="900px" :mask-closable="false" :popup-container="$popupContainer">
            <div class="mb-12 c-99">节点 {{nodeDelete.node?.name}} 上的副本将在删除节点前清理；Volume 和 PVC 不会被删除。</div>
            <a-table :data="nodeDelete.replicas" :pagination="false" :loading="nodeDelete.loading" :bordered="false">
                <template #columns>
                    <a-table-column title="Volume" data-index="volumeName" />
                    <a-table-column title="当前节点" data-index="nodeName" />
                    <a-table-column title="挂载节点" data-index="attachedNode">
                        <template #cell="{ record }">{{record.attachedNode || '-'}}</template>
                    </a-table-column>
                    <a-table-column title="状态">
                        <template #cell="{ record }">{{record.volumeState}} / {{record.volumeRobustness}}</template>
                    </a-table-column>
                    <a-table-column title="健康副本">
                        <template #cell="{ record }">
                            <span :class="record.forceRequired ? 'c-red' : ''">{{record.healthyReplicaCount}}</span>
                        </template>
                    </a-table-column>
                    <a-table-column title="结果" :width="110">
                        <template #cell="{ record }">
                            <span v-if="record.check" class="c-green">已清理</span>
                            <span v-else-if="record.forceRequired" class="c-red">需强制确认</span>
                            <span v-else>待清理</span>
                        </template>
                    </a-table-column>
                </template>
            </a-table>
            <a-alert v-if="nodeDelete.hasRisk" type="warning" class="mt-12">该节点包含唯一健康副本。强制删除可能导致对应卷不可用或数据丢失。</a-alert>
            <a-checkbox v-if="nodeDelete.hasRisk && !nodeDelete.cleaned" v-model="nodeDelete.force" class="mt-12">我确认可能导致卷不可用或数据丢失</a-checkbox>
            <template #footer>
                <a-button :disabled="nodeDelete.cleaning" @click="nodeDelete.show=false">取消</a-button>
                <a-button v-if="!nodeDelete.cleaned" type="primary" status="danger" :loading="nodeDelete.cleaning" @click="cleanLonghornReplicas">执行副本清理</a-button>
                <a-button v-else type="primary" status="danger" :loading="nodeDelete.deleting" @click="confirmDeleteNode">删除节点</a-button>
            </template>
        </a-modal>

        <a-drawer :visible="form.show" width="800px" @ok="submitForm" @cancel="form.show=false;" :popup-container="$popupContainer">
            <template #title>注册节点</template>
            <a-form ref="form" :model="form" auto-label-width>
                <a-form-item label="主服务器地址"  field="k3s_url" :rules="[{required:true,message:'请输入主服务器地址'}]">
                    <div style="flex:1;">
                        <a-input v-model="form.k3s_url" placeholder="请输入"></a-input>
                        <div class="df ai-c mt-8">
                            <a-checkbox v-model="form.ww" @change="form.k3s_url = form.ww?publicIp:form.defaultURL" :disabled="edgeStatus!='available'">边缘节点</a-checkbox>
                            <a-spin v-if="edgeStatus=='checking'" :loading="true" class="ml-8" />
                            <icon-check-circle v-else-if="edgeStatus=='available'" class="c-green fs-16 ml-8" aria-label="主 server 公网 IP 可达" />
                            <a-tooltip v-else content="请在server节点配置公网IP后再操作！">
                                <icon-close-circle class="c-red fs-16 ml-8" aria-label="主 server 公网 IP 不可达" />
                            </a-tooltip>
                        </div>
                    </div>
                    <template #extra>主服务器(节点)apiserver地址: https://服务器内网ip:6443</template>
                </a-form-item>
                <!-- <a-form-item label="主服务器(节点)token" field="k3s_token" :rules="[{required:true,message:'请输入主服务器token'}]">
                    <a-input v-model="form.k3s_token" placeholder="请输入"></a-input>
                    <template #extra>
                        <span>主服务器(节点)token获取方式: 主服务执行sudo cat /var/lib/rancher/k3s/server/node-token</span>
                        <a-popover position="left">
                            <icon-question-circle-fill class="fs-14 cursor ml-2" />
                            <template #content>
                                <img src="@/assets/image/apiserver.png" alt="" />
                            </template>
                        </a-popover>
                    </template>
                </a-form-item> -->

                <a-form-item label="节点类型">
                    <a-select v-model="form.type" placeholder="请选择" @change="form.command?submitForm():'';">
                        <a-option value="agent">agent</a-option>
                        <a-option :disabled="config.type==1" value="server">server</a-option>
                    </a-select>
                </a-form-item>

                <a-form-item v-if="form.type=='server' && config.type==3" label="外部数据库">
                    <a-input v-model="form.ha" placeholder="请输入"></a-input>
                    <template #extra>--datastore-endpoint 配置地址, <a href="https://docs.rancher.cn/docs/k3s/installation/ha/_index#3-%E9%85%8D%E7%BD%AE%E5%9B%BA%E5%AE%9A%E7%9A%84%E6%B3%A8%E5%86%8C%E5%9C%B0%E5%9D%80" target="_blank" class="c-blue">详细说明</a></template>
                </a-form-item>
            </a-form>
            <div v-if="form.command" class="mt-20">
                <div><span class="c-blue cursor" @click="onekeyCopy(form.command)">复制此命令</span>, 在服务器执行此命令</div>
                <div class="mt-20" id="nodeterm"></div>
            </div>
        </a-drawer>
        <yaml-drawer :show="yamlData.show" :title="yamlData.title" :returnYaml="yamlData.returnYaml" :data="yamlData.data" @submit="yamlData.submit" @cancel="yamlData.show=false;"></yaml-drawer>
        <!-- <a-modal v-model:visible="commandModal.show" width="600px" @ok="commandExe" @cancel="commandModal.show=false;">
            <template #title>执行命令</template>
            <a-textarea v-model="commandModal.command" placeholder="请输入命令" allow-clear style="height:100px;" :spellcheck="false" />
        </a-modal> -->

        <a-modal :visible="editPublicIp.show" title="配置公网 IP" :mask-closable="false" :closable="!editPublicIp.loading && !editPublicIp.detecting" :popup-container="$popupContainer" @cancel="(editPublicIp.loading || editPublicIp.detecting) || (editPublicIp.show=false)">
            <a-alert v-if="editPublicIp.server" type="warning" class="mb-20">修改公网 IP 会造成集群 apiserver 短暂重启，请勿频繁操作。</a-alert>
            <a-form :model="editPublicIp" auto-label-width>
                <a-form-item label="节点">{{editPublicIp.name}}</a-form-item>
                <a-form-item label="公网 IP">
                    <a-input v-model="editPublicIp.ip" placeholder="请输入 IPv4 地址，留空可移除" :disabled="editPublicIp.loading" />
                    <a-button type="text" :loading="editPublicIp.detecting" :disabled="editPublicIp.loading" @click="detectPublicIp"><template #icon><icon-sync /></template>自动获取</a-button>
                </a-form-item>
            </a-form>
            <template #footer>
                <a-button :disabled="editPublicIp.loading || editPublicIp.detecting" @click="editPublicIp.show=false">取消</a-button>
                <a-button type="primary" :loading="editPublicIp.loading" :disabled="editPublicIp.detecting" @click="toEditPublicIp">提交</a-button>
            </template>
        </a-modal>

        <a-drawer :visible="systemInfoVisible" width="800px" :footer="false" @cancel="systemInfoVisible=false" :popup-container="$popupContainer">
            <template #title>集群系统信息</template>
            <system-info v-if="systemInfoVisible" embedded :is-sub-cluster="isSubCluster" />
        </a-drawer>

        <a-drawer :visible="clusterInfo.show" width="800px" @cancel="clusterInfo.show=false;" :popup-container="$popupContainer">
            <template #title>集群认证信息</template>
            <a-tabs v-model:active-key="clusterInfo.activeTab">
                <a-tab-pane key="kubeconfig" title="kubeconfig">
                    <a-alert v-if="clusterInfo.isSubCluster" class="mb-16">子集群 kubeconfig 使用集群内部地址，仅能从已连通该集群网络的环境访问。</a-alert>
                    <a-select v-if="kubeconfigAddresses.length" v-model="clusterInfo.selectedAddress" placeholder="请选择地址" @change="getKubeconfig">
                        <a-option v-for="address in kubeconfigAddresses" :key="address" :value="address">{{address}}</a-option>
                    </a-select>
                    <div class="mt-20" style="height:calc(100vh - 240px);">
                        <yaml-editor v-if="clusterInfo.yaml" :yaml="clusterInfo.yaml" :disabled="true" :nofooter="true"></yaml-editor>
                        <a-spin v-else-if="clusterInfo.kubeconfigLoading" />
                    </div>
                </a-tab-pane>
                <a-tab-pane key="tls-san" title="tls-san">
                    <a-form-item label="地址">
                        <div class="padding-10" style="background:var(--color-neutral-1);">
                            <div v-if="clusterInfo.isSubCluster && !clusterInfo.ips.length" class="padding-10 c-99">暂无 tls-san 配置</div>
                            <div v-for="(item,index) in clusterInfo.ips" class="df ai-c padding-10" :key="index">
                                <template v-if="clusterInfo.isSubCluster">
                                    <a-tag>{{item.type === 'ip' ? 'IP' : '域名'}}</a-tag>
                                    <span class="ml-8">{{item.address}}</span>
                                </template>
                                <template v-else>
                                <a-tag>{{item.type === 'ip' ? 'IP' : '域名'}}</a-tag>
                                <a-input v-model="item.address" :disabled="item.default" placeholder="请输入 IP 或域名" class="f1 ml-8" />
                                <a-tag v-if="item.default" class="ml-8">内置</a-tag>
                                <a-switch v-model="item.enable" :disabled="item.default" class="ml-10" />
                                <a-button v-if="!item.default" type="text" status="danger" class="ml-6" @click="clusterInfo.ips.splice(index,1)">删除</a-button>
                                </template>
                            </div>
                            <div v-if="!clusterInfo.isSubCluster" class="df ai-c mt-10">
                                <a-select v-model="clusterInfo.newType" style="width:110px">
                                    <a-option value="ip">IP</a-option>
                                    <a-option value="domain">域名</a-option>
                                </a-select>
                                <a-input v-model="clusterInfo.newAddress" class="ml-8" placeholder="请输入地址" @keyup.enter="addTlsAddress" />
                                <a-button class="ml-8" @click="addTlsAddress">添加</a-button>
                            </div>
                        </div>
                    </a-form-item>
                </a-tab-pane>
            </a-tabs>
            <template #footer>
                <a-button v-if="clusterInfo.activeTab === 'kubeconfig'" :disabled="!clusterInfo.yaml" type="primary" @click="downloadClusterInfo">下载 kubeconfig</a-button>
                <a-button v-else-if="!clusterInfo.isSubCluster" type="primary" :loading="clusterInfo.applying" @click="submitClusterInfo">生效应用</a-button>
            </template>
        </a-drawer>

        <store-install-drawer :show="installLonghornPlugin.show" :path="installLonghornPlugin.path" @close="installLonghornPlugin.show=false;" @installedStatusSuccess="installLonghornPlugin.show=false;testLonghornSystem();"></store-install-drawer>
        <store-install-drawer :show="installKilo.show" path="https://zpk.w7.cc/zpk/respo/info/w7panel-kilo" @close="installKilo.show=false" @installedStatusSuccess="installKilo.show=false;testKilo()" />
        <!-- <node-bind :show="nodebindshow" :list="list" @close="v=>{nodebindshow=false;v?getList():null;}"></node-bind> -->
    </div>
</template>

<script>
import { groupPath } from '@/utils/appgroup';
import { panelApi } from '@/utils/api';
import { k8sproxy } from '@/utils/api';
import { nodeTlsSans } from '@/utils/k3s-tls-san.mjs';

import axios from 'axios';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import {FitAddon} from '@xterm/addon-fit';
import { useNamespaceStore,useLoadingStore } from '@/store'
import { getToken, getK8sinfo } from '@/utils/auth';
import yamlDrawer from '@/components/yaml-drawer.vue';
import setGpu from "./set-gpu.vue";
import { getUserInfo } from '@/utils/auth';
import nodeBind from '@/components/node/node-bind.vue';
import nbPage from '@/components/node/nb-page.vue';
import ddcNode from '@/components/node/ddc-node.vue';
import ndSet from '@/components/node/nd-set.vue';

import yamlEditor from "@/components/yaml-editor.vue";
import { getPermission,getWebshell,getFileEditor } from '@/utils/auth';
import jsyaml from "js-yaml";
import storeInstallDrawer from '@/components/store-install-drawer.vue';
import gatewayPluginMicroapp from '@/components/gateway-plugin-microapp.vue';
import systemInfo from './system-info.vue';
import oversold from './oversold.vue';

const templateYaml = `apiVersion: helm.cattle.io/v1
kind: HelmChart
metadata:
    name: longhorn
    namespace: kube-system
spec:
    chart: https://cdn.w7.cc/w7panel/charts/longhorn-1.7.2.tgz
    createNamespace: true
    set:
        csi.attacherReplicaCount: 1
        csi.provisionerReplicaCount: 1
        csi.resizerReplicaCount: 1
        csi.snapshotterReplicaCount: 1
        defaultSettings.storageReservedPercentageForDefaultDisk: '0'
        longhornUI.replicas: 0
    targetNamespace: longhorn-system
    version: v1.7.2
`

export default {
    data(){
        return {
            namespaceActive: '',
            columns: [
                {
                    title: '名称',
                    dataIndex: 'name',
                    key: 'name',
                },
                {
                    title: 'podCIDR',
                    dataIndex: 'podCIDR',
                    key: 'podCIDR',
                },
            ],
            data: [],
            list: [],
            labelReserve: [
                'beta.kubernetes.io/arch',
                'beta.kubernetes.io/instance-type',
                'beta.kubernetes.io/os',
                'kubernetes.io/arch',
                'kubernetes.io/hostname',
                'kubernetes.io/os',
                'node-role.kubernetes.io/control-plane',
                'node-role.kubernetes.io/master',
                'node.kubernetes.io/instance-type',
                'w7.public-ip',
                'w7.cc/load-public-ip',
            ],
            
            setlabel: {
                show: false,
                reserve: [],
                custom: [],
                name: '',
            },
            
            fuu: {
                show: false,
                list: [],
                row: null,
                start: false,
            },
            nodeDelete: {
                show: false,
                node: null,
                replicas: [],
                loading: false,
                cleaning: false,
                deleting: false,
                cleaned: false,
                force: false,
                hasRisk: false,
            },

            form: {
                show: false,
                defaultURL: '',
                k3s_url: '',
                k3s_token: '',
                command: '',
                ww: false,
                type: 'agent',
                ha: '',
            },
            term: null,
            publicIp: '',
            edgeStatus: 'idle',
            edgeCheckId: 0,
            yamlData: {},
            // commandModal: {
            //     pod_name: '',
            //     containerName: '',
            //     namespace: '',
            //     show: false,
            //     command: '',
            //     item: {},
            // },

            config: {
                type: 1,
                value: '',
            },
            haWarn: false,
            clscf: {
                dialog: false,
            },
            
            permission: [],
            debug: false,
            webshell: '',
            fileeditor: '',
            editPublicIp: {
                show: false,
                name: '',
                ip: '',
                initialIP: '',
                server: false,
                detecting: false,
                loading: false,
            },
            isSubCluster: true,
            systemInfoVisible: false,
            clusterInfo: {
                show: false,
                loading: false,
                ips: [],
                activeTab: 'kubeconfig',
                selectedAddress: '',
                yaml: '',
                kubeconfigLoading: false,
                applying: false,
                isSubCluster: false,
                newType: 'ip',
                newAddress: '',
            },
            usermode: '',

            // nodebindshow: false,

            selectMenu: ['1'],
            hasLonghornSystem: false,
            isFounder: getK8sinfo()?.['w7.cc/role'] === 'founder',
            kiloStatus: '',
            kiloMicroApp: null,
            kiloRequestId: 0,
            installKilo: { show: false },

            installLonghornPlugin: {
                show: false,
            },
        }
    },
    created(){
        let userInfo = getUserInfo();
        this.usermode = userInfo?.['w7.cc/user-mode'];

        this.webshell = getWebshell() == 'true';
        this.fileeditor = getFileEditor() == 'true';
        this.debug = getUserInfo()?.['w7.cc/debug']=='true';
        this.permission = getPermission() || [];
        this.namespaceActive = useNamespaceStore().namespace;
        this.getList();
        this.appInfoPromise = panelApi.get('/app-info', { noAlert: true }).then(res=>{
            const isSubCluster = res.data?.isSubCluster === true;
            this.isSubCluster = isSubCluster;
            if (!isSubCluster) this.getConfig();
            return isSubCluster;
        }).catch(()=>null);
        this.testLonghornSystem();
    },
    watch: {
        selectMenu(){
            this.testLonghornSystem();
            if(this.selectMenu[0]=='4') this.testKilo();
            else this.kiloRequestId++;
        },
        'form.show'(show){
            if(show) this.checkEdgePublicIP();
            else this.edgeCheckId++;
        },
    },
    beforeUnmount(){
        this.kiloRequestId++;
        this.edgeCheckId++;
    },
    components: {
        yamlDrawer,
        setGpu,
        yamlEditor,
        nodeBind,
        nbPage,
        ddcNode,
        ndSet,
        storeInstallDrawer,
        gatewayPluginMicroapp,
        systemInfo,
        oversold,
    },
    computed: {
        kubeconfigAddresses(){
            return [...new Set(this.clusterInfo.ips.filter(item => item.default || item.enable).map(item => item.address).filter(Boolean))];
        },
    },
    methods: {
        async checkEdgePublicIP(){
            const requestId = ++this.edgeCheckId;
            this.edgeStatus = 'checking';
            this.publicIp = '';
            if(this.form.ww){
                this.form.ww = false;
                this.form.k3s_url = this.form.defaultURL;
            }
            try{
                const res = await panelApi.get('/cluster/nodes/public-ip/check', {noAlert:true});
                if(requestId !== this.edgeCheckId || !this.form.show) return;
                this.publicIp = res?.data?.available && res?.data?.ip ? `https://${res.data.ip}:6443` : '';
                this.edgeStatus = this.publicIp ? 'available' : 'unavailable';
            }catch{
                if(requestId !== this.edgeCheckId || !this.form.show) return;
                this.edgeStatus = 'unavailable';
            }
        },
        async testKilo(){
            if(!this.isFounder || this.selectMenu[0]!='4') return;
            const requestId = ++this.kiloRequestId;
            this.kiloStatus = 'loading';
            this.kiloMicroApp = null;
            const groupRequest = k8sproxy.get(groupPath(this.namespaceActive, 'w7panel-kilo'), {noAlert:true})
                .catch(error => ({error}));
            try{
                const microApp = await panelApi.get('/microapp/w7panel-kilo/info', {noAlert:true});
                if(requestId !== this.kiloRequestId) return;
                if(!microApp?.data?.metadata?.name) throw new Error('组网组件前端未就绪');
                this.kiloMicroApp = microApp.data;
                this.kiloStatus = 'ready';
            }catch(error){
                if(requestId !== this.kiloRequestId) return;
                const group = await groupRequest;
                if(requestId !== this.kiloRequestId) return;
                this.kiloStatus = group?.error
                    ? group.error?.response?.status === 404 ? 'missing' : 'error'
                    : group?.data?.status?.install?.phase === 'deployed' ? 'error' : 'installing';
            }
        },
        insLonghorn(){
            this.installLonghornPlugin = {
                show: true,
                path: 'https://zpk.w7.cc/zpk/respo/info/w7panel_longhorn',
            }
            // panelApi.post('/longhorn/install', templateYaml, {loading:true}).then(res=>{
            //     this.$message.success('操作成功')
            //     this.testLonghornSystem();
            // });
        },
        testLonghornSystem(){
            if(this.selectMenu[0]!='2'){return}
            panelApi.get('/helm/releases/longhorn?namespace=longhorn-system',{loading:true,noAlert:true}).then(res=>{
                if(res?.data){this.hasLonghornSystem = true;}
            }).catch(()=>{
                this.hasLonghornSystem = false;
            })
        },
        // async submitTransfer(){
        //     try {
        //         await Promise.all([
        //             this.$refs?.nbpage?.submit()
        //         ]);
        //     } catch (error) {}
        //     this.$message.success('操作成功');
        //     this.getList();
        // },
        downloadClusterInfo(){
            const blob = new Blob([this.clusterInfo.yaml], { type: 'text/plain' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = 'kubeconfig.yaml';
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 0);
        },
        async getKubeconfig(){
            if (!this.clusterInfo.isSubCluster && !this.clusterInfo.selectedAddress) return;
            this.clusterInfo.kubeconfigLoading = true;
            try {
                const res = await panelApi.get('/kubeconfig');
                const config = jsyaml.load(res.data);
                const address = this.clusterInfo.selectedAddress;
                if (address) {
                    const host = address.includes(':') && !address.startsWith('[') ? `[${address}]` : address;
                    (config.clusters || []).forEach(item => {
                        item.cluster.server = `https://${host}:6443`;
                    });
                }
                this.clusterInfo.yaml = jsyaml.dump(config);
            } catch (error) {
                this.$message.error('读取 kubeconfig 失败');
                this.clusterInfo.yaml = '';
            } finally {
                this.clusterInfo.kubeconfigLoading = false;
            }
        },
        async addTlsAddress(){
            const address = this.clusterInfo.newAddress.trim();
            if (!address || !this.isValidTlsAddress(address, this.clusterInfo.newType)) {
                this.$message.warning(this.clusterInfo.newType === 'ip' ? '请输入有效 IP 地址' : '请输入有效域名');
                return;
            }
            if (this.clusterInfo.ips.some(item => item.address.toLowerCase() === address.toLowerCase())) {
                this.$message.warning('地址已存在');
                return;
            }
            this.clusterInfo.ips.push({ address, type: this.clusterInfo.newType, enable: false, default: false });
            this.clusterInfo.newAddress = '';
        },
        isValidTlsAddress(address, type){
            if (type === 'ip') {
                if (address.includes(':')) {
                    try { return new URL(`http://[${address}]`).hostname !== ''; } catch { return false; }
                }
                const octets = address.split('.');
                return octets.length === 4 && octets.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255);
            }
            if (address.length > 253) return false;
            return address.split('.').every(label => label.length > 0 && label.length <= 63 && /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(label));
        },
        async submitClusterInfo(){
            const invalid = this.clusterInfo.ips.find(item => !item.address || !this.isValidTlsAddress(item.address, item.type));
            if (invalid) {
                this.$message.warning(`地址无效：${invalid.address || '(空)'}`);
                return;
            }
            if (new Set(this.clusterInfo.ips.map(item => item.address.toLowerCase())).size !== this.clusterInfo.ips.length) {
                this.$message.warning('地址不能重复');
                return;
            }
            const enabled = this.clusterInfo.ips.filter(item => !item.default && item.enable).map(item => item.address);
            const disabled = this.clusterInfo.ips.filter(item => !item.default && !item.enable).map(item => item.address);
            this.clusterInfo.applying = true;
            try {
                await k8sproxy.patch('/apis/w7panel.com/v1alpha1/settings/k3sconfigs-config',[{
                    op: 'add', path: '/spec/data/k3s.tls-san', value: enabled.join(','),
                },{
                    op: 'add', path: '/spec/data/k3s.tls-san.disabled', value: disabled.join(','),
                },{
                    op: 'replace', path: '/metadata/labels/data-hash', value: String(Date.now()),
                }],{
                    headers: {'Content-Type': 'application/json-patch+json'},
                });
                await this.waitForClusterReady();
                this.$message.success('集群认证信息已生效');
                this.clusterInfo.show = false;
            } catch (error) {
                this.$message.error(error?.message || '应用失败，请确认集群状态后重试');
            } finally {
                this.clusterInfo.applying = false;
            }
        },
        async waitForClusterReady(nodeName){
            const startedAt = Date.now();
            const serverName = nodeName || this.getFirstServer()?.metadata.name;
            if (!serverName) throw new Error('未找到 server 节点');
            // shortcut: Ready after 20 seconds can precede a delayed restart; use an apply status when K3sConfig exposes one.
            while (Date.now() - startedAt < 5 * 60 * 1000) {
                if (Date.now() - startedAt >= 20000) {
                    try {
                        const res = await k8sproxy.get('/api/v1/nodes');
                        const node = (res.data?.items || []).find(item => item.metadata?.name === serverName);
                        if (node?.status?.conditions?.some(condition => condition.type === 'Ready' && condition.status === 'True')) return;
                    } catch {}
                }
                await new Promise(resolve => setTimeout(resolve, 3000));
            }
            throw new Error('等待 K3s 重启超时（5 分钟）');
        },
        async openClusterInfo(){
            let isSubCluster = await this.appInfoPromise;
            if (isSubCluster === null) {
                try {
                    isSubCluster = (await panelApi.get('/app-info')).data?.isSubCluster === true;
                    this.isSubCluster = isSubCluster;
                    if (!isSubCluster) this.getConfig();
                } catch {
                    this.$message.error('读取集群信息失败');
                    return;
                }
            }
            this.clusterInfo = {
                ...this.clusterInfo,
                show: true,
                loading: true,
                ips: [],
                yaml: '',
                selectedAddress: '',
                activeTab: 'kubeconfig',
                isSubCluster,
            };
            if (isSubCluster) {
                k8sproxy.get('/apis/w7panel.com/v1alpha1/settings/k3sconfigs-config').then(async res=>{
                    const data = res?.data?.spec?.data || {};
                    const split = key => (data[key] || '').split(',').map(address => address.trim()).filter(Boolean);
                    let legacyAddresses = [];
                    if (!Object.prototype.hasOwnProperty.call(data, 'k3s.tls-san')) {
                        const config = jsyaml.load(data['k3s.config'] || '') || {};
                        legacyAddresses = Array.isArray(config['tls-san']) ? config['tls-san'] : [];
                    }
                    const configured = [
                        ...split('k3s.default-tls-san'),
                        ...split('k3s.tls-san'),
                        ...split('k3s.public-tls-san'),
                        ...legacyAddresses,
                    ];
                    const addresses = [...new Set(configured.length ? configured : nodeTlsSans(this.getFirstServer()))];
                    this.clusterInfo.ips = addresses.map(address => ({address, type: this.isValidTlsAddress(address, 'ip') ? 'ip' : 'domain', enable: true, default: true}));
                    this.clusterInfo.selectedAddress = this.kubeconfigAddresses[0] || '';
                    await this.getKubeconfig();
                }).catch(()=>{
                    this.$message.error('读取 tls-san 配置失败');
                    this.getKubeconfig();
                }).finally(()=>{ this.clusterInfo.loading = false; });
                return;
            }
            const server = this.getFirstServer();
            const serverIp = server?.status?.addresses?.find(address => address.type === 'InternalIP')?.address || '';
            k8sproxy.get('/apis/w7panel.com/v1alpha1/settings/k3sconfigs-config').then(configRes=>{
                const data = configRes?.data?.spec?.data || {};
                const split = key => (data[key] || '').split(',').filter(Boolean);
                const serverPublicIPs = this.data.filter(node => {
                    const labels = node.metadata?.labels || {};
                    return 'node-role.kubernetes.io/control-plane' in labels || 'node-role.kubernetes.io/master' in labels;
                }).map(node => node.metadata.labels?.['w7.public-ip']).filter(Boolean);
                const defaults = [...new Set([serverIp, ...split('k3s.default-tls-san'), ...split('k3s.public-tls-san'), ...serverPublicIPs].filter(Boolean))];
                const configured = new Map();
                split('k3s.tls-san').forEach(address => configured.set(address, true));
                split('k3s.tls-san.disabled').forEach(address => configured.set(address, false));
                if (!Object.prototype.hasOwnProperty.call(data, 'k3s.tls-san')) {
                    const initialConfig = jsyaml.load(data['k3s.config'] || '') || {};
                    (Array.isArray(initialConfig['tls-san']) ? initialConfig['tls-san'] : []).forEach(address => configured.set(address, true));
                }
                this.clusterInfo.ips = defaults.map(address => ({
                    address, type: this.isValidTlsAddress(address, 'ip') ? 'ip' : 'domain', enable: true, default: true,
                }))
                    .concat([...configured].filter(([address]) => !defaults.includes(address)).map(([address, enable]) => ({
                        address, type: this.isValidTlsAddress(address, 'ip') ? 'ip' : 'domain', enable, default: false,
                    })));
                this.clusterInfo.selectedAddress = serverIp || this.kubeconfigAddresses[0] || '';
                this.getKubeconfig();
            }).catch(()=>this.$message.error('读取集群认证配置失败')).finally(()=>{
                this.clusterInfo.loading = false;
            });
        },
        getFirstServer(){
            return this.data.find(node => {
                const labels = node.metadata?.labels || {};
                return 'node-role.kubernetes.io/control-plane' in labels || 'node-role.kubernetes.io/master' in labels;
            });
        },
        openPublicIp(record){
            this.editPublicIp = {
                show: true, name: record.name, ip: record.publicIp || '', initialIP: record.publicIp || '',
                server: record.controlPlane || record.isServer, detecting: false, loading: false,
            };
        },
        async detectPublicIp(){
            this.editPublicIp.detecting = true;
            try {
                const res = await panelApi.get(`/cluster/nodes/${encodeURIComponent(this.editPublicIp.name)}/public-ip/detect`);
                this.editPublicIp.ip = res.data.ip;
            } catch (error) {
                this.$message.error(error?.message || '自动获取公网 IP 失败');
            } finally {
                this.editPublicIp.detecting = false;
            }
        },
        async toEditPublicIp(){
            const ip = this.editPublicIp.ip.trim();
            if (ip && (ip.includes(':') || !this.isValidTlsAddress(ip, 'ip'))) {
                this.$message.warning('请输入有效的 IPv4 地址');
                return;
            }
            if (ip === this.editPublicIp.initialIP && !this.editPublicIp.server) {
                this.editPublicIp.show = false;
                return;
            }
            this.editPublicIp.loading = true;
            try {
                const res = await panelApi.put(`/cluster/nodes/${encodeURIComponent(this.editPublicIp.name)}/public-ip`, {ip});
                this.editPublicIp.initialIP = ip;
                this.getList();
                if (res.data.restartTriggered) await this.waitForClusterReady(this.editPublicIp.name);
                this.$message.success('公网 IP 已更新');
                this.editPublicIp.show = false;
            } catch (error) {
                this.$message.error(error?.message || '保存或等待集群恢复失败，请确认集群状态');
            } finally {
                this.editPublicIp.loading = false;
            }
        },
        getConfig(){
            // config
            k8sproxy.get('/apis/w7panel.com/v1alpha1/settings/k3sconfigs-config').then(res=>{
                // console.log(res.data);
                let data = res?.data || {};
                if(data.spec?.data?.['k3s.cluster-init']==='false' && data.spec?.data?.['k3s.datastore-endpoint']===''){
                    this.config.type = 1;
                }else if(data.spec?.data?.['k3s.cluster-init']==='true'){
                    this.config.type = 2;
                }else if(data.spec?.data?.['k3s.datastore-endpoint']!==''){
                    this.config.type = 3;
                    this.config.value = data.spec?.data?.['k3s.datastore-endpoint'];
                }
            })
        },
        openYaml(row){
            k8sproxy.get("/api/v1/nodes/"+row.name,{loading:true}).then(res=>{
                let data = res?.data || {};
                this.yamlData = {
                    show: true,
                    data: data,
                    title: data?.metadata?.annotations?.title || data?.metadata?.name,
                    submit: (data)=>{
                        return k8sproxy.put("/api/v1/nodes/" + data?.metadata?.name, data).then(res=>{
                            this.$message.success("修改成功");
                            this.yamlData = {...this.yamlData, show:false,};
                        })
                    }
                }
                console.log(this.yamlData);
            });
        },
        // commandExe(){
        //     let command = 'nsenter -t 1 --mount --uts --ipc --net --pid -- ' + this.commandModal.command;
        //     let cmd = command.split(' ');
        //     cmd = cmd.map(i=>('command='+i));
        //     cmd = cmd.join('&');
            
        //     let params = `podName=${this.commandModal.pod_name}&containerName=${this.commandModal.containerName}&tty=false&namespace=${this.commandModal.namespace}&${cmd}`;
        //     return panelApi.get(`/exec?${params}`,{responseType: 'text', loading:true}).then(res=>{
        //         this.commandModal.show = false;
        //         this.commandModal.command = '';
        //         this.$message.success("执行成功");
        //         this.getList();
        //     }).catch(err=>{
        //         this.$message.error("执行失败");
        //     });
        // },
        toWebshell(item){
            let ip = item.internalIP;
            let token = getToken();
            this.webshelllink = window.microApp?.getData()?.originUrl || '';
            this.webshelllink = this.webshelllink.replace(/\/$/,'') + `/fp/pod-webshell?type=bin/sh&ip=${ip}&api_token=${token}&origin=nodes`;
            let isopen = window.open(this.webshelllink);
            if(!isopen){
                console.log("请在新窗口打开");
            }
            return;

            k8sproxy.get("/api/v1/namespaces/"+ this.namespaceActive +"/pods",{
                params:{
                    labelSelector: `w7.cc/daemonset=w7`
                },
                loading:true,
            }).then(res=>{
                let items = res?.data?.items || [];
                let find = items.find(i=>{
                    if(!i?.status?.hostIP){return false}
                    return i.status.hostIP==ip;
                })
                // if(find){
                //     this.commandModal = {
                //         pod_name: find?.metadata?.name,
                //         containerName: find?.spec?.containers?.[0]?.name,
                //         namespace: find?.metadata?.namespace,
                //         show: true,
                //         command: '',
                //         item: item,
                //     };
                // }
                if(find){
                    let token = getToken();
                    this.webshelllink = window.microApp?.getData()?.originUrl || '';
                    this.webshelllink = this.webshelllink.replace(/\/$/,'') + `/fp/pod-webshell?type=bin/sh&pod=${find.metadata.name}&namespace=${find.metadata.namespace}&containerName=${find?.spec?.containers?.[0]?.name}&api_token=${token}&origin=nodes`;
                    let isopen = window.open(this.webshelllink);
                    if(!isopen){
                        console.log("请在新窗口打开");
                    }
                }
            })
        },
        toFile(item){
            this.$router.push({
                path: '/cluster/nodes-files',
                query: {
                    ip: item.internalIP,
                    podName: item.name,
                },
            })
        },
        termInit(callback){
            document.getElementById("nodeterm").innerHTML = "";
            this.term = new Terminal({
                rendererType: 'dom',
                cursorBlink: false,
            });
            this.term.open(document.getElementById("nodeterm"));

            this.fitAddon = new FitAddon();
            this.term.loadAddon(this.fitAddon);
            this.fitAddon.fit();

            callback && callback();
        },
        openForm(){
            let ip = this.list?.find(i=>i.controlPlane)?.internalIP;
            if(!ip){return}
            this.form.defaultURL = 'https://' + ip + ':6443';
            k8sproxy.get("/api/v1/namespaces/"+ this.namespaceActive +"/pods",{
                params:{
                    labelSelector: `w7.cc/daemonset=w7`
                },
                loading:true,
            }).then(res=>{
                let items = res?.data?.items || [];
                let find = items.find(i=>{
                    if(!i?.status?.hostIP){return false}
                    return i.status.hostIP==ip;
                })
                return {
                    pod_name: find?.metadata?.name,
                    containerName: find?.spec?.containers?.[0]?.name,
                    namespace: find?.metadata?.namespace,
                }
            }).then(d=>{
                let command = 'nsenter -t 1 --mount --uts --ipc --net --pid -- cat /var/lib/rancher/k3s/server/node-token';
                let cmd = command.split(' ');
                cmd = cmd.map(i=>('command='+i));
                cmd = cmd.join('&');

                let params = `podName=${d.pod_name}&containerName=${d.containerName}&tty=false&namespace=${d.namespace}&${cmd}`
                return panelApi.get(`/exec?${params}`,{responseType: 'text', loading:true})
            }).then(res=>{
                let k3s_token = res?.data || '';
                this.form.k3s_url = this.form.defaultURL;//this.publicIp? (this.publicIp + ':6443') : this.form.defaultURL;
                this.form.k3s_token = k3s_token.replace(/\n/g,'');
                this.form.show = true;
                this.form.command = false;
                this.form.ww = false;
            }).catch(()=>{
                console.log('获取token失败')
            })
        },
        submitForm(){
            this.$refs.form.validate(error=>{
                if(error){return}
                // let origin = window.origin;
                // if(window.__MICRO_APP_ENVIRONMENT__){
                //     origin = window.microApp?.getData()?.requestUrl?.replace(/\/$/,'') || '';
                // }
                let master = this.list.find(i=>i.master);
                let nodename = ' K3S_NODE_NAME=' + this.form.type + this.getMaxNum(this.form.type);
                let version = master? ' INSTALL_K3S_VERSION='+master.version : '';
                let ha = this.form.ha? (` K3S_DATASTORE_ENDPOINT=${this.form.ha}`) : '';
                let uuid =  ` UUID=${this.createName(12)}`;
                
                // let url = `${origin}`;
                // let ip = this.list?.find(i=>i.master)?.internalIP;
                // let localurl = window.location.protocol+'//' + ip + ':' + window.location.port;
                // this.form.command = `curl -sfL ${ this.form.ww? url : localurl }/k3s-${this.form.type}.sh | K3S_URL=${this.form.k3s_url} K3S_TOKEN=${this.form.k3s_token}${uuid}${ha}${nodename}${version} sh -`;
                this.form.command = `curl -sfL https://w7panel.com/installer/install.sh | K3S_URL=${this.form.k3s_url} K3S_TOKEN=${this.form.k3s_token}${uuid}${ha}${nodename}${version} sh -`;
                this.$nextTick(()=>{
                    this.termInit(()=>{
                        let e = this.form.command;
                        if(!this.term){return}
                        this.term.reset();
                        e = e.replace(/\x20+/g,' ');
                        e = e.replace(/(?<!\r)\n/g,'\r\n');
                        setTimeout(()=>{this.fitAddon.fit();},30);
                        setTimeout(()=>{this.term.write(e);},60);
                    });
                })
            })
        },
        getMaxNum(type){
            let regexp = new RegExp('^'+type+'\\d+$');
            let list = this.list.filter(i=>regexp.test(i.name)).map(i=>Number(i.name.match(/\d+$/)[0]));
            return list.length? Math.max(...list) + 1 : 1;
        },
        async delfuu(){
            this.fuu.start = true;
            try {
                for(const item of this.fuu.list){
                    if(!this.fuu.show){return}
                    const {namespace, name, uid, resourceVersion} = item;
                    await k8sproxy.delete(`/api/v1/namespaces/${namespace}/pods/${name}`, {
                        data: {apiVersion: 'v1', kind: 'DeleteOptions', preconditions: {uid, resourceVersion}},
                    });
                    item.check = true;
                }
                this.$message.success('操作成功');
            } finally {
                this.fuu.start = false;
                this.fuu.show = false;
            }
        },
        async openFuu(row){
            const {data} = await k8sproxy.get('/api/v1/pods', {
                params: {fieldSelector: `spec.nodeName=${row.name}`},
                loading: true,
            });
            this.fuu.list = (data?.items || []).filter(({spec, metadata}) => {
                const {namespace, labels, annotations} = metadata;
                const denyDelete = annotations?.['app.w7panel.com/deny-delete'] ?? annotations?.['w7.cc/deny-delete'];
                return spec.nodeName === row.name && denyDelete !== 'true'
                    && !['kube-system', 'higress-system'].includes(namespace)
                    && !['w7panel', 'w7panel-offline'].includes(labels?.app);
            }).map(({metadata: {namespace, name, uid, resourceVersion}}) => ({namespace, name, uid, resourceVersion}));
            if(!this.fuu.list.length){
                this.$message.info('当前节点没有可驱逐的 Pod');
                return;
            }
            this.fuu.show = true;
        },
        toDelete(item){
            this.nodeDelete = {
                show: true,
                node: item,
                replicas: [],
                loading: true,
                cleaning: false,
                deleting: false,
                cleaned: false,
                force: false,
                hasRisk: false,
            };
            panelApi.get(`/cluster/nodes/${item.name}/longhorn-replicas`, {noAlert:true}).then(res=>{
                const replicas = res?.data || [];
                this.nodeDelete.replicas = replicas.map(i=>({...i, check:false}));
                this.nodeDelete.hasRisk = replicas.some(i=>i.forceRequired);
				this.nodeDelete.cleaned = replicas.length === 0;
            }).catch(()=>{
                this.nodeDelete.show = false;
            }).finally(()=>{
                this.nodeDelete.loading = false;
            });
        },
        cleanLonghornReplicas(){
            if(this.nodeDelete.hasRisk && !this.nodeDelete.force){
                this.$message.warning('请确认唯一健康副本删除风险');
                return;
            }
            this.nodeDelete.cleaning = true;
            panelApi.post(`/cluster/nodes/${this.nodeDelete.node.name}/longhorn-replicas/delete`, {
                force: this.nodeDelete.force,
            }).then(()=>{
                this.nodeDelete.replicas.forEach(i=>i.check = true);
                this.nodeDelete.cleaned = true;
                this.$message.success('Longhorn 副本已清理');
            }).finally(()=>{
                this.nodeDelete.cleaning = false;
            });
        },
        confirmDeleteNode(){
            this.nodeDelete.deleting = true;
            panelApi.delete(`/cluster/nodes/${this.nodeDelete.node.name}`).then(()=>{
                this.nodeDelete.show = false;
                this.$message.success('节点已删除');
                this.getList();
            }).finally(()=>{
                this.nodeDelete.deleting = false;
            });
        },
        checkReserve(v){
            if(this.labelReserve.indexOf(v)>-1){ this.$message.warning('不能使用保留标签') }
        },
        // 提交编辑标签
        submitSetlabel(){
            if (this.setlabel.custom.some(item => this.labelReserve.includes(item.key))) {
                this.$message.warning('不能修改保留标签');
                return;
            }
            this.setlabel.custom = this.setlabel.custom.filter(i=> (i.key && i.value) );
            let arr = this.setlabel.reserve.concat(this.setlabel.custom);
            let obj = {};
            arr.map(i=> obj[i.key] = i.value)
            
            let json = this.data?.find(i=>i.metadata.name == this.setlabel.name);
            if(json){
                json.metadata.labels = obj;
                k8sproxy.put('/api/v1/nodes/'+this.setlabel.name,json).then(res=>{
                    if(!res?.data){return}
                    this.$message.success('操作成功');
                    this.setlabel.show = false;
                    this.getList();
                });
            }else{
                this.$message.warning('节点不存在');
            }
        },
        unschedulable(item){
            let data = {spec:{unschedulable:item.unschedulable}}
            k8sproxy.patch('/api/v1/nodes/'+item.name,data,{
                headers: {'Content-Type': 'application/strategic-merge-patch+json'}
            }).then(res=>{
                if(!res?.data){return}
                this.$message.success('操作成功');
                this.getList();
            });
        },
        openSetLabels(item){
            let json = this.data?.find(i=>i.metadata.name == item.name);
            this.setlabel.show = true;
            let labels = json.metadata?.labels || {};
            let reserve = [];
            let custom = [];
            for(let i in labels){
                if(this.labelReserve.indexOf(i)>-1){
                    reserve.push({key:i, value:labels[i]});
                }else{
                    custom.push({key:i, value:labels[i]});
                }
            }
            this.setlabel.reserve = reserve;
            this.setlabel.custom = custom;
            this.setlabel.name = item.name;
        },
        getList(){
            k8sproxy.get('/api/v1/nodes',{loading:true}).then(res=>{
                if(!res?.data){return}
                let data = res.data?.items || [];
                this.data = data;
                let list = data.map(item=>{
                    let ready = item?.status?.conditions?.find(i=>i.type=='Ready')?.status == 'True';
                    
                    return {
                        name: item.metadata.name,
                        podCIDR: item.spec.podCIDR,
                        internalIP: item.status.addresses.find(address=>address.type==='InternalIP')?.address || '',
                        // publicIp: item.status.addresses[1]?item.status.addresses[1].address:'',
                        publicIp: item.metadata.labels?.['w7.public-ip'],
                        osImage: item.status.nodeInfo.osImage,
                        Hostname: item.status.nodeInfo.machineID,
                        containerRuntimeVersion: item.status.nodeInfo.containerRuntimeVersion,
                        unschedulable: !!item.spec.unschedulable,
                        labels: item.metadata.labels,
                        taints: item.spec.taints,
                        master: item?.metadata?.labels?.['node-role.kubernetes.io/master'] !== undefined || item?.metadata?.labels?.['node-role.kubernetes.io/control-plane'] !== undefined,
                        controlPlane: item?.metadata?.labels?.['node-role.kubernetes.io/control-plane'] !== undefined,
                        customTag: item?.metadata?.labels?.['node-role.kubernetes.io/custom'],
                        storage: item?.metadata?.labels?.['node.kubernetes.io/storage'],
                        storageTag: item?.metadata?.labels?.['node-role.kubernetes.io/storage'] === 'true',
                        containerName: '',
                        version: item?.status?.nodeInfo.kubeletVersion,
                        swap: item?.metadata?.annotations?.['w7.cc.swap'],
                        isServer: item?.metadata?.labels?.['node-role.kubernetes.io/master'] !== undefined,
                        
                        cpu: item.status.allocatable.cpu,
                        memory: (Number(item.status.allocatable.memory.replace(/[a-zA-z]/g,'')) / 1024 / 1024 ).toFixed(2),
                        ready: ready,
                    }
                })
                // 根据名称排序
                list.sort((a,b)=>{
                    if(a.name < b.name){
                        return -1;
                    }else if(a.name > b.name){
                        return 1;
                    }else{
                        return 0;
                    }
                })

                this.list = list;
                
                let previousDefaultURL = this.form.defaultURL;
                let master = this.list.find(i=>i.master);
                this.form.defaultURL = master?.internalIP ? 'https://' + master.internalIP + ':6443' : '';
                if(this.form.show){
                    if(this.form.k3s_url === previousDefaultURL) this.form.k3s_url = this.form.defaultURL;
                    this.checkEdgePublicIP();
                }
            }).then(()=>{
                return k8sproxy.get('/apis/metrics.k8s.io/v1beta1/nodes')
            }).then(res=>{
                let d = res?.data?.items || [];
                d.map(i=>{
                    let find = this?.list?.find(f=>f.name==i.metadata.name);
                    if(find){
                        find.usedCpu = (Number(i.usage.cpu.replace(/[a-zA-z]/g,'')) / 1000 / 1000 / 1000).toFixed(2);
                        find.usedMemory = (Number(i.usage.memory.replace(/[a-zA-z]/g,'')) / 1024 / 1024 ).toFixed(2);
                    }
                })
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
    },
}
</script>

<style>
.nodestable .opt-icon{cursor:pointer; box-sizing:border-box; display:inline-block; line-height:1; min-width:24px; padding:4px; border-radius:2px; font-size:16px; color:#165dff;}
body[arco-theme='dark'] .filetable .opt-icon{color:#3c7eff;}
.nodestable .opt-icon:hover{background:var(--color-secondary-hover);}
.nodestable .opt-icon + .opt-icon{margin-left:10px;}
</style>
<style scoped>
.kilo-layout{height:100%;min-height:0;}
.kilo-layout > .arco-layout,.kilo-content{min-height:0;}
.kilo-content{padding:0;}
.kilo-page{width:100%;height:100%;min-height:480px;}
.kilo-status{padding:20px;color:var(--color-text-3);}
.kilo-page :deep(wujie-app){display:block;height:100%;overflow:auto;}
.mb-10{margin-bottom:10px;}
.pods{max-height:500px; overflow:auto;}
.pods .item{min-height:36px; padding:4px 10px 4px 0; border-bottom:1px solid #eee;}
.point{width:8px; height:8px; border-radius:50%; background:#999; display:inline-block; margin-right:6px;}
.point.red{background:#D00805;}
.point.green{background:#00A870;}
</style>
