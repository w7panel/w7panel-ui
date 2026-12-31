const APP_GROUP_WORKLOAD_KINDS = ['deployment', 'statefulset', 'daemonset'];

export const PANEL_METADATA_PREFIX = 'w7panel.com/';
export const ADDON_METADATA_PREFIX = 'addon.w7panel.com/';
export const APP_GROUP_ADDON_TYPE_LABEL = 'w7panel.com/addon-type';
export const GATEWAY_PLUGIN_APPLICATION_TYPE = 'gateway-plugin';
export const METRICS_PLUGIN_APPLICATION_TYPE = 'metrics-plugin';
export const APP_PLUGIN_APPLICATION_TYPE = 'app-plugin';
export const TRADITION_APPLICATION_TYPE = 'tradition';
export const SYSTEM_IMAGE_APPLICATION_TYPE = 'system-image';
export const CLOUD_DESKTOP_APPLICATION_TYPE = 'cloud-desktop';
export const APPGROUP_DEPENDENCY_LABEL_PREFIX = 'w7panel.com/depends.appgroup.';

const DEFAULT_APP_GROUP_NAMESPACE = 'default';
const DEFAULT_UNINSTALL_POLL_INTERVAL = 1000;
const DEFAULT_UNINSTALL_TIMEOUT = 10 * 60 * 1000;

export interface AppGroupUninstallPlanItem {
    name: string;
    title: string;
    resource: any;
}

export interface AppGroupUninstallPlan {
    namespace: string;
    rootName: string;
    items: AppGroupUninstallPlanItem[];
    dependentItems: AppGroupUninstallPlanItem[];
}

export interface AppGroupUninstallOptions {
    signal?: AbortSignal;
    pollIntervalMs?: number;
    timeoutMs?: number;
    waitForDeletion?: boolean;
    confirm?: (plan: AppGroupUninstallPlan) => boolean | object | Promise<boolean | object>;
    deleteItem?: (item: AppGroupUninstallPlanItem, choice: any) => Promise<void>;
    onDeleting?: (item: AppGroupUninstallPlanItem, plan: AppGroupUninstallPlan) => void;
}

export interface AppGroupUninstallResult {
    cancelled: boolean;
    deletedNames: string[];
    plan: AppGroupUninstallPlan;
}

export function getAppGroupTitle(group: any) {
    return group?.spec?.info?.title || group?.spec?.info?.name || group?.metadata?.name || '';
}

export function getOverviewTitle(group: any) {
    const { info, addon } = group?.spec || {};
    return info?.title?.trim() || addon?.title?.trim() || info?.name?.trim() || group?.metadata?.name || '';
}

export function getAppGroupIdentifie(group: any) {
    return group?.spec?.identifie || group?.metadata?.labels?.['w7panel.com/identifie'] || '';
}

export function getAppGroupAnnotation(group: any, name: string) {
    const prefix = name === 'app-attribute' ? ADDON_METADATA_PREFIX : PANEL_METADATA_PREFIX;
    return group?.metadata?.annotations?.[prefix + name];
}

export function getAppGroupNetworkStatus(group: any) {
    const network = group?.status?.network;
    const isAddress = (value: unknown): value is string => typeof value === 'string' && /^https?:\/\/[^/\s]+/i.test(value);
    const domains: string[] = Array.isArray(network?.domains) ? network.domains.filter(isAddress) : [];
    const defaultDomain = isAddress(network?.defaultDomain) ? network.defaultDomain : '';
    return { domains, defaultDomain };
}

export function getSchedulingGroup(resource: any, namespace: string, kind = resource?.kind): string {
    const annotations = resource?.metadata?.annotations || {};
    const explicit = annotations['w7panel.com/group-name'];
    if (explicit) return explicit;
    if (!['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob', 'Pod'].includes(kind)) return '';
    const owner = annotations['meta.helm.sh/release-namespace'];
    if (annotations['w7panel.com/skip-appgroup-scheduling'] === 'true') return '';
    if (annotations['meta.helm.sh/release-name']) {
        if (owner && owner !== namespace) return '';
        return resource?.metadata?.labels?.['w7panel.com/group-name'] || clusterGroupName(namespace, annotations['meta.helm.sh/release-name']);
    }
    if (['Deployment', 'StatefulSet', 'DaemonSet'].includes(kind)) {
        const label = resource?.metadata?.labels?.['w7panel.com/group-name'];
        if (label) return label;
    }
    if (kind === 'CronJob') return getSchedulingGroup(resource?.spec?.jobTemplate, namespace, 'Job');
    if (kind === 'Pod') return '';
    return getSchedulingGroup(resource?.spec?.template, namespace, 'Pod');
}

// 排队期间 spec.replicas 只是当前值。手动提交相同数值也要覆盖原来的扩容目标。
export function manualReplicaPatch(resource: any, replicas: number) {
    const spec = { replicas };
    const annotations = resource?.metadata?.annotations;
    const binding = getSchedulingGroup(resource, resource?.metadata?.namespace || DEFAULT_APP_GROUP_NAMESPACE, resource?.kind || 'Deployment');
    if (!binding && annotations?.['w7panel.com/desired-replicas'] == null) return { spec };
    return {
        metadata: {
            uid: resource.metadata?.uid,
            annotations: { 'w7panel.com/desired-replicas': String(replicas) },
        },
        spec,
    };
}

// 标签或 Helm 自动关联的目标可能只保存在分组状态中。提交相同数量时核对实际归属，
// 避免在分组尚未创建或已经删除时写入调度目标。
export async function resolveManualReplicaPatch(client: any, resource: any, replicas: number) {
    const patch = manualReplicaPatch(resource, replicas);
    const annotations = resource?.metadata?.annotations;
    if (!patch.metadata || annotations?.['w7panel.com/group-name'] ||
        annotations?.['w7panel.com/desired-replicas'] != null) return patch;
    // 顶层发布身份优先。分组删除后，模板可能仍有 Webhook 注入的旧组名。
    if (!annotations?.['meta.helm.sh/release-name'] && !resource?.metadata?.labels?.['w7panel.com/group-name'] &&
        resource?.spec?.template?.metadata?.annotations?.['w7panel.com/group-name']) return patch;
    const specOnly = { spec: patch.spec };
    if (replicas !== resource.spec?.replicas) return specOnly;
    const namespace = resource.metadata.namespace || DEFAULT_APP_GROUP_NAMESPACE;
    const name = getSchedulingGroup(resource, namespace, resource.kind || 'Deployment');
    const group = await loadAppGroup(client, namespace, name);
    if (!group || group.metadata.deletionTimestamp) return specOnly;
    return patch;
}

export function hasAppGroupAttribute(group: any, name: 'core-app' | 'deny-delete') {
    return group?.metadata?.labels?.[PANEL_METADATA_PREFIX + name] === 'true';
}

export function getAppGroupApplicationType(appGroup: any) {
    return appGroup?.metadata?.labels?.[APP_GROUP_ADDON_TYPE_LABEL] || '';
}

export async function listAppGroupsByType(client: any, type: string) {
    const key = APP_GROUP_ADDON_TYPE_LABEL;
    const dedicated = [TRADITION_APPLICATION_TYPE, SYSTEM_IMAGE_APPLICATION_TYPE, CLOUD_DESKTOP_APPLICATION_TYPE];
    const labelSelector = type ? `${key}=${type}` : `${key} notin (${dedicated.join(',')})`;
    const page = await client.get(getAppGroupApi(), { params: { labelSelector: GROUP_NAMESPACE_LABEL + '=default,' + labelSelector } });
    return (page?.data?.items || []).filter((group: any) => !isBatchGroup(group) && !isPluginAppGroup(group));
}

export function getAppGroupListRouteName(appGroupOrApplicationType: any) {
    const applicationType = typeof appGroupOrApplicationType === 'string'
        ? appGroupOrApplicationType
        : getAppGroupApplicationType(appGroupOrApplicationType);
    if(applicationType === TRADITION_APPLICATION_TYPE){
        return 'app-traditional-apps';
    }
    if(applicationType === SYSTEM_IMAGE_APPLICATION_TYPE){
        return 'app-lightweight-vms';
    }
    if(applicationType === CLOUD_DESKTOP_APPLICATION_TYPE){
        return 'app-cloud-desktops';
    }
    return 'app-apps';
}

export function isGatewayPluginAppGroup(appGroup: any) {
    return getAppGroupApplicationType(appGroup) === GATEWAY_PLUGIN_APPLICATION_TYPE;
}

export function isAppPluginAppGroup(appGroup: any) {
    return getAppGroupApplicationType(appGroup) === APP_PLUGIN_APPLICATION_TYPE;
}

export function isPluginAppGroup(appGroup: any) {
    return isGatewayPluginAppGroup(appGroup)
        || isAppPluginAppGroup(appGroup)
        || getAppGroupApplicationType(appGroup) === METRICS_PLUGIN_APPLICATION_TYPE;
}

export function appGroupDependsOn(appGroup: any, target: any) {
    const targetNamespace = target?.metadata?.labels?.[GROUP_NAMESPACE_LABEL] || target?.metadata?.namespace || DEFAULT_APP_GROUP_NAMESPACE;
    const targetName = target?.metadata?.name;
    return (appGroup?.spec?.dependencies || []).some((dependency: any) => {
        const dependencyNamespace = dependency?.namespace
            || appGroup?.metadata?.labels?.[GROUP_NAMESPACE_LABEL]
            || appGroup?.metadata?.namespace
            || DEFAULT_APP_GROUP_NAMESPACE;
        return dependencyNamespace === targetNamespace
            && dependency?.name === targetName;
    });
}

export function isAppGroupWorkloadItem(item: any) {
    return APP_GROUP_WORKLOAD_KINDS.includes(String(item?.kind || '').toLowerCase());
}

export function filterAppGroupWorkloadItems(items: any[] = []) {
    return items.filter(isAppGroupWorkloadItem);
}

export function appGroupRuntimeStatus(runtime: { isZeroReplicas?: boolean; ready?: boolean }) {
    return runtime.isZeroReplicas ? 0 : runtime.ready ? 1 : 2;
}

export const GROUP_NAMESPACE_LABEL = 'w7panel.com/namespace';

export function getAppGroupApi(groupName?: string) {
    const api = '/apis/w7panel.com/v1alpha1/appgroups';
    return groupName === undefined ? api : api + '/' + encodeURIComponent(groupName);
}

export function isBatchGroup(group: any) {
    return group?.metadata?.labels?.['w7panel.com/resource-type'] === 'batch';
}

export function isSystemBatchGroup(group: any) {
    return isBatchGroup(group) && hasAppGroupAttribute(group, 'core-app');
}

export function clusterGroupName(namespace: string, releaseName: string) {
    return !releaseName || !namespace || namespace === DEFAULT_APP_GROUP_NAMESPACE ? releaseName : namespace + '.' + releaseName;
}

// 旧详情链接可能带 w7ns 前缀。普通的 namespace. 也可能是发布名本身的一部分。
export function groupReleaseName(namespace: string, name: string) {
    const prefix = 'w7ns.' + namespace + '.';
    return namespace && namespace !== DEFAULT_APP_GROUP_NAMESPACE && name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

export function logicalGroupName(group: any) {
    const name = group?.metadata?.name || '';
    const namespace = group?.metadata?.labels?.[GROUP_NAMESPACE_LABEL];
    const annotations = group?.metadata?.annotations;
    if (namespace && annotations?.['meta.helm.sh/release-namespace'] === namespace && annotations['meta.helm.sh/release-name']) {
        return annotations['meta.helm.sh/release-name'];
    }
    return helmReleaseName(namespace, name);
}

export function helmReleaseName(namespace: string, name: string) {
    const prefix = namespace + '.';
    return namespace && namespace !== DEFAULT_APP_GROUP_NAMESPACE && name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

export function groupPath(namespace: string, releaseName: string) {
    return getAppGroupApi(clusterGroupName(namespace, releaseName));
}

export function appGroupIdentity(group: any, groupName: string) {
    const namespace = group?.metadata?.labels?.[GROUP_NAMESPACE_LABEL];
    if (!namespace || !groupName || group.metadata.name !== groupName) {
        throw new Error('应用分组名称或归属空间不匹配');
    }
    return { groupName, namespace };
}

// 仅旧详情地址同时传递逻辑名和空间。保留文件路径、菜单参数及跨空间工作负载。
export function legacyAppGroupRedirect(to: any, namespace: string) {
    if (!namespace || to.query.namespace === undefined || !to.path.startsWith('/app/appgroup/')) return;
    const group = clusterGroupName(namespace, groupReleaseName(namespace, to.params.group));
    const query = { ...to.query };
    delete query.namespace;
    return { name: to.name, params: { ...to.params, group }, query, hash: to.hash, replace: true };
}

export function groupListPath(namespace: string) {
    return getAppGroupApi() + '?labelSelector=' + encodeURIComponent(GROUP_NAMESPACE_LABEL + '=' + (namespace || 'default'));
}

// The namespace scopes the AppGroup lookup. Its Services may live in other namespaces.
export async function listIngressServices(panel: any, namespace: string, groupName: string) {
    const { data } = await panel.get(`/namespaces/${encodeURIComponent(namespace)}/appgroups/${encodeURIComponent(groupName)}/services`);
    return data?.data || data || [];
}

export async function listGroupIngresses(client: any, namespace: string, groupName: string, items: any[] = []) {
    const base = '/apis/networking.k8s.io/v1/namespaces/' + encodeURIComponent(namespace) + '/ingresses';
    const key = 'w7panel.com/group-name';
    const selectors = [key + '=' + groupName, 'group=' + groupName + ',!' + key];
    const responses = await Promise.all(selectors.map(selector =>
        client.get(base + '?labelSelector=' + encodeURIComponent(selector), { loading: true })));
    const found = new Map<string, any>();
    const add = (ingress: any, tracked?: any) => {
        const meta = ingress?.metadata;
        if (!meta?.name || meta.namespace !== namespace || meta.deletionTimestamp) return;
        const owner = meta.annotations?.['meta.helm.sh/release-namespace'];
        if (owner && owner !== namespace && meta.annotations['meta.helm.sh/release-name']) return;
        const group = meta.labels?.[key] ?? meta.labels?.group ?? meta.annotations?.[key];
        if (group && group !== groupName) return;
        if (!group && (!tracked?.creationTimestamp || tracked.creationTimestamp !== meta.creationTimestamp)) return;
        found.set(meta.name, ingress);
    };
    for (const res of responses) {
        for (const item of res.data?.items || []) add(item);
    }
    // Helm Ingresses without a group label may also be tracked in runtime status.
    await Promise.all((items || []).filter(i => i.kind === 'Ingress' && i.name && (!i.namespace || i.namespace === namespace) && !found.has(i.name))
        .map(async item => {
            const res = await client.get(base + '/' + encodeURIComponent(item.name), { noAlert: true }).catch(() => null);
            add(res?.data, item);
        }));
    return [...found.values()];
}

function getErrorStatus(error: any) {
    return error?.response?.status || error?.status;
}

function throwIfAborted(signal?: AbortSignal) {
    if(!signal?.aborted){return}
    const error = new Error('应用卸载已取消');
    error.name = 'AbortError';
    throw error;
}

function wait(interval: number, signal?: AbortSignal) {
    throwIfAborted(signal);
    return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', abort);
            resolve();
        }, interval);
        const abort = () => {
            clearTimeout(timer);
            const error = new Error('应用卸载已取消');
            error.name = 'AbortError';
            reject(error);
        };
        signal?.addEventListener('abort', abort, { once: true });
    });
}

export async function loadAppGroup(k8sClient: any, namespace: string, name: string, signal?: AbortSignal) {
    throwIfAborted(signal);
    try {
        const response = await k8sClient.get(
            getAppGroupApi(name),
            { noAlert: true, signal },
        );
        const group = response?.data;
        const owner = group?.metadata?.labels?.[GROUP_NAMESPACE_LABEL] || group?.metadata?.namespace;
        if (group && owner !== namespace) throw new Error('应用分组归属空间不匹配');
        if (group && group.metadata?.name !== name) throw new Error('应用分组名称不匹配');
        return group || null;
    } catch(error) {
        if(getErrorStatus(error) === 404){return null}
        throw error;
    }
}

async function loadReverseDependentAppGroups(
    k8sClient: any,
    namespace: string,
    target: any,
    signal?: AbortSignal,
) {
    throwIfAborted(signal);
    const targetName = target?.metadata?.name;
    if(!targetName){return []}
    const response = await k8sClient.get(
        getAppGroupApi(),
        { noAlert: true, signal, params: { labelSelector: GROUP_NAMESPACE_LABEL + '=' + namespace } },
    );
    return (response?.data?.items || []).filter((candidate: any) => (
        candidate.metadata.name !== targetName
        && appGroupDependsOn(candidate, target)
    ));
}

function toUninstallPlanItem(resource: any): AppGroupUninstallPlanItem {
    const name = resource.metadata.name;
    return {
        name,
        title: getAppGroupTitle(resource),
        resource,
    };
}

async function createAppGroupUninstallPlan(
    k8sClient: any,
    namespace: string,
    rootName: string,
    signal?: AbortSignal,
): Promise<AppGroupUninstallPlan> {
    const items: AppGroupUninstallPlanItem[] = [];
    const visited = new Set<string>();
    const visiting = new Set<string>();

    const visit = async (name: string) => {
        if(visited.has(name)){return}
        if(visiting.has(name)){
            throw new Error(`应用依赖存在循环，无法安全卸载：${name}`);
        }
        visiting.add(name);
        const resource = await loadAppGroup(k8sClient, namespace, name, signal);
        if(resource){
            const dependentAppGroups = await loadReverseDependentAppGroups(
                k8sClient,
                namespace,
                resource,
                signal,
            );
            dependentAppGroups.sort((a: any, b: any) => String(a?.metadata?.name || '')
                .localeCompare(String(b?.metadata?.name || '')));
            for(const dependent of dependentAppGroups){
                const dependentName = dependent.metadata.name;
                if(dependentName){await visit(dependentName)}
            }
            items.push(toUninstallPlanItem(resource));
        }
        visiting.delete(name);
        visited.add(name);
    };

    await visit(rootName);
    return {
        namespace,
        rootName,
        items,
        dependentItems: items.filter(item => item.name !== rootName),
    };
}

async function waitForAppGroupDeletion(
    k8sClient: any,
    namespace: string,
    name: string,
    deadline: number,
    pollInterval: number,
    signal?: AbortSignal,
) {
    while(Date.now() < deadline){
        const resource = await loadAppGroup(k8sClient, namespace, name, signal);
        if(!resource){return}
        await wait(pollInterval, signal);
    }
    throw new Error(`等待应用“${name}”卸载完成超时`);
}

export async function uninstallAppGroup(
    k8sClient: any,
    namespace: string,
    appGroupName: string,
    options: AppGroupUninstallOptions = {},
): Promise<AppGroupUninstallResult> {
    const resolvedNamespace = namespace || DEFAULT_APP_GROUP_NAMESPACE;
    const rootName = String(appGroupName || '').trim();
    if(!rootName){throw new Error('缺少应用标识')}

    const plan = await createAppGroupUninstallPlan(
        k8sClient,
        resolvedNamespace,
        rootName,
        options.signal,
    );
    const choice = options.confirm ? await options.confirm(plan) : true;
    if(!choice){
        return { cancelled: true, deletedNames: [], plan };
    }

    const timeoutMs = Math.max(1, options.timeoutMs || DEFAULT_UNINSTALL_TIMEOUT);
    const pollInterval = Math.max(100, options.pollIntervalMs || DEFAULT_UNINSTALL_POLL_INTERVAL);
    const deadline = Date.now() + timeoutMs;
    const deletedNames: string[] = [];
    for(const item of plan.items){
        throwIfAborted(options.signal);
        options.onDeleting?.(item, plan);
        if(options.deleteItem || !item.resource?.metadata?.deletionTimestamp){
            try {
                if(options.deleteItem){
                    await options.deleteItem(item, choice);
                }else{
                    await k8sClient.delete(
                        getAppGroupApi(item.name),
                        { noAlert: true, signal: options.signal, data: {
                            apiVersion: 'v1', kind: 'DeleteOptions', preconditions: { uid: item.resource.metadata.uid },
                        } },
                    );
                }
            } catch(error) {
                if(getErrorStatus(error) !== 404){throw error}
            }
        }
        deletedNames.push(item.name);
        if(options.waitForDeletion !== false){
            await waitForAppGroupDeletion(k8sClient, resolvedNamespace, item.name, deadline, pollInterval, options.signal);
        }
    }
    return { cancelled: false, deletedNames, plan };
}

export const IMAGE_BUILD_GROUP = {
    name: 'image-build',
    title: '镜像构建',
    labels: { 'w7panel.com/core-app': 'true', 'w7panel.com/deny-delete': 'true' },
};

// 只有新建时使用内置模板。已存在的分组以 API 返回的标签为准。
const batchTemplates = new Map([[IMAGE_BUILD_GROUP.name, IMAGE_BUILD_GROUP]]);

export function newBatchGroup(namespace: string, name: string, title = batchTemplates.get(name)?.title || name) {
    return {
        apiVersion: 'w7panel.com/v1alpha1',
        kind: 'AppGroup',
        metadata: {
            name: clusterGroupName(namespace, name),
            labels: { [GROUP_NAMESPACE_LABEL]: namespace, 'w7panel.com/resource-type': 'batch', ...batchTemplates.get(name)?.labels },
        },
        spec: {
            source: 'local', identifie: name, info: { name, title },
        },
    };
}

function taskAnnotations(task: any, kind: string) {
    const job = kind === 'CronJob' ? task.spec?.jobTemplate : task;
    for (const metadata of [task.metadata, job?.metadata, job?.spec?.template?.metadata]) {
        const a = metadata?.annotations || {};
        if (a['w7panel.com/group-name'] || a['meta.helm.sh/release-name'] || a['w7panel.com/skip-appgroup-scheduling'] === 'true') return a;
    }
    return {};
}

export function jobSourceField(metadata: any, name = 'job-source') {
    const key = PANEL_METADATA_PREFIX + name;
    return metadata?.annotations?.[key] ?? metadata?.labels?.[key];
}

// 首页统计与详情共用展示归属。展示标签不参与调度，也不能在编辑时写成调度注解。
export function taskGroupName(task: any, namespace: string, kind: string) {
    const meta = task?.metadata;
    if (!meta?.name || meta.deletionTimestamp) return '';
    const l = meta.labels || {};
    let ns = meta.namespace || namespace;
    if (kind === 'Job') {
        if (jobSourceField(meta) === 'cronjob' || l['w7panel.com/cronjob-uid'] || meta.ownerReferences?.some((ref: any) => ref.kind === 'CronJob')) return '';
        if (ns === 'default' && l['w7panel.com/helm-install'] === 'true') ns = l['w7panel.com/appgroup-namespace'] || ns;
    }
    if (ns !== namespace) return '';
    const binding = taskAnnotations(task, kind);
    if (binding['w7panel.com/group-name']) return binding['w7panel.com/group-name'];
    if (binding['meta.helm.sh/release-namespace'] && binding['meta.helm.sh/release-namespace'] !== ns) return '';
    const release = binding['meta.helm.sh/release-name'];
    return l['w7panel.com/group-name'] || (release ? clusterGroupName(ns, release) : '') || l.group || '';
}

export function isInstallationJob(task: any) {
    if (!task) return false;
    const a = task?.metadata?.annotations || {};
    const l = task?.metadata?.labels || {};
    return a['w7panel.com/helm-install'] === 'true' || l['w7panel.com/helm-install'] === 'true' ||
        !!a['helm.sh/hook'] ||
        ['install', 'upgrade', 'uninstall', 'requireinstall', 'helm'].includes(l['w7panel.com/shell-type']) ||
        a['w7panel.com/skip-appgroup-scheduling'] === 'true' ||
        task.spec?.template?.metadata?.annotations?.['w7panel.com/skip-appgroup-scheduling'] === 'true';
}

export function taskSource(task: any, kind: string, group?: any) {
    const a = task.metadata.annotations || {};
    const l = task.metadata.labels || {};
    if (kind === 'Job' && isInstallationJob(task)) {
        if (a['helm.sh/hook']) return '应用生命周期脚本';
        const shellType = l['w7panel.com/shell-type'];
        if (shellType === 'upgrade') return '应用升级';
        if (shellType === 'uninstall') return '应用卸载';
        return '应用安装';
    }
    if (a['addon.w7panel.com/custom-hook'] === 'true') return '应用脚本';
    if (isSystemBatchGroup(group)) return getAppGroupTitle(group);
    if (['appgroup', 'deployment'].includes(jobSourceField(task.metadata)) ||
        a['meta.helm.sh/release-name'] || l['w7panel.com/group-name']) return '应用任务';
    return '计划任务';
}

export async function getImageBuildGroup(client: any, namespace: string) {
    const { name } = IMAGE_BUILD_GROUP;
    try {
        const { data } = await client.get(groupPath(namespace, name), { noAlert: true });
        const meta = data?.metadata;
        if (meta?.name !== clusterGroupName(namespace, name) || meta.labels?.[GROUP_NAMESPACE_LABEL] !== namespace) {
            throw new Error('镜像构建分组名称或归属空间不匹配');
        }
        if (meta.deletionTimestamp) throw new Error('镜像构建分组正在删除，请稍后再试');
        if (data.spec?.scheduling?.queueingStrategy !== 'StrictFIFO' || !data.spec.scheduling.resourceLimits?.resources?.pods) {
            throw new Error('镜像构建分组名称已被占用');
        }
        return data;
    } catch (error) {
        if (getErrorStatus(error) === 404) return null;
        throw error;
    }
}

// 新建 Job 时保留应用归属和资源声明，由 Kubernetes 生成新任务的标识。
export function jobMetadataForCreate(metadata: any = {}) {
    const labels = { ...metadata.labels };
    const annotations = { ...metadata.annotations };
    for (const key of ['controller-uid', 'batch.kubernetes.io/controller-uid', 'job-name', 'batch.kubernetes.io/job-name']) {
        delete labels[key];
    }
    delete annotations['w7panel.com/desired-suspend'];
    delete annotations['addon.w7panel.com/resume'];
    return { labels, annotations };
}

export function jobResult(job: any) {
    const terminal = job.status?.conditions?.find((condition: any) =>
        condition.status === 'True' && ['Complete', 'Failed'].includes(condition.type));
    const suspend = !terminal && !!job.spec?.suspend;
    const status_success = terminal ? terminal.type === 'Complete' :
        !suspend && !job.status?.active && job.status?.succeeded >= (job.spec?.completions ?? 1);
    if (status_success) return { suspend, status_success, status_class: 'c-green', status_text: '成功' };
    if (terminal) return { suspend, status_success, status_class: 'c-red', status_text: '失败' };
    const status_text = suspend ? '挂起' : (job.status?.active ? '运行中' : '待调度');
    return { suspend, status_success, status_class: 'c-99', status_text };
}
