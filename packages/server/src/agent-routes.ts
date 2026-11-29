import type { PreflightCore } from '@preflight/core';
import { AgentChats } from './agent-chats';
import { AgentSettingsStore, agentTask } from './agent-settings';
import { runAgent } from './agent-runtimes';

export function createAgentRoutes(core:PreflightCore, runner?:typeof runAgent) {
  const settings = new AgentSettingsStore(core);
  const chats = new AgentChats(core,settings,runner);
  const json = (value:unknown,status = 200) => Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  const missing = () => json({error:'Not found'},404);

  async function route(req:Request,path:string[],url:URL,input:Record<string,unknown>,role:'human'|'agent',signal:AbortSignal) {
    const [resource,id,action,param] = path;
    const method = req.method;
    if (resource === 'claude') {
      if (role !== 'agent' || method !== 'POST') return json({error:'Claude tools require the local agent credential.'},403);
      if (!id || path.length !== 2) return missing();
      return json(id === 'activity' ? chats.externalActivity(input) : await chats.externalAction(id,input));
    }
    if (role !== 'human') return json({error:'Agent chat and settings require the local workspace owner.'},403);
    if (!resource && method === 'GET') return json(settings.settings());
    if (resource === 'models' && !id && method === 'POST') return json(await settings.discoverModels(input,signal));
    if (resource === 'prompts' && !id && method === 'PUT') return json(settings.prompt(agentTask(input.task),input.override));
    if (resource === 'connections') {
      if (!id && method === 'POST') return json(settings.configure(input),201);
      if (id && !action) {
        if (method === 'GET') return json(settings.get(id));
        if (method === 'PUT') return json(settings.configure(input,id));
        if (method === 'DELETE') return json(await settings.remove(id));
      }
      if (id && !param && method === 'POST') {
        if (action === 'test') return json(await settings.test(id,signal));
        if (action === 'login') return json(await settings.login(id));
      }
      if (id && action === 'models' && !param && method === 'GET') return json(await settings.models(id,signal));
    }
    if (resource !== 'chats') return missing();
    if (!id) {
      if (method === 'GET') return json(chats.list(url.searchParams.get('reviewId') ?? '',url.searchParams.get('snapshotId') ?? ''));
      if (method === 'POST') return json(chats.create(input),201);
      return missing();
    }
    if (!action && method === 'GET') return json(chats.get(id));
    if (action === 'events' && !param && method === 'GET') return chatEvents(id,signal);
    if (method !== 'POST') return missing();
    if (action === 'messages' && !param) return json(chats.send(id,input),202);
    if (action === 'stop' && !param) return json(await chats.stop(id));
    if (action === 'resume' && !param) return json(await chats.resumeExternal(id));
    if (action === 'proposals' && param && path.length === 4) return json(await chats.confirm(id,param,input.approve,signal));
    return missing();
  }

  function chatEvents(id:string,signal:AbortSignal) {
    chats.get(id);
    let timer:ReturnType<typeof setInterval>|undefined;
    let dispose = () => {};
    let last = '', lastWrite = 0;
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        dispose = () => { clearInterval(timer); signal.removeEventListener('abort',close); };
        const close = () => { dispose(); try { controller.close(); } catch {} };
        if (signal.aborted) { close(); return; }
        const publish = () => {
          if ((controller.desiredSize ?? 0) <= 0) return;
          try {
            const data = JSON.stringify(chats.get(id));
            const now = Date.now();
            if (data !== last) { controller.enqueue(encoder.encode(`event: chat\ndata: ${data}\n\n`)); last = data; lastWrite = now; }
            else if (now - lastWrite > 15000) { controller.enqueue(encoder.encode(': heartbeat\n\n')); lastWrite = now; }
          } catch { close(); }
        };
        signal.addEventListener('abort',close,{once:true});
        timer = setInterval(publish,175);
        publish();
      },
      cancel() { dispose(); },
    });
    return new Response(stream,{headers:{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  }

  return {route,chats};
}
