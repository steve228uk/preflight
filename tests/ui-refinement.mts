import { chromium, expect } from "@playwright/test";
import { resolve, join } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
const root = resolve(import.meta.dir, "../packages/web/dist");
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    const file = Bun.file(join(root, path === "/" ? "index.html" : path));
    return new Response(
      (await file.exists()) ? file : Bun.file(join(root, "index.html")),
    );
  },
});
const base = `http://127.0.0.1:${server.port}`;
const browser = await chromium.launch({
  timeout: 20_000,
  executablePath:
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(10_000);
page.setDefaultNavigationTimeout(20_000);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message));
const snapshot = {
  id: "snapshot-1",
  reviewId: "review",
  hash: "f".repeat(40),
  scope: "committed",
  head: "a".repeat(40),
  base: "b".repeat(40),
  createdAt: "2026-11-17T10:00:00Z",
  files: [
    {
      key: "file",
      path: "hello.ts",
      status: "M",
      oldPath: null,
      binary: false,
      diff: 'diff --git a/hello.ts b/hello.ts\nindex 123..456 100644\n--- a/hello.ts\n+++ b/hello.ts\n@@ -1 +1 @@\n-export const hello = "before";\n+export const hello = "after";\n',
      lines: [
        {
          side: "old",
          line: 1,
          text: 'export const hello = "before";',
          type: "delete",
        },
        {
          side: "new",
          line: 1,
          text: 'export const hello = "after";',
          type: "add",
        },
      ],
    },
  ],
};
const review: any = {
  id: "review",
  repoPath: "team/preflight",
  repository: { provider: "github", id: "1", fullName: "team/preflight" },
  branch: "feature/hello",
  baseRef: "main",
  scope: "committed",
  title: "A clearer greeting",
  status: "open",
  revision: 1,
  latestSnapshotId: snapshot.id,
  summary: "Explain the greeting.",
  createdAt: "2026-11-17T10:00:00Z",
  updatedAt: "2026-11-17T10:00:00Z",
  snapshot,
  threads: [],
  notes: [],
  submissions: [],
};

const fixtureReviews = [
 {...review, title: "Make review handoffs clear and actionable", branch:"feature/review-handoffs", inboxState:"needs_review", openThreadCount:2},
 {...review, id:"review-2",title:"Preserve comments when a snapshot changes",branch:"fix/snapshot-threads",inboxState:"needs_review",repoPath:"team/preflight",openThreadCount:3},
 {...review, id:"review-3",title:"Add workspace invitations",branch:"feature/invitations",inboxState:"waiting_on_agent",repoPath:"team/dashboard",openThreadCount:1},
 {...review, id:"review-4",title:"Simplify project navigation",branch:"refactor/project-navigation",inboxState:"approved",repoPath:"team/dashboard"},
 {...review, id:"review-5",title:"Update the activity timeline",branch:"feature/activity-timeline",inboxState:"stale",repoPath:"team/preflight"},
];
Object.assign(review,fixtureReviews[0]);
review.summary="Bring the review handoff into one focused workspace, with clear file progress and actionable feedback.";
snapshot.files = ["src/review/handoff.ts", "src/components/ReviewSummary.tsx", "src/styles/review.css", "tests/review-handoff.test.ts"].map((path,i)=>({...snapshot.files[0], key:"file-"+i,path,diff:snapshot.files[0].diff.replaceAll("hello.ts",path)}));
snapshot.files[0].diff = `diff --git a/src/review/handoff.ts b/src/review/handoff.ts
index 123..456 100644
--- a/src/review/handoff.ts
+++ b/src/review/handoff.ts
@@ -1,6 +1,11 @@
 export function createHandoff(review: Review) {
-  return { title: review.title };
+  const openThreads = review.threads.filter(thread => !thread.resolved);
+  return {
+    title: review.title,
+    summary: review.summary,
+    openThreads: openThreads.length,
+  };
 }
 
 export const handoffVersion = 1;
 export type HandoffId = string;
`;
let oldLine = 0, newLine = 0;
snapshot.files[0].lines = snapshot.files[0].diff.split("\n").slice(5).filter(row=>row.length).flatMap(row=>{
 if(row.startsWith("-"))return [{side:"old",line:++oldLine,text:row.slice(1),type:"delete"}];
 if(row.startsWith("+"))return [{side:"new",line:++newLine,text:row.slice(1),type:"add"}];
 oldLine++;newLine++;return [{side:"old",line:oldLine,text:row.slice(1),type:"context"},{side:"new",line:newLine,text:row.slice(1),type:"context"}];
});
review.threads=[{id:"thread-1",reviewId:"review",snapshotId:snapshot.id,fileKey:"file-0",side:"new",line:1,body:"Could we keep the handoff summary visible while moving between files? It helps retain the context of the review.",authorName:"Alex Morgan",authorKind:"human",state:"submitted",resolved:false,createdAt:review.createdAt,replies:[{id:"reply-1",body:"Agreed. I will preserve the summary when the selected file changes.",authorName:"Preflight agent",authorKind:"agent",createdAt:review.createdAt}]},{id:"thread-2",reviewId:"review",snapshotId:snapshot.id,fileKey:"file-1",side:"new",line:1,body:"Please add coverage for a review with no outstanding threads.",authorName:"Jamie Chen",authorKind:"human",state:"submitted",resolved:false,createdAt:review.createdAt,replies:[]}];
let applied = false;
let imported: string[] = [];
const policy = {
  agentReply: true,
  agentResolve: false,
  agentPublish: false,
  agentApprove: false,
};
await page.route("**/api/v1/**", async (route) => {
  const url = new URL(route.request().url()),
    path = url.pathname;
  let result: any;
  if (path.endsWith("/context"))
    result = {
      mode: "hosted",
      authenticated: true,
      user: { id: "owner", name: "Reviewer" },
    };
  else if (path.endsWith("/events"))
    return route.fulfill({
      contentType: "text/event-stream",
      body: ": heartbeat\n\n",
    });
  else if (path.endsWith("/reviews")) result = fixtureReviews;
  else if (path.endsWith("/check"))
    result = {
      reviewId: "review",
      snapshotId: snapshot.id,
      ok: false,
      status: review.submissions.length ? "request_changes" : "pending",
      reason: "Saved snapshot",
    };
  else if (path.endsWith("/snapshots")) result = [snapshot];
  else if (path.endsWith("/policy")) result = policy;
  else if (path.endsWith("/publications")) result = [];
  else if (path.endsWith("/forge-status")) result = { binding: { repository: review.repository, pullRequestId: 1, url: "https://github.com/team/preflight/pull/1" }, pullRequest: { title: review.title, url: "https://github.com/team/preflight/pull/1", state: "open", draft: false, head: review.branch, base: "main", mergeability: "unknown" }, checks: [], reviewers: [], gates: [], canMerge: null, capabilities: { reply: false, comment: false, reactions: false } };
  else if (path.endsWith("/forge-feedback"))
    result = {
      binding: {
        repository: review.repository,
        pullRequestId: 1,
        url: "https://github.com/team/preflight/pull/1",
      },
      comments: [
        {
          id: "forge-1",
          body: "Please retain the summary when switching between files.",
          author: "External reviewer",
          url: "https://github.com/team/preflight/pull/1#comment",
          createdAt: review.createdAt,
          source: "github",
        },
      ],
      readOnly: true,
    };
  else if (path.endsWith("/forge-feedback/import")) {
    const body = route.request().postDataJSON();
    imported = body.commentIds;
    review.notes = [
      {
        id: "note-imported",
        body: "Imported external feedback",
        createdAt: review.createdAt,
      },
    ];
    review.revision++;
    result = { revision: review.revision };
  } else if (path === "/api/v1/repositories") result = [review.repository];
  else if (path.endsWith("/submit")) {
    const body = route.request().postDataJSON();
    review.threads = body.comments.map((comment: any) => ({
      ...comment,
      id: "thread-1",
      snapshotId: snapshot.id,
      reviewId: "review",
      authorName: "Reviewer",
      authorKind: "human",
      createdAt: review.createdAt,
      state: "submitted",
      resolved: false,
      replies: [],
    }));
    review.submissions = [
      {
        id: "submission-1",
        snapshotId: snapshot.id,
        verdict: body.verdict,
        createdAt: review.createdAt,
      },
    ];
    review.inboxState = "waiting_on_agent";
    review.openThreadCount = review.threads.length;
    review.revision++;
    result = { revision: review.revision };
  } else if (path.endsWith("/publish/preview")) {
    const body = route.request().postDataJSON();
    result = {
      previewToken: "fixture-preview",
      plan: {
        repository: review.repository,
        sourceRepository: review.repository,
        branch: review.branch,
        base: body.base,
        head: snapshot.head,
        title: body.title,
      },
      history: {
        snapshotId: snapshot.id,
        submissionIds: body.submissionIds,
        summary: body.summary,
      },
    };
  } else if (path.endsWith("/publish")) {
    applied = true;
    result = {
      publicationUrl: base + "/publications/publication-1",
      pullRequest: {
        created: true,
        url: "https://github.com/team/preflight/pull/1",
      },
    };
  } else if (path.endsWith("/publications/publication-1"))
    result = {
      id: "publication-1",
      reviewId: "review",
      repository: review.repository,
      snapshot,
      snapshots: [snapshot],
      submissions: review.submissions,
      threads: review.threads,
      summary: review.summary,
      createdAt: review.createdAt,
    };
  else if (path.endsWith("/reviews/review")) result = review;
  else
    return route.fulfill({
      status: 404,
      json: { error: "Unexpected fixture request " + path },
    });
  return route.fulfill({ json: result });
});

const out=resolve(import.meta.dir,"../test-results/ui-refinement");
mkdirSync(out,{recursive:true});
const failed:string[]=[]; const consoleErrors:string[]=[]; const requests:any[]=[]; const checks:any[]=[]; const surfaces:any[]=[];
page.on("requestfailed",r=>failed.push(r.method()+" "+new URL(r.url()).pathname+" "+r.failure()?.errorText));
page.on("console",m=>{if(m.type()==="error") consoleErrors.push(m.text())});
page.on("response",r=>requests.push({path:new URL(r.url()).pathname,status:r.status()}));
async function frames(){await page.evaluate(()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));}
async function shot(name:string){await frames();await page.screenshot({path:out+"/"+name+".png",fullPage:true,animations:"disabled"});}
function check(name:string,passed:boolean,detail:any){checks.push({name,passed,detail});}
async function surface(name:string){
 await shot(name);
 const data=await page.evaluate(()=>{
  const rgba=(s:string)=>{const v=s.match(/[\d.]+/g)?.map(Number)||[0,0,0,0];return [v[0],v[1],v[2],v.length>3?v[3]:1]};
  const over=(a:number[],b:number[])=>{const alpha=a[3]+b[3]*(1-a[3]);return [...a.slice(0,3).map((x,i)=>(x*a[3]+b[i]*b[3]*(1-a[3]))/(alpha||1)),alpha]};
  const bg=(el:Element|null):number[]=>{if(!el)return [255,255,255,1];return over(rgba(getComputedStyle(el).backgroundColor),bg(el.parentElement))};
  const lum=(c:number[])=>c.slice(0,3).map(x=>{const s=x/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4}).reduce((a,x,i)=>a+x*[.2126,.7152,.0722][i],0);
  const selectors=[".review-row-content > div > span:first-child",".review-row time",".inbox-group-heading",".file-item.selected small",".file-item:not(.selected) small",".files-progress",".diff-bottom > span",".thread-card > header .muted",".notes-panel .muted",".draft-status > div > span",".button.primary:not(:disabled)"];
  const contrast=selectors.flatMap(selector=>Array.from(document.querySelectorAll(selector)).slice(0,2).filter(el=>{const r=el.getBoundingClientRect();return r.width&&r.height&&r.right>0&&r.left<innerWidth&&r.top<innerHeight&&r.bottom>0&&getComputedStyle(el).visibility!=="hidden"}).map(el=>{const style=getComputedStyle(el),background=bg(el),foreground=over(rgba(style.color),background),l1=lum(foreground),l2=lum(background);return {selector,text:el.textContent?.trim().slice(0,70),color:style.color,background:background.map(Math.round),ratio:+((Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05)).toFixed(2),fontSize:style.fontSize,fontWeight:style.fontWeight}}));
  return {theme:document.documentElement.dataset.theme,width:innerWidth,scrollWidth:document.documentElement.scrollWidth,contrast,images:Array.from(document.querySelectorAll("img")).map(el=>({src:el.getAttribute("src"),loaded:el.complete,naturalWidth:el.naturalWidth,naturalHeight:el.naturalHeight,width:el.width,height:el.height}))};
 });surfaces.push({name,...data});check(name+" no page overflow",data.scrollWidth<=data.width,{width:data.width,scrollWidth:data.scrollWidth});
}
try {
 await page.emulateMedia({colorScheme:"light"});
 await page.addInitScript(()=>localStorage.setItem("preflight.theme",JSON.stringify(new URL(location.href).searchParams.get("fixtureTheme")||"light")));
 for(const theme of ["light","dark"]){

  for(const size of [{name:"desktop",width:1280,height:900},{name:"tablet",width:768,height:1024},{name:"mobile",width:390,height:844}]){
   await page.setViewportSize(size);await page.goto(base+"/?fixtureTheme="+theme);await expect(page.getByRole("heading",{name:"Inbox",exact:true})).toBeVisible();
   await surface(`inbox-${size.name}-${theme}`);
   await page.locator(".inbox-page").getByRole("button",{name:/Make review handoffs/}).click();await page.getByRole("button",{name:/^Changes/}).click();await expect(page.locator("[data-line-number-content]").first()).toBeVisible();
   await surface(`review-${size.name}-${theme}`);
   await page.getByRole("button",{name:"Review notes and discussion",exact:true}).click();await expect(page.getByRole("button",{name:"Close notes",exact:true})).toBeVisible();
   await surface(`notes-${size.name}-${theme}`);
   await page.getByRole("button",{name:"Close notes",exact:true}).click();await expect(page.locator(".notes-panel")).toHaveCount(0);await frames();
   check(`notes close focus ${size.name}-${theme}`,await page.getByRole("button",{name:"Review notes and discussion",exact:true}).evaluate(el=>el===document.activeElement),await page.evaluate(()=>({tag:document.activeElement?.tagName,label:document.activeElement?.getAttribute("aria-label")})));
   await page.getByRole("button",{name:/Overview/}).click();await surface(`overview-${size.name}-${theme}`);
  }
 }
 await page.getByRole("button",{name:/Changes/}).click();
 const opener=page.getByRole("button",{name:"Review notes and discussion",exact:true});
 await opener.click();await page.getByRole("textbox",{name:"New review note",exact:true}).focus();await page.keyboard.press("Escape");await frames();
 check("mobile notes Escape from textarea",await page.locator(".notes-panel").count()===0,await page.locator(".notes-panel").count());
 check("mobile notes Escape restores focus",await opener.evaluate(el=>el===document.activeElement),await page.evaluate(()=>document.activeElement?.getAttribute("aria-label")));
 if(await page.locator(".notes-panel").count())await page.getByRole("button",{name:"Close notes",exact:true}).click();
 await opener.click();
 const dialog=page.getByRole("dialog",{name:"Review notes",exact:true});
 const backdrop=await dialog.evaluate(el=>({modal:el.matches(":modal"),background:getComputedStyle(el,"::backdrop").backgroundColor}));
 check("mobile notes modal backdrop",backdrop.modal&&backdrop.background!=="rgba(0, 0, 0, 0)",backdrop);
 const box=await dialog.boundingBox();if(box)await page.mouse.click(Math.max(1,box.x-5),box.y+Math.min(20,box.height/2));await frames();
 check("mobile notes backdrop closes",await page.locator(".notes-panel").count()===0,await page.locator(".notes-panel").count());
 check("mobile backdrop restores focus",await opener.evaluate(el=>el===document.activeElement),await page.evaluate(()=>document.activeElement?.getAttribute("aria-label")));
 if(await page.locator(".notes-panel").count())await page.getByRole("button",{name:"Close notes",exact:true}).click();
 await page.getByRole("button",{name:"Preflight home",exact:true}).focus();await page.keyboard.press("Tab");
 const focus=await page.evaluate(()=>{const el=document.activeElement!;const s=getComputedStyle(el);return {tag:el.tagName,label:el.getAttribute("aria-label"),focusVisible:el.matches(":focus-visible"),outlineWidth:s.outlineWidth,outlineStyle:s.outlineStyle}});
 check("keyboard Tab visible focus",focus.focusVisible&&focus.outlineStyle!=="none"&&parseFloat(focus.outlineWidth)>0,focus);
 await page.emulateMedia({reducedMotion:"reduce"});await opener.click();await frames();
 const motion=await page.evaluate(()=>Array.from(document.querySelectorAll(".button,.icon-button,.notes-panel,.notes-backdrop,.review-row,.project-rail button")).map(el=>({selector:el.className,transition:getComputedStyle(el).transitionDuration,animation:getComputedStyle(el).animationDuration})));check("reduced motion disables transitions",motion.every(x=>x.transition.split(",").every(v=>parseFloat(v)===0)&&x.animation.split(",").every(v=>parseFloat(v)===0)),motion);
 check("no JavaScript page errors",errors.length===0,errors);check("no console errors",consoleErrors.length===0,consoleErrors);check("no failed network requests",failed.length===0,failed);check("no HTTP errors",requests.every(r=>r.status<400),requests.filter(r=>r.status>=400));check("loaded brand images",surfaces.every(s=>s.images.length>0&&s.images.every((i:any)=>i.loaded&&i.naturalWidth>0)),surfaces[0].images);
} catch(error){check("fixture completed",false,String(error));await shot("failure");}
finally {writeFileSync(out+"/results.json",JSON.stringify({base,checks,surfaces,errors,consoleErrors,failed,requests},null,2));console.log(JSON.stringify({out,checks:checks.map(c=>({name:c.name,passed:c.passed,...(!c.passed?{detail:c.detail}:{})})),contrast:surfaces.map(s=>({name:s.name,contrast:s.contrast})),errors,consoleErrors,failed},null,2));await browser.close();server.stop(true);}

if(checks.some(check=>!check.passed))throw new Error("UI refinement checks failed; see "+out+"/results.json");
