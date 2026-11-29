import { PreflightError, type PreflightCore } from '@preflight/core';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { agentTasks, type AgentConnection, type AgentSettings, type AgentTask } from './agent-contract';
import { accessToken, chatgptModels, compatibleBaseUrl, disconnectCodexLogin, getCodexLoginStatus, startCodexLogin, testAgentConnection, type RuntimeConnection } from './agent-runtimes';
import { apiModels } from './agent-runtimes/api-models';

type Connection = Omit<AgentConnection,'hasKey'|'codexAuth'> & {apiKey?:string};

export function requireText(value:unknown, max:number, label:string) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0'))
    throw new PreflightError(`Enter ${label} (1 to ${max} characters).`);
  return value.trim();
}

export function agentTask(value:unknown): AgentTask {
  if (typeof value !== 'string' || !Object.hasOwn(agentTasks,value)) throw new PreflightError('Choose a supported agent task.');
  return value as AgentTask;
}

export class AgentSettingsStore {
  constructor(private core:PreflightCore) {}

  private get path() { return join(this.core.home,'agents','connections.json'); }

  private load(): Connection[] {
    try { return JSON.parse(readFileSync(this.path,'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  }

  private save(connections:Connection[]) {
    const path = this.path;
    mkdirSync(dirname(path),{recursive:true,mode:0o700});
    const temp = path + '.' + randomUUID();
    try {
      writeFileSync(temp,JSON.stringify(connections),{flag:'wx',mode:0o600});
      renameSync(temp,path);
    } finally { rmSync(temp,{force:true}); }
  }

  private publicConnection({apiKey,...data}:Connection):AgentConnection {
    return {...data,hasKey:!!apiKey,...(data.kind === 'codex' && {codexAuth:apiKey ? 'connected' : getCodexLoginStatus(this.core.home,data.id).state})};
  }

  runtime(id:string): Connection & RuntimeConnection {
    const connection = this.load().find(item => item.id === id);
    if (!connection) throw new PreflightError('Agent connection not found.',404);
    return connection;
  }

  get(id:string) { return this.publicConnection(this.runtime(id)); }

  settings(): AgentSettings {
    return {
      connections:this.load().map(connection => this.publicConnection(connection)),
      prompts:Object.fromEntries(Object.entries(agentTasks).map(([task,value]) => {
        const row = this.core.db.query("SELECT data FROM entities WHERE kind='agent-prompt' AND id=?").get(task) as {data:string}|null;
        return [task,{default:value.prompt,override:row ? JSON.parse(row.data).override : null}];
      })) as AgentSettings['prompts'],
    };
  }

  prompt(task:AgentTask, value:unknown) {
    const id = agentTask(task);
    const override = value === null || value === '' ? null : requireText(value,8000,'a prompt override');
    if (override === null) this.core.db.query("DELETE FROM entities WHERE kind='agent-prompt' AND id=?").run(id);
    else this.core.db.query("INSERT OR REPLACE INTO entities(kind,id,data) VALUES ('agent-prompt',?,?)").run(id,JSON.stringify({override}));
    return this.settings();
  }

  configure(input:Record<string,unknown>,id?:string) {
    const existing = id ? this.runtime(id) : undefined;
    const kind = input.kind;
    if (kind !== 'codex' && kind !== 'claude' && kind !== 'compatible') throw new PreflightError('Choose a supported provider.');
    if (existing && existing.kind !== kind) throw new PreflightError('Create a new connection to change its provider.');
    const name = requireText(input.name,80,'a connection name');
    const model = input.model ? requireText(input.model,150,'a model ID') : undefined;
    let baseUrl:string|undefined;
    if (kind === 'compatible') {
      try { baseUrl = compatibleBaseUrl(requireText(input.baseUrl,1000,'an API base URL')); }
      catch { throw new PreflightError('Use a complete HTTPS or loopback HTTP API base URL without embedded credentials.'); }
      if (!model) throw new PreflightError('Enter the model ID used by this endpoint.');
    }
    const previousKey = existing?.baseUrl === baseUrl ? existing?.apiKey : undefined;
    const apiKey = input.apiKey === undefined ? previousKey : input.apiKey === null || input.apiKey === '' ? undefined : requireText(input.apiKey,4000,'an API key');
    if (apiKey && /[\r\n]/.test(apiKey)) throw new PreflightError('An API key must fit on one line.');
    if (kind === 'claude' && !apiKey) throw new PreflightError('Enter an Anthropic API key.');
    const connection = {id:id ?? randomUUID(),kind,name,model,baseUrl,apiKey} satisfies Connection;
    const saved = this.load();
    if (!existing && saved.length >= 30) throw new PreflightError('Remove an unused connection before adding another.',409);
    this.save([...saved.filter(item => item.id !== id),connection]);
    return this.publicConnection(connection);
  }

  async remove(id:string) {
    const connection = this.runtime(id);
    this.save(this.load().filter(item => item.id !== id));
    if (connection.kind === 'codex') await disconnectCodexLogin(this.core.home,id);
    return {ok:true};
  }

  async login(id:string) {
    const connection = this.runtime(id);
    if (connection.kind !== 'codex' || connection.apiKey) throw new PreflightError('Choose a Codex connection without an API key to sign in.');
    try { return await startCodexLogin(this.core.home,id); }
    catch (error) { throw new PreflightError(error instanceof Error ? error.message : 'Could not start Codex sign-in.',422); }
  }

  async test(id:string,signal:AbortSignal) {
    const connection = this.runtime(id);
    try {
      const result = await testAgentConnection(connection,this.core.home,AbortSignal.any([signal,AbortSignal.timeout(60_000)]));
      const current = this.runtime(id);
      if (JSON.stringify(current) === JSON.stringify(connection))
        this.save(this.load().map(item => item.id === id ? {...item,toolCalling:result.toolCalling} : item));
      return result;
    } catch (error) {
      throw new PreflightError(error instanceof Error ? error.message : 'Connection test failed.',422);
    }
  }

  async models(id:string,signal:AbortSignal) {
    const connection = this.runtime(id);
    if (connection.kind !== 'codex' || connection.apiKey) throw new PreflightError('Choose a ChatGPT subscription connection.');
    try {
      const token = await accessToken(this.core.home,id);
      return {models:await chatgptModels(token,AbortSignal.any([signal,AbortSignal.timeout(12_000)]))};
    } catch (error) {
      throw new PreflightError(error instanceof Error ? error.message : 'Could not load ChatGPT models.',422);
    }
  }

  async discoverModels(input:Record<string,unknown>,signal:AbortSignal) {
    const kind = input.kind;
    if (kind !== 'codex' && kind !== 'claude' && kind !== 'compatible') throw new PreflightError('Choose a supported API provider.');
    const saved = typeof input.connectionId === 'string' ? this.runtime(input.connectionId) : undefined;
    let baseUrl:string|undefined;
    if (kind === 'compatible') {
      try { baseUrl = compatibleBaseUrl(requireText(input.baseUrl,1000,'an API base URL')); }
      catch { throw new PreflightError('Enter a complete HTTPS or loopback HTTP API base URL without embedded credentials.'); }
    }
    const previousKey = saved?.kind === kind && saved.baseUrl === baseUrl ? saved.apiKey : undefined;
    const apiKey = input.apiKey ? requireText(input.apiKey,4000,'an API key') : previousKey;
    if (apiKey && /[\r\n]/.test(apiKey)) throw new PreflightError('An API key must fit on one line.');
    if (!apiKey && kind !== 'compatible') throw new PreflightError('Enter an API key to load models.');
    try {
      return {models:await apiModels({kind,baseUrl,apiKey},AbortSignal.any([signal,AbortSignal.timeout(12_000)]))};
    } catch (error) {
      throw new PreflightError(error instanceof Error ? error.message : 'Could not load models.',422);
    }
  }
}
