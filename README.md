# W7Panel 前端

基于 Vue 3 + TypeScript + Arco Design 的 Kubernetes 云原生应用管理平台前端。

MicroApp 的 `app:` 借用菜单支持 `app:应用标识?namespace=目标空间#/路由`，未指定 namespace 时沿用来源应用空间。目标信息、frontprops、静态资源、后端代理和运行缓存按目标空间定位，宿主页面仍保留来源应用上下文，`#` 后的页面参数保持原样。借用菜单的目标页面可从 `$wujie.props.sourceApplication` 读取提供菜单的应用实例标识和命名空间。接入示例见[微应用接入](../docs/src/development/frontend/microapps.md)。

制品安装进度和日志按 AppGroup 部署记录中每个 Job 的实际 namespace 查询 Job、Pod、事件与日志；应用和 AppGroup 使用应用目标 namespace，两者可以不同。

应用管理按 AppGroup 的 `metadata.labels["w7panel.com/addon-type"]` 分页展示：普通“应用列表”排除 `tradition`、`system-image` 和 `cloud-desktop`，`tradition` 在“建站应用”管理，`system-image` 在“轻虚拟机”管理，`cloud-desktop` 在“轻云桌面”管理；没有类型标签或尚未独立管理的其他类型仍由普通应用列表兜底展示。专用制品市场、制品安装完成后的“返回列表”，以及安装页和应用详情面包屑都会按入口或当前应用类型返回对应列表。网关插件 AppGroup（`gateway-plugin`）只在网关插件页面管理，不在顶部菜单、应用直达和普通应用列表中展示；应用插件 AppGroup（`app-plugin`）的功能会聚合到所依赖的建站应用中，同样不在应用列表中单独展示。

Wujie 应用通过 `props.handles` 获得 `getAppLicenseInfo(appgroup?, options)` 和 `validateApp(appgroup?, options)`。进入非“授权与续费”页面时，宿主会在后台读取当前应用的 `validate`，默认复用 30 秒缓存；市场明确返回不可用时展示原因，但查询异常不阻断应用启动。应用可主动调用，并通过 `force` 强制刷新。不传 `appgroup` 时读取当前 AppGroup；传入时由面板后端根据已安装 AppGroup 解析 ZPK 来源，不依赖目标应用是否存在 MicroApp。`validateApp` 复用同一查询并只返回市场生成的 `validate`，面板不重复实现试用或退款规则。

应用详情使用 `/app/appgroup/{groupName}`，独立菜单使用 `/appgroup/{groupName}/micro`。分组名取 AppGroup 的 `metadata.name`。资源详情从分组标签读取归属空间，微应用入口按 `w7panel.com/group-name` 查找实际资源。建站应用通过 `w7panel.com/depends.appgroup.<groupName>` 反向索引查找插件 MicroApp，插件仍归属于自己的 AppGroup。完整组名超过 46 个字符时，仅查询本组 MicroApp。

聚合后的 MicroApp 支持通用展示协议：`metadata.labels["addon.w7panel.com/presentation-key"]` 表示能力类型，`metadata.annotations["addon.w7panel.com/presentation-mode"]` 使用 `multiple` 保留同类全部入口，使用 `singleton` 时同一能力按现有 MicroApp 显示顺序只保留第一个入口。面板只解释这两个通用字段，不硬编码具体能力名称。

应用详情和顶部菜单启动 MicroApp 时，Wujie props 通过 `reverse_dependent_apps` 注入所有依赖当前 AppGroup 的应用摘要；该字段不包含当前 AppGroup 自身依赖的应用。

Wujie 通用宿主 handles 包含关联插件的升级检测、前往升级和卸载能力。升级检测复用应用列表的 `/panel-api/v1/zpk/upgrade-info` 参数与逻辑，确认存在新版本后才进入面板安装升级页；卸载通过面板权限下的 AppGroup 删除流程执行。

应用列表、应用详情、网关插件页和 Wujie 宿主统一使用 AppGroup 级联卸载流程。卸载目标应用前会按 `spec.dependencies` 的反向索引递归卸载依赖它的应用，并等待每个 AppGroup 的 finalizer 和卸载 Hook 完成；依赖查询、卸载或等待失败时停止后续删除，不提前卸载目标应用。

## 技术栈

- **Vue 3.5** - 响应式框架
- **TypeScript** - 类型安全
- **Arco Design** - UI 组件库
- **Pinia** - 状态管理
- **Vue Router** - 路由管理

## 项目结构

```
w7panel-ui/
├── src/
│   ├── api/                   # API 接口
│   ├── assets/                # 静态资源
│   ├── components/            # 公共组件
│   │   └── navbar/           # 导航栏
│   ├── hooks/                 # 组合式 API
│   ├── router/                # 路由配置
│   │   └── routes/           # 路由模块
│   ├── store/                # 状态管理
│   ├── styles/                # 全局样式
│   ├── utils/                 # 工具函数
│   └── views/                 # 页面组件
│       ├── app/               # 应用管理
│       ├── cluster/           # 集群管理
│       ├── gateway/           # 网关与网关插件管理
│       ├── storage/           # 存储管理
│       └── system/            # 系统管理
├── public/                    # 公共资源
└── dist/                      # 构建输出
```

## 快速开始

### 环境要求

- Node.js 18+

### 安装依赖

```bash
cd w7panel-ui
npm install --legacy-peer-deps
```

### 开发模式

```bash
npm run dev
```

### 构建生产版本

```bash
npm run build
```

构建输出在 `dist/` 目录，需要复制到后端 `kodata/` 目录：

```bash
cp -r dist/* $BASE_DIR/dist/kodata/
```

## 主要功能页面

ZPK 安装页会在读取配置和提交安装时识别结构化订单绑定冲突：域名冲突展示原绑定域名；应用引用冲突支持跳转原面板应用列表，按唯一应用标识定位并标记待卸载应用，或在风险确认后通过原有 `reinstall` 流程强制覆盖旧安装记录。

ZPK 配置读取会返回制品服务按分类汇总的 `supportCluster`，安装页根据当前面板的主/子集群等级停止不受支持的安装。根应用和必装依赖在配置加载时校验；可选依赖只在安装参数预先启用或用户打开安装开关时校验。该流程不依赖入口，覆盖制品市场、制品开发、依赖安装和直达链接。

多应用 ZPK 的安装页按启动参数的 `module_name` 解析依赖。安装器优先在 `/panel-api/v1/zpk/config` 返回的应用列表中匹配模块，并始终按当前参数的 `name` 读取来源应用的同名启动参数；`values_text` 不参与同制品应用之间的参数映射。列表中没有时再查询已安装的外部依赖。当 `PVC_NAME` 指定了 `module_name` 时，会直接继承来源应用选择的 PVC，并同时写入该子应用的启动参数和安装选项 `pvcname`。

| 模块 | 路由 | 说明 |
|------|------|------|
| 集群概览 | `/cluster/panel` | 存储卷使用率通过 `/metrics/usage/disk?scope=pvc` 汇总所有空间的已绑定 PVC。采集中自动刷新。部分采集时只按已覆盖容量计算使用率，隐藏卷数量，悬停“估算用量”可查看 Longhorn 估算明细和快照影响。存储设备页沿用无参数接口。 |
| 节点管理 | `/cluster/nodes` | K8s 节点管理 |
| 应用列表 | `/app/apps` | 普通应用部署和管理，不显示建站应用、轻虚拟机与轻云桌面 |
| 建站应用 | `/app/traditional-apps` | 管理 `w7panel.com/addon-type=tradition` 的 AppGroup，并从制品市场“传统应用”分类新建应用 |
| 轻虚拟机 | `/app/lightweight-vms` | 管理 `w7panel.com/addon-type=system-image` 的 AppGroup，并从制品市场“系统镜像”分类新建应用 |
| 轻云桌面 | `/app/cloud-desktops` | 管理 `w7panel.com/addon-type=cloud-desktop` 的 AppGroup；新建进入 `/app/cloud-desktops/create`，固定制品市场“轻云桌面”分类并隐藏分类切换 |
| 应用详情 | `/app/appgroup/{groupName}` | 应用资源管理；按 `w7panel.com/group-name` 展示当前应用 MicroApp，并通过 `w7panel.com/depends.appgroup.<groupName>` 聚合应用插件 MicroApp；同一角色关联多个 MicroApp 时按 `w7panel.com/order` 排序、按 MicroApp `spec.title` 增加默认展开的二级分组，各菜单按所属 Binding 读取同名 `roleConfig`；Wujie props 的 `reverse_dependent_apps` 直接从依赖方 MicroApp 元数据汇总 |
| 顶部微应用 | `/appgroup/{groupName}/micro` | 按 `w7panel.com/group-name` 聚合同组 MicroApp，并通过 MicroApp 依赖标签补充应用插件入口；仅同一角色关联多个 MicroApp 时按 `w7panel.com/order` 排序、按 `spec.title` 二级分组并默认展开；点击菜单时切换所属 MicroApp 和 Binding 运行配置，同时保持 Wujie AppGroup 上下文稳定 |
| 容器列表 | `/app/appgroup/{groupName}/pod` | Pod/容器管理 |
| 存储设备 | `/storage/disk` | Longhorn 存储 |
| 资源浏览器 | `/cluster/resource` | K8s 资源浏览 |
| 网关插件 | `/gateway/plugins` | 读取 `zm.w7.com` 制品市场网关插件清单，按类型分类展示，支持待安装插件直接安装，并提供官方应用保护、AppGroup 制品更新、独立的全局/规则开关、基于 `namespace/ingressName` 的规则配置、共享 Ingress 规则拆分、Ingress 删除清理、MicroApp 配置界面和 YAML 预览编辑 |
| AI 代理 | `/gateway/aiproxy` | AI 代理与 Key Auth 插件安装检测及引导、AI 域名插件自动开启、Higress 供应商专属配置、代理服务器、模型候选、Token 故障转移、权重、Key Auth 消费者、模型白名单和关联资源删除检测 |

AI 代理复用制品安装的 AI Proxy、Key Auth 和请求校验 WasmPlugin；其中两个通用插件统一展示为“Key Auth 认证”和“请求校验”，不使用 AI 专属名称。页面只按制品 group name 检测依赖并引导进入制品安装，不按 `*.internal` 资源名兜底，也不再自动创建 Higress 默认插件。域名仍以业务命名空间的 Ingress 为数据源，不依赖默认关闭的 Higress Console。AI Proxy、Key Auth、请求校验以及“域名管理 → 更多”的域名级规则统一使用 `namespace/ingressName`，不使用插件全局开关；旧 `domain`/裸 Ingress、Provider Secret、旧 Provider ID/名称、消费者 Secret `key` 和单数 `credential` 均不再读取或迁移。

## UI 组件

使用 Arco Design Vue 组件库，详见 [Arco Design Vue](https://arco.design/vue)

## 测试

```bash
# 面板功能测试
cd $BASE_DIR/tests
bash panel-ui-test.sh all

# 压缩功能测试
bash compress-ui-test.sh all
```

## 相关文档

- [UI 菜单地图](../docs/testing/ui/ui-menu-map.md)
- [UI 测试报告](../docs/testing/ui/)
- [用户手册](../docs/user-guide/)

### 新建建站应用市场筛选

已安装建站应用仍只查询 tradition，应用插件仍由原插件过滤逻辑处理。新建建站应用入口通过重复 tags 参数向嵌入市场传递“传统应用”和“应用插件”，免费制品及已购应用按任一标签匹配筛选；需要市场前后端同步部署。

### 计划任务诊断

任务执行记录支持运行日志、容器事件与 Pod 切换；容器事件包含当前 Job 和所选 Pod 的 Kubernetes 事件，可排查调度、镜像拉取和容器创建失败。


### 容器状态辅助诊断（2026-10-19）

任务日志默认显示业务容器输出。点击上方「容器状态」展开状态与 Kubernetes 事件，运行日志保留在下方；再次点击收起。启动或运行异常时入口标红并提示原因。诊断区支持切换 Pod 与刷新状态，默认选择最新创建的 Pod。

制品安装进度页和配套管理应用核对 AppGroup 实际名称和归属空间。域名绑定、灰度发布和策略页展示接口返回的同组服务，包含跨空间 Service。网关规则沿用 Ingress 的实际空间。安装进度页在任务日志前显示安装 Job 的实际阶段与原因，支持无 Pod 时查看创建事件、调度资源不足、镜像拉取失败及任务完成状态。

镜像源配置统一从「集群管理 → 镜像管理 → 修改镜像源」进入，支持原有 YAML 配置读取与保存，权限要求保持不变。

### 集群工作负载诊断

资源管理的 apps 分组下，Deployment、StatefulSet、DaemonSet 和 ReplicaSet 支持选择 Pod 查看日志或连接终端。复用应用详情的 pod-log 组件及 pod-webshell 页面，按资源命名空间和完整标签选择器查询 Pod。

## 安装资源参数（2026-11-26）

安装表单识别制品启动参数类型 resource-cpu、resource-memory、resource-gpu、resource-bandwidth，集中展示资源配置。统一“不限制资源”开关首次默认开启，默认值仍展示；关闭后应用输入值，空项仍不限制。切换开关保留填写内容，沿用现有启动参数提交接口。表单按应用提交总值。新版 ZPK 生成的 Deployment 和 StatefulSet 按各自初始副本数分配 CPU、内存及带宽。DaemonSet 按节点使用整份配置，自定义业务 Job 使用自身资源。

应用详情的资源概览可见时通过 `GET /panel-api/v1/namespaces/{namespace}/appgroups/{group}/usage` 查询当前组的 CPU、内存和系统盘，每次请求结束 10 秒后刷新。切组、离开或页面隐藏时取消旧请求。计划任务只在展开含 CPU、内存、系统盘或任一方向带宽配额的浮层时查询，含带宽或系统盘配额时同频刷新，收起时停止。计划任务浮层中的带宽以 Mbps 展示，优先使用监控服务的最近两次采样。系统盘配额和实际用量使用 `rootfs-disk-size`，以 Mi/Gi 展示。应用概览在启动和调整规格前按 `sysrunc.io/rootfs-disk-volume` 合并共享卷，同卷取最大容量，未声明卷名时按副本累加。容器临时存储 `ephemeral-storage` 单独计算。配置了 Sysbox 系统目录时，后端按目录统计，实测用量缺失时，前端不使用 PVC 容量或整卷读数补缺。两处均不显示采样和卷统计说明，也不显示 `longhorn-actual-size`。缺指标显示 `-`，实测零值正常显示。实测值仅用于展示，配额校验使用模板声明和已分配量。

应用详情的资源概览允许有应用编辑权限的创始人修改整组配额。根据安装来源修改 Install 或 BootstrapInstall 的 `spec.scheduling.resourceLimits.resources`，清空某项时写入 `"0"`。未关联安装声明时直接修改 AppGroup，同步 `coveredResources`，清空时删除对应键。来源失效或不明确时禁止提交。default 的同名安装记录没有分组回执时，必须核对 AppGroup 保存的来源 UID，避免编辑或启停其他应用。

资源概览的复制、删除、重启和停用默认置灰，勾选应用后仅对所选且支持该操作的工作负载生效。刷新或更改筛选条件会清空勾选。复制和删除使用各自的命名空间，手动组的首个工作负载受删除保护。重启更新工作负载模板。停用 Deployment 或 StatefulSet 会记录原副本数并缩容到 0，勾选已停用项后可启动，恢复前重新校验组配额。

全选后停用也只修改支持该操作的工作负载。如果 Install 或 BootstrapInstall 已通过 `spec.enabled` 停用整个应用组，需要勾选组内全部应用，再点击同一个“启动”按钮。确认框会提示启动范围包含列表以外的资源。确认后通过 JSON Patch 启用安装声明，需要相应声明的修改权限。

资源概览中，未设限的 CPU、内存和副本数按节点可分配总量展示，无法读取时显示 `-`。系统盘用量和已配置的限额取自 `rootfs-disk-size`。未设限时，汇总工作负载引用、Helm 清单声明及 StatefulSet 卷模板生成的 PVC，按命名空间和名称去重。

- local-path 根据绑定 PV 的节点和宿主机路径，在节点监控指标 `node_filesystem_size_bytes` 中匹配路径最深的挂载点，取所在文件系统总容量。同一节点上的同一设备只计一次。
- Longhorn 和其他独立卷取 PVC 的绑定容量 `status.capacity.storage`。

混用多种存储时，将去重后的容量相加。无关联 PVC、缺少必要的读取权限或监控数据不完整时，总量显示 `-`。参考总量只用于展示和计算进度。

带宽卡显示手动分配的有效限额，未分配时显示 0 Mbps，进度条上限固定为 2000 Mbps。上下行限额不同时，按“上行 / 下行 / 2000 Mbps”显示数值，在同一条进度条中依次显示蓝色上行和绿色下行。合计超过 2000 Mbps 时，两段按比例缩放至满格，数值保持原样。共用限额只计算一次。实时流量不影响带宽卡。

计划任务配额浮层按受限方向显示带宽，单位为 Mbps。修改组带宽时同步更新 `egress-bandwidth` 和 `ingress-bandwidth`。单副本带宽按安装副本数换算后写入制品声明的 `resource-bandwidth` 参数，默认参数名为 `W7_RESOURCE_BANDWIDTH`。保存前仍按两个方向分别校验配额。运行 `LOCAL_MOCK=true node --test scripts/app-overview.test.mjs` 验证。

## 应用安装脚本命名

安装专用工具和回归脚本统一使用 `app-install-` 前缀，保留原有 JS / TS 类型与导出方法：

| 工具 | 职责 |
| --- | --- |
| `src/utils/app-install-notice.ts` | 安装 / 升级授权提示及强制重装确认 |
| `src/components/domain-template-input.vue` | 域名管理按 Service 所属应用组的 `spec.network.domainTemplate` 固定前后缀，输入一段并回传完整主机名。卡片、反向代理和绑定域名共用 |
| `src/utils/app-install-domain-group-values.js` | 域名分组初始化、校验与提交值 |
| `src/utils/app-install-resources.ts` | 安装资源参数识别、取值与校验 |
| `src/utils/app-install-license-info.ts` | 已安装应用授权信息查询与可用性检查 |

对应测试为 `scripts/app-install-*.test.cjs`，可运行 `node --test scripts/app-install-*.test.cjs`。授权查询同时由 `scripts/detail-micro-entry.test.cjs` 回归。通用 HTML 净化保留在 `html-notice.ts`。

应用弹框 `handles.openApp({appgroup, namespace, path, title})` 可显式指定安装实例的 namespace。弹框及内部页面切换保留该实例定位，信息、运行参数与代理请求使用同一 namespace。

`openApp` 可传入 `showMenu: true` 在弹框展示该实例的应用菜单；不传时沿用默认隐藏菜单的行为。

### 微应用系统变量（2026-12-01）

前端在现有 frontprops 响应上统一提供 `appgroup`、`cloud_userinfo: { uid, openid, nickname }` 和 `oidc_endpoint`，保留 `group/openid/nickname/cloud_uid` 兼容字段。普通微应用与网关插件通过顶层属性及 `frontend_props` 传递，应用市场沿用 `frontend_props`；iframe 查询中的云端用户对象序列化为 JSON。OIDC 发现地址固定为 `http://w7panel-offline.default.svc.cluster.local:8000/panel-api/v1/oidc/.well-known/openid-configuration`，不修改 Server API 或代理请求头的服务端替换规则。

微应用系统 props 的请求和组装统一维护在 `src/utils/wujie-system-props.js`：`loadWujieSystemProps` 读取原接口并处理兼容字段，`createWujieProps` 解析系统变量引用并合并顶层及 frontend_props。各页面仅保留业务属性和生命周期检查；市场保持仅在 frontend_props 提供系统凭证。

## 用户资料格式（2026-12-07）

用户管理读取 `spec.base.login.nickname/phone`、`metadata.annotations["w7panel.com/namespace"]`，兼容旧用户资料及 K3k namespace 标签/注解；新增用户 namespace 默认等于资源名。编辑仅提交基础登录字段和实际修改的密码哈希，保留头像、第三方授权及原 namespace。登录框支持昵称或手机号；用户 ID 与第三方绑定由服务端处理。离线回归：`node --test scripts/user-format.test.mjs`。

用户管理页创建 User 时显式设置同名 metadata.annotations["w7panel.com/namespace"]、随机 w7panel.com/userid 和 w7panel.com/user-format=2，不依赖 User Webhook；编辑继续保留原 namespace 和 userid。

用户管理 namespace 仅读取 w7panel.com/namespace 注解及旧 K3k 数据，不读取未部署过的 spec.namespace。

用户表单读写 base.login.nickname/phone，保留 base.info 和未修改的密码哈希；创建、编辑同步 w7panel.com/nickname、w7panel.com/phone 标签，清空使用 merge-patch null 移除。新 userid/namespace/user-format 注解均采用 w7panel.com/ 前缀。

### 配套管理应用

资源详情从 AppGroup 的 `spec.manager` 读取配套管理应用；未安装时创始人可打开原有安装抽屉，在关联 namespace 使用关联 AppGroup 名称安装，普通账户提示联系创始人。查询失败不会误判为未安装，提示不阻塞业务实例运行。Seller 定位平台应用的菜单入口可附带 `managerAddonUrl`，供平台应用不存在时展示安装提示。配套应用就绪后，入口显示在左侧“业务管理”菜单，顶部只展示异常提醒。此状态检查独立于 MicroApp 菜单发现和 Wujie 初始化，二者仍只使用 MicroApp API。

回归：`node --test scripts/application-manager.test.cjs scripts/detail-micro-entry.test.cjs`，以及现有 `scripts/app-install-*.test.cjs`；执行 `npm run build` 检查页面编译。

### 应用组访问地址

应用列表与安装页读取 AppGroup 的 `status.network.domains` 和 `status.network.defaultDomain`。修改默认域名时，域名页只更新网络状态里的默认地址，继续同步首个工作负载首容器的 `DOMAIN_URL`。回归使用 `node --test scripts/appgroup-metadata.test.mjs scripts/app-install-addon-status.test.cjs scripts/ingress-domain-policy.test.cjs`。

### 站点配置内嵌页

应用详情向站点工具提供 `getSitePanelUrl(view, target)`。文件、终端和日志按组 UID 和 `status.runtime.items` 核实主应用，在实际空间读取 Deployment 并校验 UID。内嵌文件页直接使用已核实的 Deployment。旧工具只传视图名时，与旧版文件菜单一样按组内唯一工作负载或发布名等信息定位。菜单发现和 Wujie 初始化保持独立。回归使用 `LOCAL_MOCK=true node --test scripts/site-panel*.test.cjs scripts/site-file-menu.test.cjs scripts/detail-micro-entry.test.cjs scripts/file-target-selection.test.cjs scripts/native-site-files-navigation.test.cjs`。

### 安装任务与部署详情

应用详情的“执行脚本”在所选工作负载的空间查询 Job。列表同时匹配完整应用组名、`w7panel.com/job-source=appgroup` 和 `app` 标签。日志使用同一空间，安装任务只读。用 `node --test scripts/jobgroup-page.test.cjs scripts/native-site-files-navigation.test.cjs` 验证切换子应用和跨空间查询。

安装页读取 AppGroup 的 `status.install.job`，按实际空间和任务名查看主 Job 的状态与日志。任务清理后保留安装结果。直接调用 Helm SDK 的应用没有主 Job，只展示安装结果。没有安装声明时读取 `status.install.phase`。

构建验证：`npm run build`。

### 安装表单与 Addon

表单调用 `/zpk/install` 保存安装声明后进入部署页，使用返回的 installationName 读取 Install 阶段，等待 AppGroup 创建；安装总状态使用 Addon 当前 generation 的结果，AppGroup 仅提供部署详情与 Job 引用。单例及市场安装使用 Install.status.appGroup.name 查询 AppGroup 并打开应用。授权失败、安装失败和安装记录被删除均显示提示；主安装 Job 和日志仍读取 AppGroup.status.install.job。

更新及强制重装前读取原 Install 代次和安装 ID，进度页在地址中保留这两个值。仅当安装声明的 `status.installId` 与 AppGroup 的 `status.install.id` 匹配时读取任务，过滤提交前记录的旧 Job。

OIDC 密钥管理页与微应用共用 `src/utils/wujie-system-props.js` 的内网 Issuer 和发现地址。SDK 配置使用 Issuer，制品库 `${system.oidc_endpoint}` 使用完整发现地址。

网关插件仅在 `addon.w7panel.com/plugin-support-rule` 为 `"true"` 时提供域名规则入口。切换全局状态只更新 `spec.defaultConfigDisable`。主面板和子面板升级时会自动迁移 `higress-system` 中的存量网关插件。

### 创建和修改应用、任务

应用和任务共用 `src/components/workload-form.vue`。入口通过 `api-group` 选择 `apps` 或 `batch`。应用可选无状态、有状态或守护进程，任务可选周期执行或单次执行。新建任务时可修改自动生成的标识。修改周期任务保留原标识，重新执行单次任务会创建新 Job 并保留旧记录。

调用 `app-form` 或 `cronjob-drawer` 时可分别传入 `common-global` 和 `common-container` 数组。数组中的配置始终可见，其余配置通过各自的“高级设置”展开。传空数组可默认全部收起。

- 全局设置支持 `volumes`、`resources`、`nodes` 和 `tolerations`。应用默认展示数据卷，任务还展示资源限制。
- 应用容器默认展示 `name`、`image`、`imagePullSecrets`、`imagePullPolicy` 和 `volumeMounts`，任务容器默认展示 `name`、`env` 和 `command`。其他可选项见 `app-form-container.vue` 的 `settingGroups`。

### 计划任务的分组配置

应用列表、网关插件和计划任务通过 `src/utils/appgroup.ts` 读取 `w7panel.com/core-app` 和 `w7panel.com/deny-delete` 标签。旧标签由升级脚本迁移。页面只读取面板标签，扩展数组不参与判断。任务来源读 `w7panel.com/job-source`，自定义脚本读 `addon.w7panel.com/custom-hook`。面板升级时迁移 AppGroup、MicroApp 和 WasmPlugin。系统应用标识与卸载保护独立判断。

面板原生计划任务从当前 AppGroup 的 `metadata.labels` 读取保护开关。`w7panel.com/deny-delete: "true"` 隐藏分组、任务和关联资源的删除操作，并在处理方法中拦截。`w7panel.com/core-app: "true"` 控制系统分组标识、分组配置和任务编辑、执行、启停。镜像管理创建或保存批处理构建组时设置这两个标签。构建列表在当前空间匹配 AppGroup 对象名并兼容旧 Job 的组内名称，仍可按 UID 删除单个构建 Job。

分组的配额勾选控制覆盖范围，未勾选时保留最新有效值。上行和下行可分别设置或共用上行配置。并发数按 Pod 正整数填写。分组复用节点标签表格的精确匹配模式，未匹配标签仍可取消。分组详情的“查看 YAML”只读。通过“编辑分组”修改调度设置时保留已有的自定义容忍项。新增任务和单次任务重新编辑时按每个 Pod 填写 Mbps，按勾选的方向校验带宽。组限制 CPU 或内存时，按最终提交的 Pod 模板逐项检查正数上限，优先读 Pod 级声明，未覆盖的维度逐个检查普通容器与初始化容器。空输入不会写成零值，也不会跳过带宽校验。只限制并发数时仍按名额调度。“修改周期任务”仅显示需补齐的受限带宽方向，已有合法注解保留原值和单位。关闭排队仍保留全部已勾选的配额，额度不足时拒绝需要申请额度的新任务。单次任务状态栏显示 `-`，编辑时提示会保留原记录并创建新 Job。

计划任务页面新增 Job、CronJob 时根据放置策略生成 Pod 模板。集中放置写入组标签和同节点亲和性，打散分布不添加条件。编辑和立即执行保留原模板的并行数、完成次数、服务账号、节点条件、挂载和资源配置。新 Job 清理旧控制器标识和暂停快照。没有配置上限时显示“未设置配额”。`image-build` 从镜像管理发起构建，分组页隐藏普通任务新增入口。

任务表单、CronJob 的任务模板、分组列表和镜像构建统一使用 `metadata.annotations["w7panel.com/group-name"]`。关联资源的 `getSchedulingGroup` 优先使用显式组名，Deployment、StatefulSet、DaemonSet 在未跳过调度时优先使用顶层分组标签，再按同空间 Helm 发布名匹配。业务任务仍按显式绑定或 Helm 发布归组。资源顶层未声明归属或跳过标记时，继续检查 Job 和 Pod 模板。标有 `w7panel.com/skip-appgroup-scheduling: "true"` 的安装任务跳过发布名匹配。应用列表新建在工作负载上写入完整组名标签。手动提交与当前相同的副本数时，自动归组的服务先核对分组，避免遗留排队目标。计划任务和镜像构建共享 `src/utils/appgroup.ts` 中的批处理组模板。构建任务按 Job 展示，按 UID 合并 `status.scheduling.items` 的准入状态，已结束任务优先显示 Kubernetes 的成功或失败条件。应用列表排除 batch 组，计划任务只展示 batch 组。通用资源查询和卸载依赖不按分类过滤。展示与读写已有分组时使用完整的 `metadata.name`，请求路径由 `getAppGroupApi(groupName)` 生成。镜像构建按空间定位 `image-build`，同名对象缺少 StrictFIFO 或 pods 配置时提示名称已占用。关闭前仅读取目标组并核对身份，带 UID 和版本提交删除，由后端实时检查关联资源并返回原因。运行 `LOCAL_MOCK=true node --test scripts/jobgroup-page.test.cjs` 检查任务归组、并发配置和删除行为。分组编辑保留历史配额的数值、单位和单向带宽选择。内存和系统盘默认 Gi，裸数字按字节回显，十进制 M 和二进制 Mi 分别保存。

分组表单在 `spec.scheduling` 中保存调度配置。编辑时沿用已有名称，包括 `nightly.v2` 这样的历史组名。只改配额时保留原容忍项顺序和 `tolerationSeconds`。勾选节点容忍选项时仅追加缺失的规则，取消勾选时保留其他自定义项。

### 应用归属

普通应用列表固定使用 `w7panel.com/namespace=default`，保留应用类型筛选。Seller 的应用入口只传完整的 AppGroup 对象名。跨空间列举 MicroApp 返回 403 时，先用账户空间查完整分组标签。顶部共享菜单只在 default 使用 `-root` 别名。菜单和反向依赖均要求 MicroApp 有明确的分组标签，不按应用同名查询。应用表单通过 `panel-service` 保存工作负载端口，删除子应用时由后端核对并清理附属服务。资源概览实时查询分组的 Service 和 MicroApp，打开 YAML 前核对 UID 和分组标签。集群级 AppGroup 的详情地址、列表选择器和批处理创建参数复用 `src/utils/appgroup.ts`。AppGroup 只在非默认空间添加前缀，例如 `team.mysql`。资源管理页按 `w7panel.com/namespace` 标签显示和筛选 AppGroup，详情使用完整对象名。工作负载读取使用 `status.runtime.items[].namespace`。

### 计划任务

新建周期任务固定写入 `spec.concurrencyPolicy: Forbid`，编辑表单保留原策略。“周期执行”列表在“状态”前提供策略下拉框。具备 `app/cronjob/edit` 权限的用户可对可编辑任务选择允许并发、禁止并发或替换执行。页面校验任务归属后，携带 UID 和资源版本定向 PATCH。旧任务缺省显示允许并发，单次执行不显示该列。

`/app/cronjob` 按空间和 `w7panel.com/resource-type=batch` 查询 AppGroup，空组直接显示，清理最后一个任务后组仍保留。存在任务组时，首页通过 `readTasks` 并行分页读取本空间的 Job、CronJob，每页 200 条，按 `taskGroupName` 计数。首页可见时每 15 秒刷新。旧入口 `/app/jobgroups` 只做重定向，原有分组操作权限沿用。通过 `?group=完整分组名` 打开详情时再次校验空间和类型。周期执行记录只归入原任务。首页只提供新增分组，保存后进入分组详情。自定义组详情的“关联任务”提供新增任务，表单直接使用当前组的 metadata.name 和放置策略，无需再选组。镜像构建组不提供此操作。迁移得到的默认任务组按普通自定义组管理，可以删除，页面不会自动创建或重建。运行 `LOCAL_MOCK=true node --test scripts/jobgroup-page.test.cjs` 回归。

### AppGroup 展示和编辑

应用概览中，未停用的 DaemonSet 同时带有顶层注解 `w7panel.com/daemon-admission` 和单个空的必需节点亲和性分支 `nodeSelectorTerms: [{}]` 时显示“等待准入”。用户单独设置空分支、主动停用或获批后均按实际运行状态显示。

从应用列表打开手动创建或安装的 AppGroup，默认进入“资源概览”。概览展示组信息、资源额度和独立的资源列表。手动组跳过 Helm 发布记录查询。

子应用详情的基本信息单列应用标识。全局设置和概览列表共用 Pod 资源限制弹窗，保存前重新读取工作负载并核对组配额。“安装配置”按当前工作负载匹配 Install 的 `spec.installOptions` 和制品库参数定义，域名与自动 SSL 同行展示，存储设备和资源参数分别合并展示，隐藏依赖安装标识，敏感值默认遮罩。可切换到“容器配置”。没有安装配置时直接显示数据卷和容器。任务组删除检查读取 `w7panel.com/uninstall-crds`。

节点驱逐通过 `GET /k8s-proxy/api/v1/pods` 按 `spec.nodeName` 查询目标节点。页面优先读 `app.w7panel.com/deny-delete`，缺失时回退到 `w7.cc/deny-delete`，跳过受保护的 Pod。用户确认后按 UID 和资源版本删除。

应用标题统一通过 `src/utils/appgroup.ts` 的 `getAppGroupTitle` 读取。列表改名只写 `/spec/info/title`，详情合并更新 `spec.info`。原始制品信息来自 `spec.addon`。Helm 详情显示 `status.install.version`，目标 `spec.install.version` 不同时单列。批处理配置使用 `spec.scheduling`，结果使用 `status.scheduling`。升级时应先完成配套服务端的 AppGroup 字段迁移。

应用详情手动调整副本数使用 `resolveManualReplicaPatch` 和 `manualReplicaPatch`。提交当前数量可取消等待中的扩容。仅按 Helm 发布名归组的旧服务在同值提交时定向查询实际 AppGroup 和归属空间，分组已删除时避免新增目标注解。分组详情显示 `OverQuota` 和 `InvalidResources`，删除确认说明显式绑定的清理范围、保留的 Helm 资源恢复排队目标和手动暂停保护。回归运行 `LOCAL_MOCK=true node --test scripts/appgroup-metadata.test.mjs scripts/jobgroup-page.test.cjs`。
