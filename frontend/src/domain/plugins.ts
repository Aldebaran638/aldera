// Plugin management wire shapes: declarations and status, never credentials or service addresses.
import {z} from "zod";

export const pluginStateSchema=z.enum(["disabled","starting","ready","offline","stopping"]);
const permissionSchema=z.string().max(80);
const logSchema=z.object({at:z.string(),level:z.enum(["info","warning","error"]),message:z.string().max(200)});
export const pluginDetailSchema=z.object({
  id:z.string(),publisher:z.string(),name:z.string(),version:z.string(),digest:z.string(),previous:z.string().optional(),
  permissions:z.array(permissionSchema),
  service:z.object({kind:z.string(),mode:z.enum(["managed","external"]),transport:z.enum(["socket","http"]),runtime:z.string(),realtime:z.boolean(),health:z.string(),entry:z.string().optional()}),
  tools:z.array(z.object({id:z.string(),description:z.string(),effect:z.enum(["read","write"]),permissions:z.array(permissionSchema),granted:z.boolean()})),
  entries:z.array(z.object({id:z.string(),title:z.string(),slot:z.string(),page:z.string(),bridge:z.enum(["browser-session"]).optional(),permissions:z.array(permissionSchema),granted:z.boolean()})),
  state:pluginStateSchema,remembered:z.boolean(),
  missingEnvironment:z.array(z.object({code:z.string(),message:z.string()})),
  data:z.object({bytes:z.number(),files:z.number()}),
  logs:z.array(logSchema),
  activity:z.array(z.object({kind:z.enum(["command","approval","stream","takeover","transfer"]),label:z.string()})),
  actions:z.array(z.object({kind:z.string(),label:z.string()})),
});
export type PluginDetail=z.infer<typeof pluginDetailSchema>;
export const pluginSlotSchema=z.enum(["apps","composer","plus","sidebar","session","message","settings","card","inbox","notification"]);
export type PluginSlot=z.infer<typeof pluginSlotSchema>;
export const pluginEntrySchema=z.object({plugin:z.string(),entry:z.string(),title:z.string(),slot:pluginSlotSchema,bridge:z.enum(["browser-session"]).optional()});
export type PluginEntry=z.infer<typeof pluginEntrySchema>;
export const pluginListSchema=z.object({plugins:z.array(pluginDetailSchema)});
export const pluginActionResultSchema=pluginListSchema.extend({plugin:pluginDetailSchema.optional()});
const catalogItemSchema=z.object({id:z.string(),name:z.string(),description:z.string(),status:z.enum(["not-published","available"]),publisher:z.string(),version:z.string().optional(),sha256:z.string().optional(),requirements:z.array(z.string()).default([])});
export const pluginCatalogSchema=z.object({catalog:z.array(catalogItemSchema)});
export type PluginCatalogEntry=z.infer<typeof pluginCatalogSchema>["catalog"][number];
export const localPluginCatalogSchema=z.object({packages:z.array(z.object({id:z.string(),name:z.string(),description:z.string(),publisher:z.string(),version:z.string().optional(),sha256:z.string().optional(),status:z.enum(["available","missing","invalid"]),requirements:z.array(z.string()),source:z.string()}))});
export type LocalPluginCatalogEntry=z.infer<typeof localPluginCatalogSchema>["packages"][number];
export const releaseReviewSchema=z.object({id:z.string(),version:z.string(),digest:z.string(),expected:z.string(),added:z.array(permissionSchema)});
export type ReleaseReview=z.infer<typeof releaseReviewSchema>;
export type PluginActionPayload=
  | {action:"catalog-install";id:string;digest:string}
  | {action:"local-install";id:string;digest:string}
  | {action:"switch-release";id:string;digest:string;expected:string;rollback:boolean;approved:string[]}
  | {action:"install";filename:string;data:string}
  | {action:"connect";id:string;transport:"http";origin:string;token:string;remember?:boolean}
  | {action:"connect";id:string;transport:"socket";socketPath:string;token:string;remember?:boolean}
  | {action:"disable"|"uninstall";id:string;mode?:"safe"|"cancel"}
  | {action:"start"|"probe"|"reconnect"|"remember"|"forget"|"clear-data";id:string}
  | {action:"grant-entry";id:string;entry:string;approved:string[]}
  | {action:"revoke-entry";id:string;entry:string}
  | {action:"grant-tool";id:string;tool:string;approved:string[]}
  | {action:"revoke-tool";id:string;tool:string};

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
