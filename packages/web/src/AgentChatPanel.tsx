import { ShortcutHint } from "./shortcut-hints";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, ArrowUpRight, History, LoaderCircle, Plus, Square, X } from "lucide-react";
import { agentTasks, type AgentChat, type AgentConnection, type AgentSettings, type AgentTask } from "../../server/src/agent-contract";
import { request } from "./data-source";
import { HandoffModal } from "./HandoffPanel";
import { SummaryMarkdown } from "./SummaryMarkdown";
import { WorkspaceIcon } from "./WorkspaceIcon";
import { ClaudeHandoff } from "./ClaudeHandoff";
import { ProposalCard, ToolActivity } from "./ChatActivity";
import type { ReviewDetail } from "./types";
import "./agent.css";

const claudeCode = "__claude_code__";
const chatPath = (id: string) => "/agents/chats/" + encodeURIComponent(id);
const chatgptPlan = (connection: AgentConnection) => connection.kind === "codex" && !connection.hasKey;
export function AgentChatPanel({review, initialTask, onClose, onChangeReview, onOpenSettings}: {
  review: ReviewDetail; initialTask: AgentTask; onClose: () => void; onChangeReview: () => Promise<void>; onOpenSettings: () => void;
}) {
  const [settings, setSettings] = useState<AgentSettings>();
  const [chats, setChats] = useState<AgentChat[]>([]);
  const [activeId, setActiveId] = useState("");
  const [task, setTask] = useState(initialTask);
  const [connectionId, setConnectionId] = useState("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const [external, setExternal] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [narrow, setNarrow] = useState(() => matchMedia("(max-width: 1050px)").matches);
  const root = useRef<HTMLElement | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const actionLock = useRef(false);
  const pendingMessage = useRef<{chatId: string; id: string; text: string} | null>(null);
  const chat = chats.find(c => c.id === activeId);
  const currentTask = chat?.task ?? task;
  const readonly = review.status === "archived" || review.snapshot.id !== review.latestSnapshotId;
  const externalChat = chat?.connectionId === claudeCode;
  const selectedConnection = settings?.connections.find(c => c.id === (chat?.connectionId ?? connectionId));
  const needsSignIn = !!selectedConnection && chatgptPlan(selectedConnection) && selectedConnection.codexAuth !== "connected";
  const textOnly = selectedConnection?.toolCalling === false;
  const unsupportedTask = textOnly && currentTask !== "chat";
  const isRunning = chat?.status === "running";
  const Container = narrow ? "dialog" : "aside";
  const mounted = useRef(true);
  useEffect(() => {mounted.current = true; return () => { mounted.current = false; };}, []);
  useEffect(() => {
    const media = matchMedia("(max-width: 1050px)");
    const update = () => setNarrow(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useLayoutEffect(() => {
    const el = root.current;
    if (el instanceof HTMLDialogElement && !el.open) el.showModal();
    closeButton.current?.focus({preventScroll:true});
    return () => { if (el instanceof HTMLDialogElement && el.open) el.close(); };
  }, [narrow]);
  useEffect(() => {
    let active = true;
    setError(""); setLoading(true);
    const query = new URLSearchParams({reviewId: review.id, snapshotId: review.snapshot.id});
    Promise.all([request<AgentSettings>("/agents"), request<AgentChat[]>("/agents/chats?" + query)]).then(([config, saved]) => {
      if (!active) return;
      setSettings(config); setChats(saved);
      setConnectionId(config.connections.find(c => !chatgptPlan(c) || c.codexAuth === "connected")?.id ?? config.connections[0]?.id ?? claudeCode);
      const previous = initialTask === "chat" ? saved[0] : saved.find(c => c.task === initialTask);
      setActiveId(previous?.id || "");
      setDraft(!previous && initialTask !== "chat" ? config.prompts[initialTask].override ?? config.prompts[initialTask].default : "");
    }).catch(e => { if (active) setError(e.message); }).finally(() => {if (active) setLoading(false);});
    return () => { active = false; };
  }, [review.id, review.snapshot.id, initialTask, reload]);
  function updateChat(next: AgentChat) {
    if (!mounted.current || next.reviewId !== review.id || next.snapshotId !== review.snapshot.id) return;
    setChats(previous => {
      const old = previous.find(item => item.id === next.id);
      if (old && old.updatedAt > next.updatedAt) return previous;
      return [next, ...previous.filter(item => item.id !== next.id)];
    });
  }
  useEffect(() => {
    setReconnecting(false);
    if (!activeId) return;
    let active = true;
    const stream = new EventSource("/api/v1" + chatPath(activeId) + "/events");
    stream.addEventListener("chat", event => {
      if (!active) return;
      try {
        const next: AgentChat = JSON.parse((event as MessageEvent<string>).data);
        if (next.id === activeId) updateChat(next);
      } catch { setError("Could not read the chat update."); }
    });
    stream.onopen = () => { if (active) setReconnecting(false); };
    stream.onerror = () => { if (active) setReconnecting(true); };
    return () => { active = false; stream.close(); };
  }, [activeId]);
  useLayoutEffect(() => {
    if (following.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [chat, activeId]);
  function chooseTask(next: AgentTask) {
    setTask(next); setDraft(next === "chat" ? "" : settings?.prompts[next].override ?? settings?.prompts[next].default ?? "");
  }
  function selectChat(id: string) {
    setActiveId(id); setHistory(false); setDraft(""); setError(""); pendingMessage.current = null; following.current = true;
    if (!id) chooseTask(initialTask);
  }
  async function act(fn: () => Promise<void>) {
    if (actionLock.current) return;
    actionLock.current = true; setBusy(true); setError("");
    try { await fn(); } catch (e) { if (mounted.current) setError((e as Error).message); }
    finally { actionLock.current = false; if (mounted.current) setBusy(false); }
  }
  async function send() {
    const text = draft.trim();
    if ((!text && (chat || connectionId !== claudeCode)) || !settings || isRunning || unsupportedTask || needsSignIn) return;
    await act(async () => {
      const target = chat ?? await request<AgentChat>("/agents/chats", "POST", {
        reviewId: review.id, snapshotId: review.snapshot.id, task, connectionId, ...(connectionId === claudeCode && text ? {handoffPrompt: text} : {}),
      });
      updateChat(target); setActiveId(target.id); following.current = true;
      if (target.connectionId === claudeCode) return;
      if (!pendingMessage.current || pendingMessage.current.chatId !== target.id || pendingMessage.current.text !== text) {
        pendingMessage.current = {chatId:target.id, id:crypto.randomUUID(), text};
      }
      const result = await request<AgentChat>(chatPath(target.id) + "/messages", "POST", {id:pendingMessage.current.id, text});
      updateChat(result); setDraft(""); pendingMessage.current = null;
    });
  }
  const chooseExternal = !chat && connectionId === claudeCode;
  return <Container ref={el => {root.current = el;}} id="review-agent" className="review-agent" aria-labelledby="review-agent-title"
    onKeyDown={event => {
      if (!external) event.stopPropagation();
      if (event.key === "Escape" && !external && !narrow) {event.preventDefault(); onClose();}
    }} onCancel={event => {event.preventDefault(); if (external) {setExternal(false); opener.current?.focus();} else onClose();}}
    onClick={event => {
      if (narrow && event.target === event.currentTarget) {
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
      }
    }}>
    <header className="agent-pane-heading"><WorkspaceIcon name="ask-agent"/><h2 id="review-agent-title">Ask agent</h2>
      {chats.length > 0 && <><button className="icon-button" aria-label="Chat history" title="Chat history" aria-expanded={history} disabled={busy} onClick={() => setHistory(!history)}><History size={16}/></button>
      <button className="icon-button" aria-label="New agent chat" title="New chat" disabled={busy} onClick={() => selectChat("")}><Plus size={16}/></button></>}
      <button ref={closeButton} className="icon-button" aria-label="Close agent chat" onClick={onClose}><X size={16}/></button>
    </header>
    {history && <div className="agent-history" aria-label="Saved chats">{chats.map(item => <button key={item.id} className="button small" onClick={() => selectChat(item.id)}>
      <strong>{item.messages.find(m => m.role === "user")?.text || agentTasks[item.task].label}</strong>
      <small>{item.connectionName} · {new Date(item.updatedAt).toLocaleString()}</small>
    </button>)}</div>}
    <div className="agent-scroll" ref={log} onScroll={event => {
      const el = event.currentTarget; following.current = el.scrollHeight - el.clientHeight - el.scrollTop < 48;
    }}>
      {loading && <p className="muted" role="status">Opening chat…</p>}
      {settings && !chat && <div className="agent-setup">
        <label className="settings-field">Task<select aria-label="Agent task" value={task} onChange={e => chooseTask(e.target.value as AgentTask)}>
          {Object.entries(agentTasks).map(([id, t]) => <option key={id} value={id}
            disabled={(textOnly && id !== "chat") || (readonly && id !== "chat" && id !== "review")}>{t.label}</option>)}
        </select></label>
        <label className="settings-field">Connection<select value={connectionId} onChange={e => setConnectionId(e.target.value)}>
          <optgroup label="Subscription">
            {settings.connections.filter(chatgptPlan).map(c => <option key={c.id} value={c.id}>
              {c.name}{c.codexAuth !== "connected" ? " · Sign-in required" : c.model ? " · " + c.model : ""}
            </option>)}
            <option value={claudeCode}>Claude Code</option>
          </optgroup>
          {settings.connections.some(c => !chatgptPlan(c)) && <optgroup label="API">
            {settings.connections.filter(c => !chatgptPlan(c)).map(c => <option key={c.id} value={c.id}>{c.name}{c.model ? " · " + c.model : ""}</option>)}
          </optgroup>}
        </select></label>
        <button className="text-button" onClick={onOpenSettings}>Agent settings <ArrowUpRight size={13}/></button>
        {chooseExternal && <p className="muted">Use your Claude Code subscription in a linked session.</p>}
      </div>}
      {needsSignIn && <p className="muted">Continue with ChatGPT in {chat ? <button className="text-button" onClick={onOpenSettings}>Agent settings</button> : "Agent settings"} to use this subscription.</p>}
      {textOnly && <p className="muted">{unsupportedTask ? "This connection supports text only. Choose Chat about this review or another connection." : "Text-only connection · Summary and file list"}</p>}
      {readonly && <p className="muted">Read-only snapshot</p>}
      {chat && <div className="agent-chat-context"><strong>{agentTasks[chat.task].label}</strong><span>{chat.connectionName}{externalChat && chat.model && " · " + chat.model}</span></div>}
      {chat?.messages.map(m => <article key={m.id} className={'agent-message ' + m.role}>
        <header><strong>{m.role === "assistant" ? "Agent" : "You"}</strong>{m.role === "assistant" && <small>{m.model || chat.model || chat.connectionName}</small>}</header>
        {m.text && <SummaryMarkdown text={m.text} />}<ToolActivity calls={m.toolCalls}/>
      </article>)}
      {externalChat && chat && <ClaudeHandoff key={chat.id} chat={chat} review={review} prompt={chat.messages.find(m => m.role === "user")?.text || draft.trim() || settings?.prompts[currentTask].override || settings?.prompts[currentTask].default || agentTasks[currentTask].prompt}/>}
      <ToolActivity calls={chat?.activity}/>
      {chat?.proposals.map(p => <ProposalCard key={p.id} proposal={p} busy={busy} readonly={readonly} decide={approve => void act(async () => {
        updateChat(await request<AgentChat>(chatPath(chat.id) + "/proposals/" + encodeURIComponent(p.id), "POST", {approve}));
        if (approve) await onChangeReview();
      })}/>)}
      {isRunning && <p className="agent-status" role="status"><LoaderCircle size={13} className="spin"/>{externalChat ? "Working in Claude Code…" : "Agent is working…"}</p>}
      {chat && (chat.status === "stopped" || chat.status === "interrupted" || chat.status === "failed") && <p className="agent-status" role="status">{chat.error || (chat.status === "failed" ? "Agent run failed." : chat.status === "interrupted" ? "Agent run interrupted." : "Agent stopped.")}</p>}
    </div>
    {reconnecting && <p className="agent-notice" role="status">Reconnecting to chat…</p>}
    {error && <div className="agent-notice" role="alert">{error} {!settings && !loading && <button className="text-button" onClick={() => setReload(reload + 1)}>Retry</button>}</div>}
    {!externalChat && settings && <form className="agent-composer" onSubmit={event => {event.preventDefault(); void send();}}>
      <textarea aria-label="Message agent" rows={3} placeholder={chooseExternal ? "What should Claude Code help with?" : "Ask about this review…"}
        value={draft} disabled={busy} onChange={event => setDraft(event.target.value)} onKeyDown={event => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !isRunning) {event.preventDefault(); event.currentTarget.form?.requestSubmit();}
        }}/>
      <div className="agent-composer-actions">
        {isRunning && chat ? <button className="button small" disabled={busy} type="button" onClick={() => void act(async () => {updateChat(await request<AgentChat>(chatPath(chat.id) + "/stop", "POST"));})}><Square size={12}/>Stop</button> :
          <button className="button primary small" data-shortcut="composer" aria-keyshortcuts="Meta+Enter Control+Enter" disabled={busy || needsSignIn || unsupportedTask || (!chooseExternal && !draft.trim()) || (!chat && !connectionId)}>
            {chooseExternal ? <><ArrowUpRight size={14}/>Prepare handoff</> : <><ArrowUp size={14}/>Send</>}<ShortcutHint/></button>}
      </div>
    </form>}
    <footer className="agent-footer"><button className="text-button" ref={opener} onClick={() => setExternal(true)}>
      <ArrowUpRight size={14}/>Open in another app</button></footer>
    {external && <HandoffModal review={review} mode="local" initialIntent={readonly ? "chat" : currentTask}
      onClose={() => {setExternal(false); requestAnimationFrame(() => opener.current?.focus());}}/>}
  </Container>;
}
