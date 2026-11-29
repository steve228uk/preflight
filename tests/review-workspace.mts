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
  args: ["--disable-gpu"],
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
// API writes below mutate synthetic data only; no provider or native app is opened.
const out = resolve(import.meta.dir, "../test-results/review-workspace");
mkdirSync(out, {recursive:true});
const checks: {name:string;passed:boolean;detail?:unknown}[] = [];
const mutations: {path:string;body:any}[] = [];
const unexpected:string[]=[], consoleErrors:string[]=[], failedRequests:string[]=[];
const responseErrors:{path:string;status:number}[]=[];
let submissionCount=0, replyCount=0, publicCount=0;
const now=()=>new Date(Date.parse("2026-11-17T10:00:00Z")+(submissionCount+replyCount+publicCount)*1000).toISOString();
const actor="Review Tester";
const binding={repository:review.repository,pullRequestId:42,url:"https://github.com/team/preflight/pull/42"};
review.forgeBinding=binding;review.acknowledgments=[];
const forgeStatus={binding,pullRequest:{title:review.title,url:binding.url,state:"open",draft:false,head:review.branch,base:"main",mergeability:"unknown"},checks:[{id:"ci",name:"Unit tests",state:"success"},{id:"types",name:"Type check",state:"in_progress"}],reviewers:[{id:"reviewer1",name:"Jordan Lee",state:"approved"},{id:"reviewer2",name:"Sam Patel",state:"requested"}],gates:[{label:"Required checks",state:"pending",detail:"Type check is still running"}],canMerge:null,capabilities:{reply:true,comment:true,reactions:true}};
const publicComments:any[]=[{id:"forge-root",body:"Please explain how the handoff preserves the original snapshot.",author:"Robin Blake",createdAt:now(),source:"github",url:binding.url+"#discussion_r1",canReply:true,canReact:true,reactions:[]},{id:"forge-child",parentId:"forge-root",body:"The immutable hash is included in the context.",author:"Casey Reed",createdAt:now(),source:"github",canReply:true,canReact:true,reactions:[]}];
const bump=()=>({revision:++review.revision});
page.on("console",m=>{if(m.type()==="error")consoleErrors.push(m.text())});
page.on("requestfailed",r=>failedRequests.push(new URL(r.url()).pathname+" "+r.failure()?.errorText));
page.on("response",r=>{if(r.status()>=400)responseErrors.push({path:new URL(r.url()).pathname,status:r.status()})});
await page.addInitScript(()=>{
 localStorage.setItem("preflight.theme",JSON.stringify(new URL(location.href).searchParams.get("theme")||"light"));
 Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async(value:string)=>{if((window as any).__rejectClipboard)throw Error("Fixture denies clipboard");(window as any).__copiedContext=value}}});
});
await page.route("**/api/v1/**",async route=>{
 const request=route.request(),path=new URL(request.url()).pathname,method=request.method(),body=method==="GET"?undefined:request.postDataJSON();
 if(method!=="GET")mutations.push({path,body});
 let result:any;
 if(path.endsWith("/context"))result={mode:"hosted",authenticated:true,user:{id:"owner",name:actor}};
 else if(path.endsWith("/events"))return route.fulfill({contentType:"text/event-stream",body:": heartbeat\n\n"});
 else if(path==="/api/v1/reviews")result=fixtureReviews.map(item=>item.id===review.id?review:item);
 else if(path==="/api/v1/repositories")result=[review.repository];
 else if(path.endsWith("/snapshots"))result=[snapshot];
 else if(path.endsWith("/check"))result={reviewId:review.id,snapshotId:snapshot.id,ok:false,status:review.latestVerdict==="approve"?(review.threads.some((t:any)=>t.state==="submitted"&&!t.resolved)?"unresolved":"approved"):(review.latestVerdict||"pending"),reason:"Saved fixture snapshot"};
 else if(path.endsWith("/policy"))result={agentReply:true,agentResolve:false,agentPublish:false,agentApprove:false};
 else if(path.endsWith("/publications"))result=[];
 else if(path.endsWith("/forge-status"))result=forgeStatus;
 else if(path.endsWith("/forge-feedback"))result={binding,comments:publicComments,capabilities:forgeStatus.capabilities};
 else if(path.endsWith("/submit")){
  const id="submission-"+(++submissionCount);
  review.threads.push(...body.comments.map((comment:any,i:number)=>({...comment,id:`submitted-${submissionCount}-${i}`,snapshotId:snapshot.id,reviewId:review.id,authorName:actor,authorKind:"human",state:"submitted",resolved:false,replies:[],reactions:[],createdAt:now()})));
  review.submissions.push({id,snapshotId:snapshot.id,verdict:body.verdict,authorKind:"human",authorName:actor,createdAt:now()});
  review.latestVerdict=body.verdict;review.inboxState=body.verdict==="approve"?"approved":"waiting_on_agent";result=bump();
 } else if(/^\/api\/v1\/threads\/[^/]+\/replies$/.test(path)){
  const thread=review.threads.find((t:any)=>t.id===path.split("/")[4]);
  thread.replies.push({id:"reply-created-"+(++replyCount),body:body.body,parentReplyId:body.parentReplyId,authorName:actor,authorKind:"human",createdAt:now(),reactions:[]});result=bump();
 } else if(/^\/api\/v1\/threads\/[^/]+\/reactions$/.test(path)){
  const thread=review.threads.find((t:any)=>t.id===path.split("/")[4]);const target=body.replyId?thread.replies.find((r:any)=>r.id===body.replyId):thread;
  target.reactions=(target.reactions||[]).filter((r:any)=>!(r.emoji===body.emoji&&r.authorName===actor));
  if(body.active)target.reactions.push({emoji:body.emoji,authorName:actor,authorKind:"human",createdAt:now()});result=bump();
 } else if(path.endsWith("/forge-feedback/preview"))result={body:body.body,previewToken:"preview-"+body.operationId};
 else if(path.endsWith("/forge-feedback/reply")||path.endsWith("/forge-feedback/comment")){
  if(body.previewToken!=="preview-"+body.operationId)return route.fulfill({status:409,json:{error:"A matching explicit preview is required"}});
  publicComments.push({id:"public-created-"+(++publicCount),...(body.commentId?{parentId:body.commentId}:{}),body:body.body,author:actor,createdAt:now(),source:"github",canReply:true,canReact:true,reactions:[]});result=bump();
 } else if(path.endsWith("/reviews/review"))result=review;
 else {unexpected.push(method+" "+path);return route.fulfill({status:404,json:{error:"Unexpected fixture request"}})}
 return route.fulfill({json:result});
});
async function verify(name:string,task:()=>Promise<unknown>){await task();checks.push({name,passed:true});console.log("PASS "+name)}
async function showTheme(target: "light" | "dark") {
 const html = page.locator("html");
 for (let step = 0; step < 3 && await html.getAttribute("data-theme") !== target; step++) {
  await page.getByRole("button", {name:/Theme:/}).click();
 }
 await expect(html).toHaveAttribute("data-theme", target);
}
async function shot(name:string){if(await page.locator("[data-line-number-content]").count()){const theme=await page.locator("html").getAttribute("data-theme");await expect.poll(()=>page.locator("[data-line-number-content]").first().evaluate(el=>getComputedStyle((el.getRootNode() as ShadowRoot).querySelector("pre")||el).colorScheme)).toBe(theme);}await page.screenshot({path:join(out,name+".png"),fullPage:true,animations:"disabled"});const size=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));expect(size.scroll).toBeLessThanOrEqual(size.width);checks.push({name:name+" no page overflow",passed:true,detail:size})}
const notes=()=>page.getByRole("button",{name:"Review notes and discussion",exact:true});
const files=()=>page.getByRole("button",{name:"Files",exact:true});
const ask=()=>page.getByRole("button",{name:"Ask agent",exact:true});
const publicWrites=()=>mutations.filter(m=>/forge-feedback\/(reply|comment|reaction)$/.test(m.path));
if (!process.argv.includes("--refinements") && !process.argv.includes("--public-preview")) {
try {
 await page.goto(base+"/?theme=light");
 await verify("project picker filters repositories and returns to all reviews",async()=>{
  await expect(page.getByRole("heading",{name:"Inbox",exact:true})).toBeVisible();await expect(page.getByText(/Private server|reconnecting|Workspace/,{exact:true})).toHaveCount(0);
  await page.getByRole("combobox",{name:"Project",exact:true}).selectOption("team/dashboard");await expect(page.getByRole("heading",{name:"dashboard",exact:true})).toBeVisible();await expect(page.locator(".inbox-page").getByRole("button",{name:/Add workspace invitations/})).toBeVisible();await expect(page.locator(".inbox-page").getByRole("button",{name:/Make review handoffs/})).toHaveCount(0);
  await page.getByRole("combobox",{name:"Project",exact:true}).selectOption("");
 });
 await shot("inbox-desktop-light");
 await showTheme("dark");
 await shot("inbox-desktop-dark");
 await showTheme("light");
 await page.locator(".inbox-page").getByRole("button",{name:/Make review handoffs/}).click();await page.getByRole("button",{name:/^Changes/}).click();await expect(page.locator("[data-line-number-content]").first()).toBeVisible();
 await verify("desktop Files and Notes panels collapse and reopen",async()=>{
  await expect(files()).toHaveAttribute("aria-expanded","true");await files().click();await expect(page.locator("#review-files")).toHaveCount(0);await expect(files()).toHaveAttribute("aria-expanded","false");await files().click();await expect(page.locator("#review-files")).toBeVisible();
  await notes().click();await expect(page.locator(".notes-panel")).toBeVisible();await page.getByRole("button",{name:"Close notes",exact:true}).click();await expect(notes()).toBeFocused();
 });
 await shot("review-desktop-light");
 await verify("handoff private/chat/address context is editable",async()=>{
  await ask().click();await expect(page.getByRole("dialog",{name:"Continue in your coding tool"})).toBeVisible();
  const field=page.getByRole("textbox",{name:"Context",exact:true}),original=await field.inputValue();expect(original).toContain("Please run a private review of "+binding.url);expect(original).toContain("fresh reviewer subagent without prior chat context");expect(original).toContain(snapshot.hash);expect(original).toContain("Don’t change code or send or post anything");
  await field.fill(original+"\nKeep the explanation concise.");await page.getByRole("combobox",{name:"Agent task",exact:true}).selectOption("chat");expect(await field.inputValue()).toContain("Help me understand "+binding.url);expect(await field.inputValue()).toContain("Don’t change code or send or post anything");
  await page.getByRole("combobox",{name:"Agent task",exact:true}).selectOption("address");expect(await field.inputValue()).toContain("Do not approve, resolve, publish, commit, or push unless I explicitly ask");
  await page.getByRole("combobox",{name:"Agent task",exact:true}).selectOption("review");expect(await field.inputValue()).toBe(original+"\nKeep the explanation concise.");
 });
 await shot("handoff-desktop-light");
 await verify("all three native links encode exact context without navigation",async()=>{
  const prompt="Review #42 & paths?\nUnicode ✓ — do not send.";await page.getByRole("textbox",{name:"Context",exact:true}).fill(prompt);
  for(const [id,name,scheme,key] of [["codex","Codex","codex:","prompt"],["claude","Claude","claude:","q"],["cursor","Cursor","cursor:","text"]]){
   await page.getByRole("combobox",{name:"Coding tool",exact:true}).selectOption(id);const href=await page.getByRole("link",{name:"Open in "+name,exact:true}).getAttribute("href");const url=new URL(href!);expect(url.protocol).toBe(scheme);expect(url.searchParams.get(key)).toBe(prompt);expect(url.searchParams.has("path")).toBe(false);expect(url.searchParams.has("folder")).toBe(false);
  }expect(new URL(page.url()).pathname).toBe("/reviews/review");
 });
 await verify("copy, oversized context, clipboard fallback, Escape and focus",async()=>{
  const field=page.getByRole("textbox",{name:"Context",exact:true}),text=await field.inputValue();await page.getByRole("button",{name:"Copy context",exact:true}).click();expect(await page.evaluate(()=>(window as any).__copiedContext)).toBe(text);await expect(page.getByRole("button",{name:"Copied",exact:true})).toBeVisible();
  await field.fill("🔎".repeat(1000));await expect(page.getByText("This context is too long for an app link.",{exact:false})).toBeVisible();await expect(page.getByRole("button",{name:"Open in Cursor",exact:true})).toBeDisabled();await page.getByRole("button",{name:"Copy context",exact:true}).click();expect(await page.evaluate(()=>(window as any).__copiedContext)).toBe("🔎".repeat(1000));
  await page.evaluate(()=>(window as any).__rejectClipboard=true);await field.fill("Manual copy fallback");await page.getByRole("button",{name:"Copy context",exact:true}).click();await expect(page.getByText("Clipboard access is unavailable.",{exact:false})).toBeVisible();expect(await field.evaluate((el:HTMLTextAreaElement)=>el.selectionStart===0&&el.selectionEnd===el.value.length)).toBe(true);
  await page.keyboard.press("Escape");await expect(page.getByRole("dialog",{name:"Continue in your coding tool"})).toHaveCount(0);await expect(ask()).toBeFocused();
 });
 await verify("file and review comments remain private drafts until submission",async()=>{
  const before=mutations.length;await page.getByRole("button",{name:"Comment on file",exact:true}).click();await page.getByRole("textbox",{name:"File comment",exact:true}).fill("Keep the summary visible when moving between files.");await page.locator(".scoped-comment-composer").getByRole("button",{name:"Add comment",exact:true}).click();await expect(page.getByText("1 draft comment",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:/Overview/}).click();await page.getByRole("textbox",{name:"Review comment",exact:true}).fill("Please cover reviews with no outstanding feedback.");await page.locator(".scoped-comment-composer").getByRole("button",{name:"Add comment",exact:true}).click();await expect(page.getByText("2 draft comments",{exact:true})).toBeVisible();expect(mutations.length).toBe(before);
  await ask().click();const handoff=await page.getByRole("textbox",{name:"Context",exact:true}).inputValue();expect(handoff).not.toContain("Keep the summary visible when moving between files.");expect(handoff).not.toContain("Please cover reviews with no outstanding feedback.");await page.keyboard.press("Escape");
 });
 await verify("request changes submits both scopes privately and shows Ready for agent",async()=>{
  await page.getByLabel("Review verdict").selectOption("request_changes");await page.getByRole("button",{name:"Submit review",exact:true}).click();await expect(page.getByText("Ready for agent",{exact:true}).first()).toBeVisible();await expect(page.getByText("2 draft comments",{exact:true})).toHaveCount(0);
  const submitted=mutations.find(m=>m.path.endsWith("/submit"))!.body;expect(submitted.comments.map((c:any)=>c.subject).sort()).toEqual(["file","review"]);expect(submitted.comments.find((c:any)=>c.subject==="review").fileKey).toBe("");expect(publicWrites()).toHaveLength(0);await expect(page.getByText(/Acknowledged by/)).toHaveCount(0);
 });
 await verify("private nested reply and root/reply reactions carry desired state",async()=>{
  const thread=page.locator('[data-thread-id="thread-1"]');await thread.getByRole("button",{name:"Reply to Preflight agent",exact:true}).click();await thread.getByRole("textbox",{name:"Reply to comment",exact:true}).fill("Please include the snapshot hash in that explanation.");await thread.getByRole("button",{name:"Add reply",exact:true}).click();await expect(thread.getByText("Please include the snapshot hash in that explanation.",{exact:true})).toBeVisible();expect(mutations.find(m=>m.path.endsWith("/replies"))!.body.parentReplyId).toBe("reply-1");await expect(thread.getByText("Reply to Preflight agent",{exact:true})).toBeVisible();
  const rootReaction=thread.locator(":scope > .reaction-bar");await rootReaction.getByRole("button",{name:"Add reaction",exact:true}).click();await page.getByRole("dialog",{name:"Choose reaction",exact:true}).getByRole("button",{name:"Add thumbs up reaction",exact:true}).click();await expect(rootReaction.getByRole("button",{name:"Remove thumbs up reaction, 1",exact:true})).toHaveAttribute("aria-pressed","true");await rootReaction.getByRole("button",{name:"Remove thumbs up reaction, 1",exact:true}).click();await expect(rootReaction.getByRole("button",{name:/thumbs up reaction/})).toHaveCount(0);
  const reply=thread.locator(".thread-reply").filter({hasText:"Please include the snapshot hash"});await reply.getByRole("button",{name:"Add reaction",exact:true}).click();await page.getByRole("dialog",{name:"Choose reaction",exact:true}).getByRole("button",{name:"Add rocket reaction",exact:true}).click();await expect(reply.getByRole("button",{name:"Remove rocket reaction, 1",exact:true})).toHaveAttribute("aria-pressed","true");
  const reactions=mutations.filter(m=>m.path.endsWith("/reactions"));expect(reactions.slice(-3).map(m=>m.body.active)).toEqual([true,false,true]);expect(reactions.at(-1)!.body.replyId).toBe("reply-created-1");
 });
 await verify("approval remains ready until explicit matching acknowledgment",async()=>{
  review.acknowledgments=[{id:"ack-1",authorKind:"agent",authorName:"Review Agent",submissionIds:["submission-1"],createdAt:now()}];await page.getByRole("button",{name:"Reload saved review",exact:true}).click();await expect(page.getByText("Acknowledged by Review Agent",{exact:true}).first()).toBeVisible();
  await page.getByLabel("Review verdict").selectOption("approve");await page.getByRole("button",{name:"Submit review",exact:true}).click();await expect(page.getByText("Ready for agent",{exact:true}).first()).toBeVisible();await expect(page.getByText("Acknowledged by Review Agent",{exact:true})).toHaveCount(0);expect(publicWrites()).toHaveLength(0);
  await ask().click();expect(await page.getByRole("textbox",{name:"Context",exact:true}).inputValue()).toContain('"verdict": "approve"');await page.keyboard.press("Escape");
  review.acknowledgments.push({id:"ack-2",authorKind:"agent",authorName:"Review Agent",sessionId:"fixture-session",submissionIds:["submission-2"],createdAt:now()});await page.getByRole("button",{name:"Reload saved review",exact:true}).click();await expect(page.getByText("Acknowledged by Review Agent",{exact:true}).first()).toBeVisible();
 });
 await verify("collapsible overview sections and truthful forge readiness",async()=>{
  const summary=page.locator("details").filter({has:page.getByRole("heading",{name:"Review summary",exact:true})});await summary.locator("summary").click();await expect(page.getByRole("textbox",{name:"Review summary",exact:true})).not.toBeVisible();await summary.locator("summary").click();
  await expect(page.getByLabel("Reply to threads",{exact:true})).not.toBeVisible();await page.getByRole("button",{name:"Review settings",exact:true}).click();const policy=page.getByRole("dialog",{name:"Review settings",exact:true});await expect(policy.getByLabel("Reply to threads",{exact:true})).toBeVisible();await policy.getByRole("button",{name:"Close review settings",exact:true}).click();
  const status=page.locator(".forge-status-panel");await expect(status.getByText("Unit tests",{exact:true})).toBeVisible();await expect(status.getByText("Type check",{exact:true})).toBeVisible();await expect(status.getByText("Jordan Lee",{exact:true})).toBeVisible();await expect(status.getByText("Sam Patel",{exact:true})).toBeVisible();await expect(status.getByText("Merge readiness is unknown.",{exact:false})).toBeVisible();
  await status.screenshot({path:join(out,"forge-status-light.png"),animations:"disabled"});
 });
 await verify("public reply requires preview then explicit mocked post",async()=>{
  const root=page.locator(".forge-comment").filter({hasText:"Please explain how the handoff preserves"});await root.getByRole("button",{name:"Reply on GitHub",exact:true}).click();await root.getByRole("textbox",{name:"Public reply",exact:true}).fill("The handoff records the exact saved snapshot hash.");const before=publicWrites().length;await root.getByRole("button",{name:"Preview public comment",exact:true}).click();await expect(root.getByText("Exact outgoing text · GitHub",{exact:true})).toBeVisible();expect(publicWrites()).toHaveLength(before);
  await root.screenshot({path:join(out,"public-reply-preview-light.png"),animations:"disabled"});
  const preview=mutations.filter(m=>m.path.endsWith("/preview")).at(-1)!;expect(preview.body.commentId).toBe("forge-root");await root.getByRole("button",{name:"Post reply to GitHub",exact:true}).click();await expect(page.getByText("Reply posted to GitHub.",{exact:true})).toBeVisible();const posted=publicWrites().at(-1)!;expect(posted.body.operationId).toBe(preview.body.operationId);expect(posted.body.previewToken).toBe("preview-"+preview.body.operationId);expect(posted.body.body).toBe(preview.body.body);expect(posted.body.commentId).toBe("forge-root");
 });
 await verify("whole pull request comment is independent of private verdict",async()=>{
  const field=page.getByRole("textbox",{name:"Public pull request comment",exact:true});await field.fill("The requested coverage is now described in the private review.");const form=page.locator(".public-composer").filter({has:field});const before=publicWrites().length;await form.getByRole("button",{name:"Preview public comment",exact:true}).click();expect(publicWrites()).toHaveLength(before);const preview=mutations.filter(m=>m.path.endsWith("/preview")).at(-1)!;await form.getByRole("button",{name:"Post comment to GitHub",exact:true}).click();await expect(page.getByText("Comment posted to GitHub.",{exact:true})).toBeVisible();const posted=publicWrites().at(-1)!;expect(posted.body.operationId).toBe(preview.body.operationId);expect(posted.body.previewToken).toBe("preview-"+preview.body.operationId);expect(posted.body.commentId).toBeUndefined();expect(posted.body.body).toBe(preview.body.body);
 });
 await page.getByRole("button",{name:/Changes/}).click();await showTheme("dark");await shot("review-desktop-dark");
 await page.setViewportSize({width:390,height:844});
 await verify("mobile Files drawer selection, Escape and backdrop restore trigger",async()=>{
  await files().click();const dialog=page.getByRole("dialog",{name:"Files changed",exact:true});await expect(dialog).toBeVisible();await dialog.getByTitle("src/components/ReviewSummary.tsx",{exact:true}).click();await expect(dialog).toHaveCount(0);await expect(files()).toBeFocused();await expect(page.locator(".diff-file-name")).toContainText("src/components/ReviewSummary.tsx");
  await files().click();await page.keyboard.press("Escape");await expect(dialog).toHaveCount(0);await expect(files()).toBeFocused();await files().click();const box=await dialog.boundingBox();await page.mouse.click(box!.x+box!.width+4,Math.min(100,box!.height/2));await expect(dialog).toHaveCount(0);await expect(files()).toBeFocused();
  await files().click();await dialog.getByTitle("src/review/handoff.ts",{exact:true}).click();
 });
 await shot("review-mobile-dark");
 await verify("mobile Notes drawer and handoff Escape preserve focus",async()=>{
  await notes().click();await page.getByRole("textbox",{name:"New review note",exact:true}).focus();await shot("notes-mobile-dark");await page.keyboard.press("Escape");await expect(page.locator(".notes-panel")).toHaveCount(0);await expect(notes()).toBeFocused();await ask().click();await shot("handoff-mobile-dark");await page.keyboard.press("Escape");await expect(ask()).toBeFocused();
 });
 await showTheme("light");await shot("review-mobile-light");await page.getByRole("button",{name:/Overview/}).click();await shot("discussion-mobile-light");
 await page.getByRole("button",{name:"Preflight home",exact:true}).click();await shot("inbox-mobile-light");await showTheme("dark");await shot("inbox-mobile-dark");
 await verify("no unexpected routes, page/console/network errors, or native navigation",async()=>{expect(unexpected).toEqual([]);expect(errors).toEqual([]);expect(consoleErrors).toEqual([]);expect(failedRequests).toEqual([]);expect(responseErrors).toEqual([]);expect(page.url().startsWith(base)).toBe(true);});
} catch(error){checks.push({name:"workflow completed",passed:false,detail:String(error)});console.error(error);await page.screenshot({path:join(out,"failure.png"),fullPage:true,animations:"disabled"});}
finally {writeFileSync(join(out,"results.json"),JSON.stringify({checks,mutations,unexpected,errors,consoleErrors,failedRequests,responseErrors,limitations:["API behavior is mocked; no real provider or native app interactions.","Clipboard success/failure is stubbed to avoid touching personal clipboard."],base},null,2));await browser.close();server.stop(true)}
if(checks.some(c=>!c.passed))throw Error("Review workspace checks failed: "+join(out,"results.json"));
console.log(`${checks.length} review workspace checks passed; evidence ${out}`);

} else if (process.argv.includes("--refinements")) {
try {
 await page.goto(base+"/?review=review&theme=light");await expect(page.getByRole("heading",{name:review.title,exact:true})).toBeVisible();
 await page.getByRole("button",{name:/Overview/}).click();
 const thread=page.locator('[data-thread-id="thread-1"]'),root=thread.locator(":scope > .reaction-bar"),picker=page.getByRole("dialog",{name:"Choose reaction",exact:true});
 await verify("reaction picker is compact and keyboard dismisses to opener",async()=>{
  await expect(root.getByRole("button")).toHaveCount(1);await root.getByRole("button",{name:"Add reaction",exact:true}).click();await expect(picker).toBeVisible();await expect(picker.getByRole("button",{name:"Add thumbs up reaction",exact:true})).toBeFocused();await page.keyboard.press("ArrowRight");await expect(picker.getByRole("button",{name:"Add thumbs down reaction",exact:true})).toBeFocused();await page.keyboard.press("Escape");await expect(picker).toHaveCount(0);await expect(root.getByRole("button",{name:"Add reaction",exact:true})).toBeFocused();
 });
 await verify("root and reply reaction pickers preserve desired state",async()=>{
  await root.getByRole("button",{name:"Add reaction",exact:true}).click();await picker.getByRole("button",{name:"Add thumbs up reaction",exact:true}).click();await expect(root.getByRole("button",{name:"Remove thumbs up reaction, 1",exact:true})).toHaveAttribute("aria-pressed","true");await root.getByRole("button",{name:"Remove thumbs up reaction, 1",exact:true}).click();await expect(root.getByRole("button",{name:/thumbs up reaction/})).toHaveCount(0);
  await page.evaluate(()=>{(window as any).__pickerEvents=[];for(const type of ["scroll","focusin","pointerdown"])window.addEventListener(type,e=>{const el=e.target as HTMLElement;(window as any).__pickerEvents.push({type,time:performance.now(),tag:el.tagName,className:el.className,scrollTop:el.scrollTop,active:(document.activeElement as HTMLElement)?.outerHTML.slice(0,170),picker:!!document.querySelector(".reaction-picker")})},true)});
  const reply=thread.locator(".thread-reply").first();await reply.getByRole("button",{name:"Add reaction",exact:true}).click();await picker.getByRole("button",{name:"Add rocket reaction",exact:true}).click();await expect(reply.getByRole("button",{name:"Remove rocket reaction, 1",exact:true})).toHaveAttribute("aria-pressed","true");await reply.getByRole("button",{name:"Remove rocket reaction, 1",exact:true}).click();await expect(reply.getByRole("button",{name:/rocket reaction/})).toHaveCount(0);expect(mutations.filter(m=>m.path.endsWith("/reactions")).map(m=>m.body.active)).toEqual([true,false,true,false]);expect(mutations.at(-1)!.body.replyId).toBe("reply-1");
 });
 await verify("outside click closes reaction picker",async()=>{await root.getByRole("button",{name:"Add reaction",exact:true}).click();await page.getByRole("heading",{name:review.title,exact:true}).click();await expect(picker).toHaveCount(0)});
 await page.getByRole("button",{name:/Changes/}).click();await shot("review-desktop-light");await showTheme("dark");await shot("review-desktop-dark");
 await page.setViewportSize({width:390,height:844});await shot("review-mobile-dark");
 await verify("mobile reaction picker stays on screen",async()=>{const inline=page.locator('[data-thread-id="thread-1"]');await inline.locator(":scope > .reaction-bar").getByRole("button",{name:"Add reaction",exact:true}).click();await expect(picker).toBeVisible();const rect=await picker.boundingBox();expect(rect!.x).toBeGreaterThanOrEqual(0);expect(rect!.x+rect!.width).toBeLessThanOrEqual(390);await shot("reaction-picker-mobile-dark");await page.keyboard.press("Escape")});
 await verify("mobile handoff buttons stay above recent notification and keyboard reaches app link",async()=>{
  await page.getByRole("button",{name:"Reload saved review",exact:true}).click();await expect(page.getByText("Snapshot refreshed",{exact:true})).toBeVisible();await ask().click();
  const copy=page.getByRole("button",{name:"Copy context",exact:true}),open=page.getByRole("link",{name:"Open in Codex",exact:true});
  for(const item of [copy,open]){await expect(item).toBeVisible();expect(await item.evaluate(el=>{const b=el.getBoundingClientRect();return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))})).toBe(true)}
  await copy.focus();await page.keyboard.press("Tab");await expect(open).toBeFocused();await shot("handoff-mobile-dark");await page.keyboard.press("Escape");await expect(ask()).toBeFocused();
 });
 const dismiss=page.getByRole("button",{name:"Dismiss notification",exact:true});if(await dismiss.count())await dismiss.click();
 await notes().click();await shot("notes-mobile-dark");await page.keyboard.press("Escape");await showTheme("light");await shot("review-mobile-light");await page.getByRole("button",{name:/Overview/}).click();await shot("discussion-mobile-light");
 await page.getByRole("button",{name:"Preflight home",exact:true}).click();await shot("inbox-mobile-light");await showTheme("dark");await shot("inbox-mobile-dark");await page.setViewportSize({width:1280,height:900});await shot("inbox-desktop-dark");await showTheme("light");await shot("inbox-desktop-light");
 await verify("focused run has no runtime/network errors",async()=>{expect(unexpected).toEqual([]);expect(errors).toEqual([]);expect(consoleErrors).toEqual([]);expect(failedRequests).toEqual([]);expect(responseErrors).toEqual([])});
} catch(error){checks.push({name:"refinements completed",passed:false,detail:{error:String(error),pickerEvents:await page.evaluate(()=>(window as any).__pickerEvents)}});console.error(error);await page.screenshot({path:join(out,"refinements-failure.png"),fullPage:true,animations:"disabled"})}
finally {writeFileSync(join(out,"refinements-results.json"),JSON.stringify({checks,mutations,unexpected,errors,consoleErrors,failedRequests,responseErrors,base},null,2));await browser.close();server.stop(true)}
if(checks.some(c=>!c.passed))throw Error("Refinement checks failed: "+join(out,"refinements-results.json"));
console.log(`${checks.length} focused refinement checks passed; evidence ${out}`);
}
 else {
try {
 await page.goto(base+"/?review=review&theme=light");await page.getByRole("button",{name:/Overview/}).click();
 await verify("public reply carries matching preview token and edit requires fresh preview",async()=>{
  const root=page.locator(".forge-comment").filter({hasText:"Please explain how the handoff preserves"});await root.getByRole("button",{name:"Reply on GitHub",exact:true}).click();const field=root.getByRole("textbox",{name:"Public reply",exact:true});await field.fill("The handoff records the snapshot.");await root.getByRole("button",{name:"Preview public comment",exact:true}).click();await expect(root.getByRole("button",{name:"Post reply to GitHub",exact:true})).toBeVisible();expect(publicWrites()).toHaveLength(0);const oldPreview=mutations.filter(m=>m.path.endsWith("/preview")).at(-1)!;
  const markdown = "The handoff records the exact `snapshot hash`.";
  await field.fill(markdown);
  await expect(root.getByRole("button",{name:"Post reply to GitHub",exact:true})).toHaveCount(0);
  const previewsBefore = mutations.filter(m=>m.path.endsWith("/preview")).length;
  await root.getByRole("button",{name:"Preview",exact:true}).click();
  await expect(root.getByRole("region",{name:"Public reply preview"}).locator("code")).toHaveText("snapshot hash");
  expect(mutations.filter(m=>m.path.endsWith("/preview"))).toHaveLength(previewsBefore);
  await root.getByRole("button",{name:"Preview public comment",exact:true}).click();
  await expect(root.locator(".public-comment-preview pre")).toHaveText(markdown);
  expect(publicWrites()).toHaveLength(0);
  const preview=mutations.filter(m=>m.path.endsWith("/preview")).at(-1)!;
  expect(preview.body.operationId).not.toBe(oldPreview.body.operationId);
  await root.getByRole("button",{name:"Post reply to GitHub",exact:true}).click();
  await expect(page.getByText("Reply posted to GitHub.",{exact:true})).toBeVisible();
  const posted=publicWrites().at(-1)!;
  expect(posted.body.previewToken).toBe("preview-"+preview.body.operationId);
  expect(posted.body.operationId).toBe(preview.body.operationId);
  expect(posted.body.body).toBe(markdown);
  expect(posted.body.body).toBe(preview.body.body);
  expect(posted.body.commentId).toBe("forge-root");
  await expect(page.locator(".forge-comment").getByText("snapshot hash", {exact:true})).toHaveJSProperty("tagName", "CODE");
 });
 await verify("whole pull request comment carries matching explicit preview token",async()=>{
  const field=page.getByRole("textbox",{name:"Public pull request comment",exact:true}),form=page.locator(".public-composer").filter({has:field});await field.fill("The requested coverage is described in the review.");const count=publicWrites().length;await form.getByRole("button",{name:"Preview public comment",exact:true}).click();await expect(form.getByRole("button",{name:"Post comment to GitHub",exact:true})).toBeVisible();expect(publicWrites()).toHaveLength(count);const preview=mutations.filter(m=>m.path.endsWith("/preview")).at(-1)!;await form.getByRole("button",{name:"Post comment to GitHub",exact:true}).click();await expect(page.getByText("Comment posted to GitHub.",{exact:true})).toBeVisible();const posted=publicWrites().at(-1)!;expect(posted.body.previewToken).toBe("preview-"+preview.body.operationId);expect(posted.body.operationId).toBe(preview.body.operationId);expect(posted.body.body).toBe(preview.body.body);expect(posted.body.commentId).toBeUndefined();
 });
 await verify("public preview run has no runtime or unexpected network errors",async()=>{expect(errors).toEqual([]);expect(consoleErrors).toEqual([]);expect(failedRequests).toEqual([]);expect(responseErrors).toEqual([]);expect(unexpected).toEqual([])});
} catch(error){checks.push({name:"public preview completed",passed:false,detail:String(error)});console.error(error);await page.screenshot({path:join(out,"public-preview-failure.png"),fullPage:true,animations:"disabled"})}
finally {writeFileSync(join(out,"public-preview-results.json"),JSON.stringify({checks,mutations,unexpected,errors,consoleErrors,failedRequests,responseErrors,base},null,2));await browser.close();server.stop(true)}
if(checks.some(c=>!c.passed))throw Error("Public preview checks failed: "+join(out,"public-preview-results.json"));
console.log(`${checks.length} public preview checks passed; evidence ${out}`);
}
