import { appGroupIdentity, getAppGroupApi } from '@/utils/appgroup';
// Manager availability is an independent management check, never a workload dependency.
export async function checkApplicationManager(client, manager) {
 try {
  const {data}=await client.get(getAppGroupApi(manager.appgroup),{noAlert:true})
  const {namespace}=appGroupIdentity(data,manager.appgroup)
  if(namespace!==(manager.namespace||'default'))return {state:'error',message:'配套管理应用的归属空间不匹配，请联系创始人检查配置。'}
  if(data.metadata?.deletionTimestamp)return {state:'deleting',message:'配套管理应用正在删除，请联系创始人处理。'}
  if(!data.status?.runtime?.ready||data.status?.install?.phase!=='deployed'||data.status?.runtime?.isZeroReplicas)return {state:'pending',message:'配套管理应用尚未就绪，请稍后重试或联系创始人。'}
  return {state:'ready',message:''}
 }catch(error){
  if(error?.response?.status===404)return {state:'missing',message:'请先由创始人安装配套管理应用，以使用业务管理界面。业务应用可独立运行。'}
  return {state:'error',message:'无法确认配套管理应用状态，请重试或联系创始人检查访问权限。'}
 }
}
