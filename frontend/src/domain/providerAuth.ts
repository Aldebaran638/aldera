import {z} from 'zod';

const https=z.string().url().refine(url=>url.startsWith('https://'));
const notice=z.discriminatedUnion('type',[
  z.object({type:z.literal('device_code'),userCode:z.string(),verificationUri:https}),
  z.object({type:z.literal('auth_url'),url:https,instructions:z.string().optional()}),
  z.object({type:z.literal('info'),message:z.string(),links:z.array(z.object({url:https,label:z.string().optional()})).optional()}),
]);
const prompt=z.object({step:z.string(),message:z.string(),type:z.enum(['text','secret','manual_code','select']),
  options:z.array(z.object({id:z.string(),label:z.string(),description:z.string().optional()})).optional()});
export const providerList=z.object({providers:z.array(z.object({id:z.string(),name:z.string(),auth:z.enum(['none','api_key','oauth']),active:z.boolean()}))});
export const authFlow=z.object({state:z.enum(['waiting','success','failed','expired','cancelled']),provider:z.string().optional(),id:z.string().optional(),notice:notice.optional(),prompt:prompt.optional(),progress:z.string().optional()});
export type AuthFlow=z.infer<typeof authFlow>;
export type ProviderAccount=z.infer<typeof providerList>['providers'][number];
export type AuthAction={action:'login'|'logout';provider:string}|{action:'poll'|'cancel';id:string}|{action:'answer';id:string;step:string;value:string};
