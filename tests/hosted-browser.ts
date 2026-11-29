import {chromium,expect} from '@playwright/test';
import {HostedStore} from '../packages/hosted/src/store';
import {HostedAuth} from '../packages/hosted/src/auth';
import {Forge} from '../packages/hosted/src/forge';
import {startHostedServer} from '../packages/hosted/src/server';
import {loadWebAssets} from '../packages/server/src/assets';
import {randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
if(!process.env.PREFLIGHT_TEST_DATABASE_URL)throw Error('Set PREFLIGHT_TEST_DATABASE_URL');
const store=new HostedStore({databaseUrl:process.env.PREFLIGHT_TEST_DATABASE_URL});await store.migrate();
const probe=Bun.serve({port:0,hostname:'127.0.0.1',fetch:()=>new Response('')});const port=probe.port!;probe.stop(true);const base=`http://127.0.0.1:${port}`,owner=randomUUID(),secret='independent-browser-test-session-secret';
const providerFetch=(async(input:any)=>String(input).includes('access_token')?Response.json({access_token:'mock-token'}):Response.json({id:owner,name:'Hosted reviewer'})) as typeof fetch;
const auth=new HostedAuth({sql:store.sql,baseUrl:base,secret,encryptionKey:'f'.repeat(64),github:{clientId:'mock',clientSecret:'mock'},fetch:providerFetch});await auth.migrate();
const start=await auth.begin('github');const login=await auth.callback('github',{code:'mock',state:start.state},new Request(base,{headers:{cookie:start.cookie.split(';')[0]!}}));
const principal={ownerId:login.session.ownerId,producerId:'offline-device'},repository={provider:'github' as const,id:'123',fullName:'acme/example'};
const review=await store.createReview(principal,{repository,branch:'feature/saved',producerId:'offline-device',title:'Saved review'});
const snapshot={id:'snap_'+randomUUID(),reviewId:review.id,hash:'saved-hash',scope:'committed' as const,head:'a'.repeat(40),base:'b'.repeat(40),createdAt:new Date().toISOString(),files:[{key:'file',path:'saved.ts',oldPath:null,status:'A',binary:false,diff:'diff --git a/saved.ts b/saved.ts\nnew file mode 100644\n--- /dev/null\n+++ b/saved.ts\n@@ -0,0 +1 @@\n+export const saved = true;\n',lines:[{side:'new' as const,line:1,text:'export const saved = true;',type:'add' as const}]}]};
await store.ingest(principal,review.id,{operationId:randomUUID(),expectedRevision:0,producerGeneration:1,snapshot,history:{summary:'Available while the laptop is offline.',threads:[],submissions:[],notes:[]}});
const assets=loadWebAssets(resolve('packages/web/dist'));
const forge=new Forge(async()=>Response.json({id:123,full_name:'acme/example'}));const server=startHostedServer({store,auth,forge,publicUrl:base,secret,port,hostname:'127.0.0.1',assets,providers:['github']});
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
try{
 await page.goto(base);await expect(page.getByRole('link',{name:/GitHub/})).toBeVisible();
 const cookie=login.cookie.split(';')[0]!;await page.context().addCookies([{name:cookie.slice(0,cookie.indexOf('=')),value:cookie.slice(cookie.indexOf('=')+1),url:base,httpOnly:true,sameSite:'Lax'}]);
 await page.goto(base+'/?review='+review.id);await expect(page.getByRole('heading',{name:'Saved review',exact:true})).toBeVisible();
 await expect.poll(()=>page.locator('.brand-mark img').evaluate((image:HTMLImageElement)=>image.complete&&image.naturalWidth>0)).toBe(true);
 await page.getByRole('button',{name:/^Changes/}).click();
 await page.locator('[data-line-number-content]').last().click();await page.getByRole('textbox',{name:'Inline comment',exact:true}).fill('Offline review feedback');await page.getByRole('button',{name:'Add comment',exact:true}).click();
 expect((await store.getReview(principal,review.id)).threads).toHaveLength(0);
 await page.getByLabel('Review verdict').selectOption('request_changes');await page.getByRole('button',{name:'Submit review',exact:true}).click();await expect(page.getByText('Changes requested',{exact:true}).first()).toBeVisible();
 expect((await store.getReview(principal,review.id)).threads[0].body).toBe('Offline review feedback');
 await page.getByRole('button',{name:/Overview/}).click();await page.getByRole('button',{name:'Reply',exact:true}).first().click();await page.getByRole('textbox',{name:'Reply to comment'}).fill('Discussed without the laptop online.');await page.getByRole('button',{name:'Add reply',exact:true}).click();await expect(page.getByText('Discussed without the laptop online.',{exact:true})).toBeVisible();
 await expect.poll(async()=>(await store.getReview(principal,review.id)).threads[0].replies.length).toBe(1);expect(errors).toEqual([]);
 mkdirSync('test-results',{recursive:true});await page.screenshot({path:'test-results/hosted-real-postgres.png',fullPage:true});

 const agent=await auth.issuePair(login.session,{producerId:'agent-device',kind:'agent',name:'External agent'});
 const beforeAgent=await store.getReview(principal,review.id);
 const reply=await fetch(base+'/api/v1/threads/'+beforeAgent.threads[0].id+'/replies',{
  method:'POST',headers:{Authorization:`Bearer ${agent.token}`,'Content-Type':'application/json'},
  body:JSON.stringify({reviewId:review.id,operationId:randomUUID(),expectedRevision:beforeAgent.revision,body:'Live reply from a separate agent.'})
 });
 expect(reply.status).toBe(200);
 await expect(page.getByText('Live reply from a separate agent.',{exact:true})).toBeVisible({timeout:8000});

 const producer=await auth.issuePair(login.session,{producerId:'offline-device',kind:'producer'});
 const beforeUpload=await store.getReview(principal,review.id);
 const upload=await fetch(base+'/api/v1/reviews/'+review.id+'/ingest',{
  method:'POST',headers:{Authorization:`Bearer ${producer.token}`,'Content-Type':'application/json'},
  body:JSON.stringify({operationId:randomUUID(),expectedRevision:beforeUpload.revision,producerGeneration:1,snapshot,
   history:{summary:'Live summary from a separate producer.',threads:[],submissions:[],notes:[]}})
 });
 expect(upload.status).toBe(200);
 // Reuse the immutable snapshot so the periodic snapshot-ID check cannot hide a missed event.
 await expect(page.getByText('Live summary from a separate producer.',{exact:true})).toBeVisible({timeout:8000});

 await page.getByRole('button',{name:'Settings',exact:true}).click();
 const signOut=page.getByRole('button',{name:'Sign out',exact:true});
 await page.route('**/auth/logout',route=>route.fulfill({status:503}),{times:1});
 await signOut.click();await expect(page.getByRole('alert')).toHaveText('Couldn’t sign out. Try again.');
 await signOut.click();await expect(page.getByRole('heading',{name:'Sign in to Preflight'})).toBeVisible();
 expect(await auth.getSession(new Request(base,{headers:{cookie}}))).toBeNull();
 expect(errors).toEqual([]);
 console.log('Real hosted browser flow passed: signed session, saved diff, private draft, atomic submit, persisted reply, live external agent reply and producer upload, retryable sign-out and revoked session.');
}finally{await browser.close();server.stop(true);await store.close();}
