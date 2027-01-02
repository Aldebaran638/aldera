import {aiUsageSchema,ideaFileSchema,networkSchema,promptCatalogSchema,qwenUsageSchema,skillCatalogSchema,skillBodySchema,toolFeedbackSchema,labBatchesSchema,labBatchActionSchema,labPreviewTicketSchema,appsSchema,sessionToolsSchema,sessionRequestsSchema,sessionTraceSchema} from "../domain/apps";
import {labReviewSchema,labReviewPreviewSchema} from "../domain/labReview";
import {labReportSchema} from "../domain/labReport";
import {releaseReviewSchema,pluginActionResultSchema,pluginCatalogSchema,localPluginCatalogSchema,pluginListSchema,type PluginActionPayload} from "../domain/plugins";
import {labTrialSchema,labTrialStartSchema} from "../domain/labTrial";
export type SkillWritePayload={action:"read"|"edit"|"import"|"copy"|"move"|"enable"|"trash"|"restore"|"drop";scope?:"user"|"project";name?:string;fromScope?:"user"|"project";fromName?:string;toScope?:"user"|"project";toName?:string;description?:string;body?:string;hidden?:boolean;sourceDir?:string;enabled?:boolean;key?:string};
import {labConfig,type LabConfig} from "../domain/labSamples";
import { z } from "zod";
import {providerList,authFlow,type AuthAction} from '../domain/providerAuth';
import { opencodeGoSchema } from "../domain/opencodeGo";
import { quotaRefreshResponseSchema, quotaSchema } from "../domain/quota";
import { browseSchema, historyItemSchema, historyPageSchema, modelSchema, packSchema, portsSchema, sessionsSchema, stateSchema } from "../domain/protocol";

const readingSchema=z.object({enabled:z.boolean(),model:z.string(),auto:z.boolean(),threshold:z.number()});
export type ReadingSettings=z.infer<typeof readingSchema>;

const inputHistorySchema=z.object({entries:z.array(z.object({text:z.string(),bang:z.union([z.literal(0),z.literal(1),z.literal(2)])}))});

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function createApi(getToken: () => string, request: typeof fetch = (...args) => fetch(...args)) {
  const query = (path: string, values: Record<string,string> = {}) => `${path}?${new URLSearchParams(values)}`;
  async function json<S extends z.ZodType>(url: string, schema: S, options: {body?:unknown; signal?:AbortSignal; timeout?:number} = {}): Promise<z.infer<S>> {
    const headers = new Headers();
    const token = getToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const post = options.body !== undefined;
    if (post) headers.set("Content-Type", "application/json");
    const response = await request(url, {method:post ? "POST" : "GET",headers,
      ...(post ? {body:JSON.stringify(options.body)} : {}), signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(options.timeout??20000)]) : AbortSignal.timeout(options.timeout??20000)});
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null);
      const parsed = z.object({error:z.string()}).safeParse(body);
      throw new ApiError(response.status, parsed.success ? parsed.data.error : `HTTP ${response.status}`);
    }
    const data: unknown = await response.json();
    const result = schema.safeParse(data);
    if (!result.success) throw new Error(`服务器响应格式不匹配：${url.split("?")[0]}`);
    return result.data;
  }
  return {
    labRead:(signal:AbortSignal)=>json("/api/apps/lab",labConfig,{signal}),
    labWrite:(action:"save"|"check",body:LabConfig)=>json(action==="save"?"/api/apps/lab":"/api/apps/lab/check",labConfig,{body}),
    plugins:(signal?:AbortSignal)=>json("/api/apps/plugins",pluginListSchema,{signal}),
    pluginCatalog:(signal?:AbortSignal)=>json("/api/apps/plugins/catalog",pluginCatalogSchema,{signal}),
    localPluginCatalog:(signal?:AbortSignal)=>json("/api/apps/plugins/local-catalog",localPluginCatalogSchema,{signal}),
    reviewRelease:(id:string,rollback:boolean,digest?:string)=>json("/api/apps/plugins/action",releaseReviewSchema,{body:{action:"review-release",id,rollback,digest}}),
    pluginAction:(payload:PluginActionPayload)=>json("/api/apps/plugins/action",pluginActionResultSchema,{body:payload}),
    apps: (signal?:AbortSignal)=>json("/api/apps",appsSchema.extend({pages:z.array(z.object({plugin:z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),entry:z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),title:z.string().max(80)})).optional()}),{signal}),
    pluginPage:(plugin:string,entry:string,signal:AbortSignal)=>json(`/api/apps/plugins/${encodeURIComponent(plugin)}/pages/${encodeURIComponent(entry)}`,z.object({title:z.string().max(80),html:z.string().max(4194304),management:z.string().uuid().optional()}),{signal}),
    containerManagement:(lease:string,action:Record<string,unknown>)=>json('/api/apps/plugins/containers/manage',z.object({items:z.array(z.object({id:z.string().regex(/^[a-f0-9]{64}$/),name:z.string().regex(/^[a-z][a-z0-9-]{2,40}$/),state:z.string().max(32)}))}),{body:{...action,lease}}),
    openConsole:(signal:AbortSignal)=>json('/api/apps/cockpit/console',z.object({lease:z.string(),script:z.string().base64(),style:z.string().base64()}),{body:{kind:'open'},signal}),
    consoleRequest:(lease:string,body:{path:string;method:string;payload?:string},signal:AbortSignal)=>json('/api/apps/cockpit/console',z.object({status:z.number(),body:z.unknown()}),{body:{...body,kind:'api',lease},signal,timeout:60000}),
    qwenUsage:(signal?:AbortSignal)=>json("/api/apps/qwen",qwenUsageSchema,{signal}),
    opencodeGo:(signal?:AbortSignal)=>json("/api/apps/opencode-go",opencodeGoSchema,{signal}),
    quota:(signal?:AbortSignal)=>json("/api/apps/quota",quotaSchema,{signal}),
    quotaRefresh:(channel:"opencode-go"|"openai-codex")=>json("/api/apps/quota/refresh",quotaRefreshResponseSchema,{body:{channel}}),
    aiUsage:(params:Record<string,string>={},signal?:AbortSignal)=>json(query("/api/apps/aiusage",params),aiUsageSchema,{signal}),
    aiUsageBackfill:()=>json("/api/apps/aiusage/backfill",z.object({started:z.boolean()}),{body:{}}),
    network: (signal?:AbortSignal)=>json("/api/apps/network",networkSchema,{signal}),
    networkChange: (action:"allow"|"revoke",container:string,target:string)=>json(query("/api/apps/network",{action,container,target}),networkSchema,{body:{}}),
    promptSources: (cwd:string|undefined,signal?:AbortSignal)=>json(cwd?query("/api/apps/prompts",{cwd}):"/api/apps/prompts",promptCatalogSchema,{signal}),
    sessionTools: (sessionFile:string|undefined,signal?:AbortSignal)=>json(sessionFile?query("/api/apps/tools",{sessionFile}):"/api/apps/tools",sessionToolsSchema,{signal}),
    toolSelection: (payload:{sessionFile:string;enable?:string[];disable?:string[]})=>json(query("/api/apps/tools",{sessionFile:payload.sessionFile}),sessionToolsSchema,{body:{enable:payload.enable??[],disable:payload.disable??[]}}),
    // Session-level Skill state: the disabled list lives in the session record; the body write reaches the shared file.
    sessionSkillDisabled: (payload:{sessionFile:string;disabled:string[]})=>json(query("/api/apps/tools",{sessionFile:payload.sessionFile}),sessionToolsSchema,{body:{skillDisabled:payload.disabled}}),
    sessionSkillBody: (payload:{sessionFile:string;name:string;body:string;file?:string})=>json(query("/api/apps/tools",{sessionFile:payload.sessionFile}),sessionToolsSchema,{body:{skillName:payload.name,skillBody:payload.body,...(payload.file?{skillFile:payload.file}:{})}}),
    sessionSkillRead: (payload:{sessionFile:string;name:string;file?:string})=>json(query("/api/apps/tools",{sessionFile:payload.sessionFile,view:"skill",name:payload.name,...(payload.file?{file:payload.file}:{})}),skillBodySchema),
    // An idea attachment lands in the directory's own ideas folder; same token as every other call.
    uploadIdeaFile: (payload:{sessionFile:string;cwd:string;name:string;mime:string;data:string})=>json("/api/apps/ideas/file",ideaFileSchema,{body:payload}),
    // 任务应用的 iframe 不能带 token，先换一次性票；票只能开一次。
    taskAppVersions: (sessionFile:string,taskId:string)=>json(query("/api/apps/task-app/versions",{sessionFile,taskId}),
      z.object({current:z.object({hash:z.string(),at:z.string(),size:z.number()}).optional(),
        versions:z.array(z.object({hash:z.string(),at:z.string(),size:z.number()}))})),
    revertTaskApp: (sessionFile:string,taskId:string,hash:string)=>json("/api/apps/task-app/revert",
      z.object({current:z.object({hash:z.string(),at:z.string(),size:z.number()}),versions:z.array(z.object({hash:z.string(),at:z.string(),size:z.number()}))}),
      {body:{sessionFile,taskId,hash}}),
    openChatApp: (sessionFile:string,appId:string)=>json("/api/apps/chat-app/ticket",z.object({ticket:z.string()}),{body:{sessionFile,appId}}),
    openTaskApp: (sessionFile:string,taskId:string)=>json("/api/apps/task-app/ticket",z.object({ticket:z.string(),url:z.string()}),{body:{sessionFile,taskId}}),
    sessionSkillTrash: (payload:{sessionFile:string;name:string;file?:string})=>json(query("/api/apps/tools",{sessionFile:payload.sessionFile}),sessionToolsSchema,{body:{skillName:payload.name,skillTrash:true,...(payload.file?{skillFile:payload.file}:{})}}),
    sessionRequests: (sessionFile:string|undefined,signal?:AbortSignal)=>json(sessionFile?query("/api/apps/tools",{sessionFile,view:"requests",environment:"host"}):query("/api/apps/tools",{view:"requests",environment:"host"}),sessionRequestsSchema,{signal}),
    sessionTrace: (sessionFile:string|undefined,signal?:AbortSignal)=>json(sessionFile?query("/api/apps/tools",{sessionFile,view:"trace",environment:"host"}):query("/api/apps/tools",{view:"trace",environment:"host"}),sessionTraceSchema,{signal}),
    promptWrite: (payload:{layer:"global"|"project";id:string;mode?:"replace"|"append"|"disable"|"revoke";text?:string;action?:"restore"|"edit-source"|"restore-source";at?:string;expect?:string},cwd:string|undefined)=>json(cwd?query("/api/apps/prompts",{cwd}):"/api/apps/prompts",promptCatalogSchema,{body:payload}),
    // 工具反馈：读列表、换开关、处理单条（采纳/忽略/重开/删除）。
    toolFeedback: (signal?:AbortSignal)=>json("/api/apps/feedback",toolFeedbackSchema,{signal}),
    toolFeedbackSet: (payload:{enabled?:boolean;action?:"accept"|"ignore"|"reopen"|"delete";id?:string;revision?:string})=>json("/api/apps/feedback",toolFeedbackSchema,{body:payload}),
    labBatches: (signal?:AbortSignal)=>json("/api/apps/lab/batches",labBatchesSchema,{signal}),
    labBatchAction: (payload:{action:"rate";batchId:string;attemptId:string;state:"rated"|"unrated";note?:string}|{action:"copy";batchId:string;newBatchId?:string}|{action:"cleanup";batchId:string;confirm:true}|{action:"stop";batchId:string;confirm:true})=>json("/api/apps/lab/batches",labBatchActionSchema,{body:payload}),
    labTrial: (signal?:AbortSignal)=>json("/api/apps/lab/trial",labTrialSchema,{signal}),
    labTrialStart: ()=>json("/api/apps/lab/trial",labTrialStartSchema,{body:{confirm:true}}),
    labPreviewTicket: (trialId:string)=>json("/api/apps/lab/preview-ticket",labPreviewTicketSchema,{body:{trialId}}),
    labReview: (batchId:string,signal?:AbortSignal)=>json(query("/api/apps/lab/review",{batchId}),labReviewSchema,{signal}),
    labReviewSeal: (batchId:string)=>json("/api/apps/lab/review",labReviewSchema,{body:{batchId}}),
    labReviewPreviewTicket: (batchId:string,ticket:string)=>json("/api/apps/lab/review/preview-ticket",labReviewPreviewSchema,{body:{batchId,ticket}}),
    labReviewEvaluate: (payload:{batchId:string;ticket:string;choice:"usable"|"needs-work"|"later";note?:string;selfMarked?:boolean;revision:string})=>json("/api/apps/lab/review/evaluate",labReviewSchema,{body:payload}),
    labReviewReveal: (payload:{batchId:string;confirm:true;revision:string})=>json("/api/apps/lab/review/reveal",labReviewSchema,{body:payload}),
    labReport: (batchId:string,signal?:AbortSignal)=>json(query("/api/apps/lab/report",{batchId}),labReportSchema,{signal}),
    skillCatalog: (cwd:string|undefined,signal?:AbortSignal)=>json(cwd?query("/api/apps/skills",{cwd}):"/api/apps/skills",skillCatalogSchema,{signal}),
    skillWrite: (payload:SkillWritePayload,cwd:string|undefined)=>json(cwd?query("/api/apps/skills",{cwd}):"/api/apps/skills",skillCatalogSchema,{body:payload}),
    skillBody: (scope:"user"|"project",name:string,cwd:string|undefined)=>json(cwd?query("/api/apps/skills",{cwd}):"/api/apps/skills",skillBodySchema,{body:{action:"read",scope,name}}),
    browse: (path: string, signal?:AbortSignal) => json(query("/api/browse", {path}),browseSchema,{signal}),
    // limit 只有跨目录查询用得上：侧栏「最近会话」只要最近几条，老服务端会忽略它
    sessions: (cwd?:string, signal?:AbortSignal, limit?:number) => json(cwd ? query("/api/sessions",{cwd}) : query("/api/sessions-all",limit?{limit:String(limit)}:undefined),sessionsSchema,{signal}),
    state: (sessionFile?:string,signal?:AbortSignal) => json(sessionFile?query("/api/state",{sessionFile}):"/api/state",stateSchema,{signal}),
    open: (cwd:string, sessionFile?:string, signal?:AbortSignal) => json("/api/open",stateSchema.extend({ok:z.literal(true)}),{body:{cwd,sessionFile},signal}),
    close: () => json("/api/close",z.object({ok:z.literal(true)}),{body:{}}),
    webReading:(body?:ReadingSettings)=>json('/api/apps/web-reading',readingSchema,{body}),
    providerAccounts:()=>json('/api/provider-auth',providerList,{body:{action:'list'}}),
    providerAuth:(body:AuthAction)=>json('/api/provider-auth',authFlow,{body}),
    models: () => json("/api/models",z.object({models:z.array(modelSchema)})),
    history: (sessionFile:string,before?:string,signal?:AbortSignal) => json(query("/api/history",before ? {sessionFile,before} : {sessionFile}),historyPageSchema,{signal}),
    historyItem: (sessionFile:string,item:string,signal?:AbortSignal) => json(query("/api/history",{sessionFile,item}),z.object({item:historyItemSchema}),{signal}),
    inputHistory: (sessionFile:string,signal?:AbortSignal) => json(query("/api/input-history",{sessionFile}),inputHistorySchema,{signal}),
    editMessage: (body:{sessionFile:string;targetId:string;text:string},signal?:AbortSignal) => json("/api/edit-message",z.object({ok:z.literal(true)}),{body,signal}),
    ports: (signal?:AbortSignal) => json("/api/portproxy",portsSchema,{signal}),
    themePack: (body:{mode:"new"}|{mode:"edit";theme:unknown}) => json("/api/theme-pack",packSchema,{body}),
    themePackUrl: (ticket:string) => query("/api/theme-pack",{ticket,token:getToken()}),
    fileStatus: (url:string)=>request(url,{method:'HEAD'}),
    fileUrl: (path:string,sessionFile?:string,delivery?:string) => query("/api/file",{...(delivery ? {delivery} : {path}),token:getToken(),...(sessionFile ? {sessionFile} : {})}),
    apkUrl: () => query("/api/apk",{token:getToken()}),
    androidShell: () => json("/api/android-shell",z.object({files:z.record(z.string(),z.string())})),
    // Native service consumes the NDJSON stream. Expose an authenticated URL for other stream clients.
    completionsUrl: () => query("/api/completions",{token:getToken()}),
  };
}
