import { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, KeyRound, Layers, MessageCircle, Plus, Server, Sparkles, Terminal, type LucideIcon } from "lucide-react";
import { agentTasks, type AgentConnection, type AgentConnectionKind, type AgentSettings, type AgentTask } from "../../server/src/agent-contract";
import { request } from "./data-source";
import "./agent.css";

type ConnectionRoute = "codex-chatgpt" | "claude-code" | AgentConnectionKind;

const routes: Record<ConnectionRoute, {label: string; icon: LucideIcon}> = {
  "codex-chatgpt": {label: "ChatGPT", icon: MessageCircle},
  "claude-code": {label: "Claude Code", icon: Terminal},
  codex: {label: "Codex API", icon: Terminal},
  claude: {label: "Claude API", icon: Sparkles},
  compatible: {label: "OpenAI-compatible", icon: Server},
};

function savedRoute(connection: AgentConnection): ConnectionRoute {
  return connection.kind === "codex" && !connection.hasKey ? "codex-chatgpt" : connection.kind;
}

function Choice({name, label, icon: Icon, selected, onSelect}: {
  name: string; label: string; icon: LucideIcon; selected: boolean; onSelect: () => void;
}) {
  return <label className="agent-route-choice">
    <input type="radio" name={name} checked={selected} onChange={onSelect} />
    <Icon size={16} aria-hidden="true" /><span>{label}</span>
  </label>;
}

function ConnectionForm({ connection, onSaved, onCancel }: {
  connection?: AgentConnection;
  onSaved: () => Promise<void>;
  onCancel: () => void;
}) {
  const group = useId();
  const [route, setRoute] = useState<ConnectionRoute>(connection ? savedRoute(connection) : "codex-chatgpt");
  const subscription = route === "codex-chatgpt" || route === "claude-code";
  const kind = subscription ? "codex" : route;
  const options: ConnectionRoute[] = subscription ? ["codex-chatgpt", "claude-code"] : ["codex", "claude", "compatible"];
  const [name, setName] = useState(connection?.name ?? "");
  const [model, setModel] = useState(connection?.model ?? "");
  const [url, setUrl] = useState(connection?.baseUrl ?? "");
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [models, setModels] = useState<{id: string; name: string}[]>([]);
  const [modelStatus, setModelStatus] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);
  const discovery = useRef(0);
  const accountId = route === "codex-chatgpt" && connection?.codexAuth === "connected" ? connection.id : undefined;
  useEffect(() => {
    if (!accountId) return;
    let active = true;
    setModelStatus("Loading models…");
    void request<{models: {id: string; name: string}[]}>("/agents/connections/" + encodeURIComponent(accountId) + "/models")
      .then(result => {
        if (!active) return;
        setModels(result.models);
        setModelStatus(result.models.length ? "" : "No models are available on this ChatGPT plan.");
      }).catch((e: Error) => { if (active) setModelStatus(e.message); });
    return () => { active = false; };
  }, [accountId]);
  function clearModels() {
    discovery.current++;
    setModels([]); setModelStatus(""); setLoadingModels(false);
  }
  function selectRoute(next: ConnectionRoute) {
    setRoute(next); setKey(""); setUrl(""); setModel(""); setError("");
    clearModels();
  }
  async function loadModels() {
    const version = ++discovery.current;
    setLoadingModels(true); setModelStatus("");
    try {
      const result = await request<{models: {id: string; name: string}[]}>("/agents/models", "POST", {
        kind, baseUrl: url.trim(), apiKey: key.trim() || undefined, connectionId: connection?.id,
      });
      if (version !== discovery.current) return;
      setModels(result.models);
      if (!result.models.length) setModelStatus("The provider listed no models. You can enter a model ID manually.");
    } catch (e) {
      if (version === discovery.current) setModelStatus((e as Error).message);
    } finally {
      if (version === discovery.current) setLoadingModels(false);
    }
  }
  return <form className="agent-connection-form" onSubmit={async event => {
    event.preventDefault();
    if (saving || route === "claude-code") return;
    setError(""); setSaving(true);
    try {
      const path = connection ? "/agents/connections/" + encodeURIComponent(connection.id) : "/agents/connections";
      await request(path, connection ? "PUT" : "POST", {
        kind, name: name.trim() || routes[route].label, model: model.trim() || undefined,
        ...(kind === "compatible" ? {baseUrl: url.trim()} : {}),
        ...(key.trim() ? {apiKey: key.trim()} : {}),
      });
      setKey("");
      await onSaved();
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  }}>
    {connection ? <strong>{routes[route].label}</strong> : <>
      <fieldset className="agent-route-options"><legend>Connection type</legend>
        <Choice name={group + "-type"} label="Subscription" icon={Layers} selected={subscription} onSelect={() => selectRoute("codex-chatgpt")} />
        <Choice name={group + "-type"} label="API" icon={KeyRound} selected={!subscription} onSelect={() => selectRoute("codex")} />
      </fieldset>
      <fieldset className="agent-route-options"><legend>Provider</legend>
        {options.map(option => <Choice key={option} name={group + "-route"} {...routes[option]}
          selected={route === option} onSelect={() => selectRoute(option)} />)}
      </fieldset>
    </>}
    {route === "claude-code" ? <div className="agent-claude-guide">
      <p className="muted">Use your Claude subscription in a linked Claude Code session.</p>
      <ol>
        <li>Open a review and choose <b>Ask agent → Claude Code → Prepare handoff</b>.</li>
        <li>{window.__PREFLIGHT_TERMINAL__
          ? <>Choose <b>Open Claude terminal</b>. Sign in if prompted, then send the prepared prompt. The Preflight plugin loads automatically.</>
          : <>Choose <b>Open in Claude Code</b>. Send the prepared prompt from a signed-in Claude Desktop Code session with the Preflight plugin enabled.</>}</li>
      </ol>
      <p className="muted">Choose a model inside Claude Code with <code>/model</code>.</p>
      <button type="button" className="button small" onClick={onCancel}>Done</button>
    </div> : <>
    {route === "codex-chatgpt" && !connection && <p className="muted">Save this connection, then choose <b>Continue with ChatGPT</b> to sign in with ChatGPT.</p>}
    <label className="settings-field">Connection name
      <input value={name} maxLength={80} placeholder={routes[route].label} onChange={e => setName(e.target.value)} />
    </label>
    {kind === "compatible" && <label className="settings-field">Base URL
      <input required type="url" autoComplete="off" spellCheck={false} placeholder="http://localhost:11434/v1" value={url} onChange={e => {setUrl(e.target.value); clearModels();}} />
    </label>}
    {route === "codex-chatgpt" && connection ? <label className="settings-field">Model
      <select value={model} onChange={e => setModel(e.target.value)} aria-describedby={modelStatus ? group + "-model-hint" : undefined}>
        <option value="">Automatic</option>
        {model && !models.some(option => option.id === model) && <option value={model}>{model}</option>}
        {models.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
      {modelStatus && <small id={group + "-model-hint"} className="muted" role="status">{modelStatus}</small>}
    </label> : route !== "codex-chatgpt" && <label className="settings-field">Model
      <input required={kind === "compatible"} autoComplete="off" spellCheck={false} placeholder={kind === "compatible" ? "Model ID" : "Provider default"}
        value={model} onChange={e => setModel(e.target.value)} />
    </label>}
    {!subscription && <label className="settings-field">API key{kind === "compatible" && " (optional)"}
      <input type="password" autoComplete="new-password" required={kind !== "compatible" && !connection?.hasKey} spellCheck={false}
        placeholder={connection?.hasKey && (kind !== "compatible" || url.trim() === connection.baseUrl) ? "Leave blank to keep the saved key" : undefined} value={key} onChange={e => {setKey(e.target.value); clearModels();}} />
    </label>}
    {!subscription && <div className="agent-model-picker">
      <button type="button" className="button small" disabled={loadingModels || (kind === "compatible" ? !url.trim() : !key.trim() && !connection?.hasKey)}
        onClick={() => void loadModels()}>{loadingModels ? "Loading models…" : "Load models"}</button>
      {models.length > 0 && <label className="settings-field">Available models
        <select value={models.some(option => option.id === model) ? model : ""} onChange={e => { if (e.target.value) setModel(e.target.value); }}>
          <option value="">Choose from provider catalog</option>
          {models.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select>
      </label>}
      {modelStatus && <small className="muted" role="status">{modelStatus}</small>}
    </div>}
    {error && <p role="alert">{error}</p>}
    <div className="connection-actions"><button className="button primary" disabled={saving}>Save connection</button>
      <button type="button" className="button" onClick={onCancel} disabled={saving}>Cancel</button></div></>}
  </form>;
}

function ConnectionRow({ connection, reload }: {connection: AgentConnection; reload: () => Promise<void>}) {
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loginUrl, setLoginUrl] = useState("");
  const [auth, setAuth] = useState(connection.codexAuth);
  const path = "/agents/connections/" + encodeURIComponent(connection.id);
  const route = savedRoute(connection);
  const Icon = routes[route].icon;
  const subscription = route === "codex-chatgpt";
  useEffect(() => setAuth(connection.codexAuth), [connection.codexAuth]);
  useEffect(() => {
    if (connection.kind !== "codex") return;
    let active = true;
    async function check() {
      try {
        const result = await request<AgentConnection>(path);
        if (active) {
          setAuth(result.codexAuth);
          if (result.codexAuth === "connected" || result.codexAuth === "failed") setLoginUrl("");
        }
      } catch { /* Manual connection testing also reports service errors. */ }
    }
    void check();
    window.addEventListener("focus", check);
    const timer = auth === "pending" || loginUrl ? window.setInterval(check, 2500) : undefined;
    return () => { active = false; window.removeEventListener("focus", check); clearInterval(timer); };
  }, [connection.kind, path, loginUrl, auth]);
  async function act(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(""); setMessage("");
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  if (edit) return <ConnectionForm connection={{...connection, codexAuth: auth}} onSaved={async () => { await reload(); setEdit(false); }} onCancel={() => setEdit(false)} />;
  return <article className="agent-connection">
    <div className="agent-connection-heading"><Icon size={16} aria-hidden="true" /><strong>{connection.name}</strong>
      <span className="muted">{subscription ? (connection.name === "ChatGPT" ? "Subscription" : "ChatGPT subscription") : connection.name === routes[route].label ? "API" : routes[route].label}{connection.model && " · " + connection.model}</span></div>
    {connection.kind === "codex" && <p className="muted">{
      auth === "connected" ? (connection.hasKey ? "API key configured" : "Signed in to ChatGPT") : auth === "pending" ? "Waiting for sign-in" : auth === "failed" ? "Sign-in failed" : "Signed out of ChatGPT"
    }</p>}
    {typeof connection.toolCalling === "boolean" && <p className="muted">{connection.toolCalling ? "Tool calling supported" : "Text responses only"}</p>}
    <div className="connection-actions">
      {subscription && (auth !== "connected" || error.includes("Reconnect with ChatGPT")) && (loginUrl ? <a className="button small" target="_blank" rel="noreferrer" href={loginUrl}>
        Continue sign-in <ArrowUpRight size={13} /></a> : <button className="button small" disabled={busy} onClick={() => void act(async () => {
        const result = await request<{url:string}>(path + "/login", "POST");
        const url = new URL(result.url);
        if (url.origin !== "https://auth.openai.com") throw new Error("ChatGPT returned an invalid sign-in link.");
        setLoginUrl(url.href); setAuth("pending");
      })}>Continue with ChatGPT</button>)}
      <button className="button small" disabled={busy || (subscription && auth !== "connected")} onClick={() => void act(async () => {
        const result = await request<{message:string;toolCalling?:boolean}>(path + "/test", "POST");
        setMessage(result.message || "Connection tested."); await reload();
      })}>Test connection</button>
      <button className="text-button" disabled={busy} onClick={() => setEdit(true)}>Edit</button>
      {!remove && <button className="text-button" disabled={busy} onClick={() => setRemove(true)}>Remove</button>}
    </div>
    {remove && <div className="connection-actions"><span>Remove this connection?</span>
      <button className="button small" disabled={busy} onClick={() => void act(async () => { await request(path, "DELETE"); await reload(); })}>Remove connection</button>
      <button className="text-button" disabled={busy} onClick={() => setRemove(false)}>Cancel</button></div>}
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}
      {error.includes("ChatGPT plan usage limit") && <> <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer">View ChatGPT usage</a></>}
    </p>}
  </article>;
}

function PromptSetting({task, prompt, onSaved}: {task: AgentTask; prompt: AgentSettings["prompts"][AgentTask]; onSaved: (next: AgentSettings) => void}) {
  const [value, setValue] = useState(prompt.override ?? prompt.default);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState("");
  useEffect(() => setValue(prompt.override ?? prompt.default), [prompt.override, prompt.default]);
  async function save(override: string | null) {
    setBusy(true); setError(""); setSaved("");
    try {
      const next = await request<AgentSettings>("/agents/prompts", "PUT", { task, override });
      onSaved(next); setValue(next.prompts[task].override ?? next.prompts[task].default);
      setSaved(override === null ? "Default restored." : "Prompt saved.");
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <details className="agent-prompt"><summary>{agentTasks[task].label}<ChevronDown size={14}/></summary>
    {prompt.override && <details className="agent-default-prompt"><summary>View default prompt</summary><p>{prompt.default}</p></details>}
    <textarea maxLength={8000} aria-label={agentTasks[task].label + " prompt"} rows={4} value={value} onChange={e => {setValue(e.target.value); setSaved("");}} />
    <div className="connection-actions"><button className="button small" disabled={busy || !value.trim() || value === (prompt.override ?? prompt.default)} onClick={() => void save(value.trim())}>Save prompt</button>
      <button className="text-button" disabled={busy || (!prompt.override && value === prompt.default)} onClick={() => void save(null)}>Reset to default</button></div>
    {error && <p role="alert">{error}</p>}{saved && <p role="status">{saved}</p>}
  </details>;
}

export function AgentSettingsSection() {
  const [settings, setSettings] = useState<AgentSettings>();
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  async function reload() { setSettings(await request<AgentSettings>("/agents")); setError(""); }
  useEffect(() => { void reload().catch(e => setError(e.message)); }, []);
  return <section id="agent-settings" className="settings-section" aria-labelledby="agent-settings-title">
    <h2 id="agent-settings-title">Agents</h2>
    {error && <p role="alert">{error} <button className="text-button" onClick={() => void reload().catch(e => setError(e.message))}>Retry</button></p>}
    {settings && <>
      <h3>Connections</h3>
      {settings.connections.map(c => <ConnectionRow key={c.id} connection={c} reload={reload} />)}
      {adding ? <ConnectionForm onCancel={() => setAdding(false)} onSaved={async () => {await reload(); setAdding(false);}} /> :
        <button className="button small" onClick={() => setAdding(true)}><Plus size={14} />Add agent connection</button>}
      <h3>Task prompts</h3>
      <div>{(Object.keys(agentTasks) as AgentTask[]).map(task => <PromptSetting key={task} task={task}
        prompt={settings.prompts[task]} onSaved={setSettings} />)}</div>
    </>}
  </section>;
}
