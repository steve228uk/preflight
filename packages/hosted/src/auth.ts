import type { SQL } from 'bun';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { HostedError } from './store';
export type Provider='github'|'bitbucket';
export type HostedSession={id:string;ownerId:string;name:string;provider:Provider;accessToken:string;authorKind:'human'|'agent';producerId?:string;credentialId?:string};
type OAuthConfig={clientId:string;clientSecret:string};
type Config={sql:SQL;baseUrl:string;secret:string;encryptionKey:string;github?:OAuthConfig;bitbucket?:OAuthConfig;fetch?:typeof fetch};
type Tokens={accessToken:string;refreshToken?:string;expiresAt:number|null};
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const random=()=>randomBytes(32).toString('base64url');
const SESSION_AGE=30*24*60*60;
export class HostedAuth {
 readonly sql:SQL;readonly baseUrl:string;private key:Buffer;private signingKey:Buffer;private request:typeof fetch;private config:Config;
 constructor(config:Config){if(!config.secret||config.secret.length<32)throw new Error('Hosted auth secret must contain at least 32 characters');const url=new URL(config.baseUrl);if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw new Error('Hosted auth requires HTTPS except on loopback');this.config=config;this.sql=config.sql;this.baseUrl=url.origin;if(!/^[0-9a-f]{64}$/i.test(config.encryptionKey??''))throw new Error('Hosted encryptionKey must be a separate 64-character hex key');this.key=Buffer.from(config.encryptionKey,'hex');this.signingKey=createHash('sha256').update('preflight/cookies/'+config.secret).digest();this.request=config.fetch??fetch;}
 async migrate(){await this.sql.begin(async(tx:any)=>{await tx`SELECT pg_advisory_xact_lock(716228419832::bigint)`;await tx.unsafe(`
 CREATE TABLE IF NOT EXISTS preflight_oauth_states(state_hash text PRIMARY KEY,provider text NOT NULL,verifier text NOT NULL,return_to text NOT NULL,expires_at timestamptz NOT NULL);
 CREATE TABLE IF NOT EXISTS preflight_accounts(owner_id text PRIMARY KEY,provider text NOT NULL,name text NOT NULL,tokens text NOT NULL,updated_at timestamptz NOT NULL DEFAULT now());
 CREATE TABLE IF NOT EXISTS preflight_sessions(id text PRIMARY KEY,owner_id text NOT NULL REFERENCES preflight_accounts(owner_id),expires_at timestamptz NOT NULL);
 CREATE TABLE IF NOT EXISTS preflight_credentials(id text PRIMARY KEY,owner_id text NOT NULL REFERENCES preflight_accounts(owner_id),token_hash text UNIQUE NOT NULL,kind text NOT NULL,producer_id text NOT NULL,name text NOT NULL,expires_at timestamptz NOT NULL,revoked_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),last_used_at timestamptz);
 `);});}
 private encrypt(value:unknown){const iv=randomBytes(12);const cipher=createCipheriv('aes-256-gcm',this.key,iv);const data=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);return ['v1',iv.toString('base64url'),cipher.getAuthTag().toString('base64url'),data.toString('base64url')].join('.');}
 private decrypt<T>(value:string):T{try{const [version,iv,tag,data]=value.split('.');if(version!=='v1'||!iv||!tag||!data)throw new Error();const decipher=createDecipheriv('aes-256-gcm',this.key,Buffer.from(iv,'base64url'));decipher.setAuthTag(Buffer.from(tag,'base64url'));return JSON.parse(Buffer.concat([decipher.update(Buffer.from(data,'base64url')),decipher.final()]).toString('utf8'));}catch{throw new HostedError('Stored credentials could not be decrypted',503);}}
 private sign(value:string){return `${value}.${createHmac('sha256',this.signingKey).update(value).digest('base64url')}`;}
 private verify(value:string|undefined){if(!value)return null;const split=value.lastIndexOf('.');if(split<1)return null;const raw=value.slice(0,split),given=Buffer.from(value.slice(split+1)),expected=Buffer.from(createHmac('sha256',this.signingKey).update(raw).digest('base64url'));return given.length===expected.length&&timingSafeEqual(given,expected)?raw:null;}
 private readCookie(request:Request,name:string){for(const part of (request.headers.get('cookie')??'').split(';')){const [key,...rest]=part.trim().split('=');if(key===name)return rest.join('=');}return undefined;}
 private cookie(name:string,value:string,maxAge:number){return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${this.baseUrl.startsWith('https:')?'; Secure':''}`;}
 private provider(provider:Provider){if(provider!=='github'&&provider!=='bitbucket')throw new HostedError('Unknown identity provider');const config=this.config[provider];if(!config?.clientId||!config.clientSecret)throw new HostedError(`${provider} sign-in is not configured`,503);return config;}
 private callbackUrl(provider:Provider){return `${this.baseUrl}/auth/${provider}/callback`;}
 async begin(provider:Provider,returnTo='/'){
   const config=this.provider(provider);if(!returnTo.startsWith('/')||returnTo.startsWith('//')||returnTo.includes('\\')||new URL(returnTo,this.baseUrl).origin!==this.baseUrl)throw new HostedError('Invalid return URL');
   const state=random(),verifier=random();await this.sql`INSERT INTO preflight_oauth_states(state_hash,provider,verifier,return_to,expires_at) VALUES(${digest(state)},${provider},${this.encrypt(verifier)},${returnTo},now()+interval '10 minutes')`;
   const url=new URL(provider==='github'?'https://github.com/login/oauth/authorize':'https://bitbucket.org/site/oauth2/authorize');url.searchParams.set('client_id',config.clientId);url.searchParams.set('redirect_uri',this.callbackUrl(provider));url.searchParams.set('state',state);url.searchParams.set('response_type','code');
   if(provider==='github'){url.searchParams.set('code_challenge',createHash('sha256').update(verifier).digest('base64url'));url.searchParams.set('code_challenge_method','S256');url.searchParams.set('scope','offline_access');}
   return {url:url.toString(),state,cookie:this.cookie('preflight_oauth',this.sign(state),600)};
 }
 private async exchange(provider:Provider,form:URLSearchParams):Promise<Tokens>{
   const config=this.provider(provider),headers:Record<string,string>={'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'};
   if(provider==='github'){form.set('client_id',config.clientId);form.set('client_secret',config.clientSecret);}else headers.Authorization=`Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}`;
   const response=await this.request(provider==='github'?'https://github.com/login/oauth/access_token':'https://bitbucket.org/site/oauth2/access_token',{method:'POST',headers,body:form,redirect:'error',signal:AbortSignal.timeout(10000)});
   if(!response.ok)throw new HostedError('Identity provider rejected the authorization. Sign in again.',401);const data=await response.json() as any;if(typeof data.access_token!=='string'||!data.access_token)throw new HostedError('Identity provider returned no access token',401);
   return {accessToken:data.access_token,refreshToken:typeof data.refresh_token==='string'?data.refresh_token:undefined,expiresAt:typeof data.expires_in==='number'?Date.now()+data.expires_in*1000:null};
 }
 async callback(provider:Provider,input:{code:string;state:string},request:Request){
   this.provider(provider);if(typeof input.code!=='string'||!input.code||typeof input.state!=='string'||!input.state)throw new HostedError('Missing authorization code or state');
   const browserState=this.verify(this.readCookie(request,'preflight_oauth'));if(!browserState||browserState!==input.state)throw new HostedError('OAuth browser state does not match',403);
   const states=await this.sql`DELETE FROM preflight_oauth_states WHERE state_hash=${digest(input.state)} AND provider=${provider} AND expires_at>now() RETURNING verifier,return_to`;if(!states.length)throw new HostedError('OAuth state has expired or was already used',403);
   const form=new URLSearchParams({grant_type:'authorization_code',code:input.code,redirect_uri:this.callbackUrl(provider)});if(provider==='github')form.set('code_verifier',this.decrypt<string>(states[0].verifier));const tokens=await this.exchange(provider,form);
   const profile=await this.request(provider==='github'?'https://api.github.com/user':'https://api.bitbucket.org/2.0/user',{headers:{Authorization:`Bearer ${tokens.accessToken}`,Accept:'application/json','User-Agent':'Preflight'},redirect:'error',signal:AbortSignal.timeout(10000)});if(!profile.ok)throw new HostedError('Identity provider profile is unavailable',401);const user=await profile.json() as any;
   const providerId=provider==='github'?user.id:user.uuid;if((typeof providerId!=='string'&&typeof providerId!=='number')||!String(providerId))throw new HostedError('Identity provider returned no stable identity',401);
   const ownerId=`${provider}:${providerId}`,name=String(user.name??user.display_name??user.login??providerId).slice(0,200),sessionId=random();
   await this.sql.begin(async(tx:any)=>{await tx`INSERT INTO preflight_accounts(owner_id,provider,name,tokens) VALUES(${ownerId},${provider},${name},${this.encrypt(tokens)}) ON CONFLICT(owner_id) DO UPDATE SET name=EXCLUDED.name,tokens=EXCLUDED.tokens,updated_at=now()`;await tx`INSERT INTO preflight_sessions(id,owner_id,expires_at) VALUES(${sessionId},${ownerId},now()+interval '30 days')`;});
   const session:HostedSession={id:sessionId,ownerId,name,provider,accessToken:tokens.accessToken,authorKind:'human'};
   return {session,cookie:this.cookie('preflight_session',this.sign(sessionId),SESSION_AGE),clearStateCookie:this.cookie('preflight_oauth','',0),returnTo:states[0].return_to as string};
 }
 private async account(ownerId:string){
   return this.sql.begin(async(tx:any)=>{const rows=await tx`SELECT provider,name,tokens FROM preflight_accounts WHERE owner_id=${ownerId} FOR UPDATE`;if(!rows.length)return null;const account=rows[0];let tokens=this.decrypt<Tokens>(account.tokens);
     if(tokens.expiresAt!==null&&tokens.expiresAt<Date.now()+60000){if(!tokens.refreshToken)throw new HostedError('Provider session has expired. Sign in again.',401);const refreshed=await this.exchange(account.provider,new URLSearchParams({grant_type:'refresh_token',refresh_token:tokens.refreshToken}));tokens={...refreshed,refreshToken:refreshed.refreshToken??tokens.refreshToken};await tx`UPDATE preflight_accounts SET tokens=${this.encrypt(tokens)},updated_at=now() WHERE owner_id=${ownerId}`;}
     return {provider:account.provider as Provider,name:account.name as string,accessToken:tokens.accessToken};
   });
 }
 async getSession(request:Request):Promise<HostedSession|null>{
   const bearer=request.headers.get('authorization');let id:string|undefined,ownerId:string|undefined,credential:any;
   if(bearer){if(!bearer.startsWith('Bearer pf_pair_'))return null;const token=bearer.slice(7);const rows=await this.sql`SELECT id,owner_id,kind,producer_id,name FROM preflight_credentials WHERE token_hash=${digest(token)} AND revoked_at IS NULL AND expires_at>now()`;if(!rows.length)return null;credential=rows[0];ownerId=credential.owner_id;id=credential.id;await this.sql`UPDATE preflight_credentials SET last_used_at=now() WHERE id=${id}`;}
   else{const sessionId=this.verify(this.readCookie(request,'preflight_session'));if(!sessionId)return null;const rows=await this.sql`SELECT owner_id FROM preflight_sessions WHERE id=${sessionId} AND expires_at>now()`;if(!rows.length)return null;id=sessionId;ownerId=rows[0].owner_id;}
   const account=await this.account(ownerId!);if(!account)return null;return {id:id!,ownerId:ownerId!,...account,name:credential?.kind==='agent'?credential.name:account.name,authorKind:credential?.kind==='agent'?'agent':'human',...(credential?{producerId:credential.producer_id,credentialId:credential.id}: {})};
 }
 private ownerSession(session:HostedSession){if(session.authorKind!=='human'||session.credentialId)throw new HostedError('Use an owner browser session to manage paired credentials',403);}
 async issuePair(session:HostedSession,input:{producerId:string;kind:'producer'|'agent';name?:string}){
   this.ownerSession(session);if(!['producer','agent'].includes(input.kind)||typeof input.producerId!=='string'||!input.producerId.trim()||input.producerId.length>200)throw new HostedError('Invalid pairing request');if(input.kind==='agent'&&!input.name?.trim())throw new HostedError('Agent pairing requires a name');
   const token=`pf_pair_${random()}`,id=`credential_${random()}`,name=(input.name??input.producerId).trim().slice(0,100);
   await this.sql`INSERT INTO preflight_credentials(id,owner_id,token_hash,kind,producer_id,name,expires_at) VALUES(${id},${session.ownerId},${digest(token)},${input.kind},${input.producerId},${name},now()+interval '90 days')`;return {id,token,kind:input.kind,producerId:input.producerId,name};
 }
 async listPairs(session:HostedSession){this.ownerSession(session);const rows=await this.sql`SELECT id,kind,producer_id,name,expires_at,revoked_at,created_at,last_used_at FROM preflight_credentials WHERE owner_id=${session.ownerId} ORDER BY created_at DESC`;return rows.map((r:any)=>({id:r.id,kind:r.kind,producerId:r.producer_id,name:r.name,expiresAt:r.expires_at,revokedAt:r.revoked_at,createdAt:r.created_at,lastUsedAt:r.last_used_at}));}
 async revoke(session:HostedSession,id:string){this.ownerSession(session);const result=await this.sql`UPDATE preflight_credentials SET revoked_at=now() WHERE id=${id} AND owner_id=${session.ownerId} RETURNING id`;if(!result.length)throw new HostedError('Credential not found',404);return {revoked:true};}
 async logout(request:Request){const sessionId=this.verify(this.readCookie(request,'preflight_session'));if(sessionId)await this.sql`DELETE FROM preflight_sessions WHERE id=${sessionId}`;return this.cookie('preflight_session','',0);}
}
