import { Database } from 'bun:sqlite';
import { defaultHome } from '@preflight/server';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Parse command positions without evaluating shell syntax.
export function pushDirectories(command:string,cwd:string):string[] {
  if(command.length>100000)return [];
  const groups:string[][]=[[]];let token='',quote='',escape=false;
  const flush=()=>{if(token){groups.at(-1)!.push(token);token='';}};
  for(const char of command){if(escape){token+=char;escape=false;continue;}if(char==='\\'&&quote!=="'"){escape=true;continue;}if(quote){if(char===quote)quote='';else token+=char;continue;}if(char==='"'||char==="'"){quote=char;continue;}if(/[\s;&|]/.test(char)){flush();if(/[;&|\n]/.test(char))groups.push([]);}else token+=char;}
  if(quote||escape)return [];flush();const results:string[]=[];
  for(const words of groups){let i=0;while(/^[A-Za-z_][\w]*=/.test(words[i]||''))i++;if(words[i]==='command')i++;if(words[i]==='env'){i++;while(/^[A-Za-z_][\w]*=/.test(words[i]||''))i++;}if(!['git','/usr/bin/git','/bin/git'].includes(words[i]||''))continue;i++;let target=cwd;
    for(;i<words.length;i++){const word=words[i]!;if(word==='-C'){if(!words[++i])break;target=resolve(target,words[i]!);continue;}if(word.startsWith('-C')&&word.length>2){target=resolve(target,word.slice(2));continue;}if(word==='-c'||word==='--git-dir'||word==='--work-tree'){i++;continue;}if(word.startsWith('-'))continue;if(word==='push')results.push(target);break;}}
  return results;
}
export async function gitIdentity(cwd:string,signal:AbortSignal) {
  const child=Bun.spawn(['git','-c','core.fsmonitor=false','-C',cwd,'rev-parse','--show-toplevel','--abbrev-ref','HEAD'],{stdout:'pipe',stderr:'ignore',env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}});
  const abort=()=>child.kill();signal.addEventListener('abort',abort,{once:true});
  try {if(signal.aborted){child.kill();return null;}const output=await new Response(child.stdout).text();if(await child.exited!==0)return null;const [path,branch]=output.trim().split('\n');return path&&branch?{path:realpathSync(path),branch}:null;}finally{signal.removeEventListener('abort',abort);}
}
function entities(db:Database,kind:string,reviewId?:string):any[]{const rows=(reviewId?db.query('SELECT data FROM entities WHERE kind=? AND review_id=?').all(kind,reviewId):db.query('SELECT data FROM entities WHERE kind=?').all(kind)) as {data:string}[];return rows.map(row=>JSON.parse(row.data));}

const observedClaudeEvents = new Set(['UserPromptSubmit','SessionStart','PreToolUse','PostToolUse','PostToolUseFailure','PermissionRequest','PermissionDenied','Stop','StopFailure','SessionEnd']);

async function reportClaudeActivity(input:any,home:string,signal:AbortSignal) {
  if (!observedClaudeEvents.has(input?.hook_event_name) || typeof input.session_id !== 'string') return;
  const port = Number(process.env.PREFLIGHT_PORT || 4848);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return;
  const handoffId = input.hook_event_name === 'UserPromptSubmit' && typeof input.prompt === 'string'
    ? /(?:^|\n)Call preflight_claude_handoff with handoffId: ([a-f0-9-]{36}) to link this Claude Code session\./i.exec(input.prompt)?.[1]
    : undefined;
  const {agentToken} = JSON.parse(readFileSync(join(home,'credentials.json'),'utf8'));
  await fetch(`http://127.0.0.1:${port}/api/v1/agents/claude/activity`,{
    method:'POST',redirect:'error',signal,
    headers:{Authorization:`Bearer ${agentToken}`,'Content-Type':'application/json'},
    body:JSON.stringify({handoffId,sessionId:input.session_id,event:input.hook_event_name,model:input.model,
      toolId:input.tool_use_id,toolName:input.tool_name,localTerminal:process.env.PREFLIGHT_CLAUDE_HANDOFF_ONLY === '1'}),
  });
}

export async function runHook(event:string,input:any,home=defaultHome(),signal=AbortSignal.timeout(1400)) {
  if (event === 'claude-activity') { await reportClaudeActivity(input,home,signal); return {}; }
  if(input?.stop_hook_active||input?.preflight_hook_active)return {};
  const database=join(home,'preflight.sqlite');if(!existsSync(database))return {};
  let config:any={};try{config=JSON.parse(readFileSync(join(home,'config.json'),'utf8'));}catch{}
  const pushPolicy=config.hooks?.push||'ask';if(pushPolicy==='off'&&(event==='pre-tool'||event==='PreToolUse'))return {};
  const cwd=resolve(input.cwd||process.cwd()),isPreTool=['pre-tool','PreToolUse'].includes(event);
  const targets=isPreTool?pushDirectories(String(input.tool_input?.command||input.tool_input?.cmd||''),cwd):[cwd];if(!targets.length)return {};
  const db=new Database(database,{readonly:true});
  try {for(const target of targets){const identity=await gitIdentity(target,signal);if(!identity)continue;const review=entities(db,'review').find(r=>r.status==='open'&&r.repoPath===identity.path&&r.branch===identity.branch);if(!review)continue;
    if(isPreTool){const saved=JSON.parse(readFileSync(join(home,'credentials.json'),'utf8'));const response=await fetch(`http://127.0.0.1:${process.env.PREFLIGHT_PORT||4848}/api/v1/reviews/${encodeURIComponent(review.id)}/check`,{headers:{Authorization:`Bearer ${saved.agentToken}`},signal});if(!response.ok)return {};const result=await response.json() as any;if(result.ok&&result.status==='approved')continue;return {hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:pushPolicy==='deny'?'deny':'ask',permissionDecisionReason:`Preflight: committed content has no current approval (${result.reason}). Review ${review.id} before pushing.`}};}
    const acknowledgments=entities(db,'acknowledgment',review.id).filter(a=>a.authorKind==='agent'&&a.authorName===(process.env.PREFLIGHT_AGENT_NAME||'Preflight CLI')&&(a.sessionId||'default')===(input.session_id||process.env.PREFLIGHT_SESSION_ID||'default'));const delivered=new Set(acknowledgments.flatMap(a=>a.submissionIds));const pending=entities(db,'submission',review.id).filter(s=>s.authorKind==='human'&&!delivered.has(s.id));
    if(event==='stop'||event==='Stop'){const changes=pending.filter(s=>s.verdict==='request_changes');return changes.length?{decision:'block',reason:`Preflight has ${changes.length} unacknowledged request-changes review(s) for ${review.id}. Read get_feedback, address the feedback, then explicitly acknowledge the submission IDs. Do not invoke this stop hook recursively.`}:{};}
    const hookEventName=['session-start','SessionStart'].includes(event)?'SessionStart':'UserPromptSubmit';return {hookSpecificOutput:{hookEventName,additionalContext:`Preflight review ${review.id} tracks ${review.branch} (${review.scope}); ${pending.length} submitted feedback item(s) await acknowledgment. Use get_feedback to read them; drafts are private. Acknowledge using sessionId ${input.session_id||process.env.PREFLIGHT_SESSION_ID||'default'}.`}};
  }return {};}finally{db.close();}
}
export async function hookWithTimeout(event:string,input:any,home=defaultHome()) {
  const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
  try{return await Promise.race([runHook(event,input,home,controller.signal).catch(()=>({})),new Promise(resolve=>{timer=setTimeout(()=>{controller.abort();resolve({});},1400);})]);}finally{clearTimeout(timer);controller.abort();}
}
