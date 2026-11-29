import { HostedStore } from './store';
import { HostedAuth } from './auth';
import { startHostedServer } from './server';
import { loadWebAssets } from '../../server/src/assets';
import { resolve } from 'node:path';
export { HostedStore, HostedAuth, startHostedServer };
if(import.meta.main){
 const required=(key:string)=>{const value=process.env[key];if(!value)throw Error(`Set ${key} before starting hosted Preflight`);return value;};
 const databaseUrl=required('DATABASE_URL'),publicUrl=required('PUBLIC_URL'),secret=required('PREFLIGHT_SESSION_SECRET');if(!publicUrl.startsWith('https://')&&!/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(publicUrl))throw Error('PUBLIC_URL must use HTTPS');
 const store=new HostedStore({databaseUrl});await store.migrate();
 const github=process.env.GITHUB_CLIENT_ID?{clientId:required('GITHUB_CLIENT_ID'),clientSecret:required('GITHUB_CLIENT_SECRET')}:undefined,bitbucket=process.env.BITBUCKET_CLIENT_ID?{clientId:required('BITBUCKET_CLIENT_ID'),clientSecret:required('BITBUCKET_CLIENT_SECRET')}:undefined;
 const auth=new HostedAuth({sql:store.sql,baseUrl:publicUrl,secret,encryptionKey:required('PREFLIGHT_ENCRYPTION_KEY'),github,bitbucket});await auth.migrate();const assets=loadWebAssets(resolve(import.meta.dir,'../../web/dist'));
 const server=startHostedServer({store,auth,publicUrl,secret,assets,providers:[...(github?['github']:[]),...(bitbucket?['bitbucket']:[])],port:Number(process.env.PORT||4848),hostname:process.env.HOST||'0.0.0.0'});process.stderr.write(`Hosted Preflight listening on ${server.port}\n`);
 const stop=async()=>{server.stop(true);await store.close();process.exit(0);};process.on('SIGTERM',stop);process.on('SIGINT',stop);
}
