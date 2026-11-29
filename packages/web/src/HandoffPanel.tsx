import { request } from "./data-source";
import type { AgentSettings } from "../../server/src/agent-contract";
import type { ReviewFocus, ReviewSettings } from "../../core/src/review-focus";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Check, Copy, X } from "lucide-react";
import { WorkspaceIcon } from "./WorkspaceIcon";
import { useModalFocus } from "./components";
import { handoffContext, handoffLink, handoffTargets, handoffIntents, type HandoffTarget, type HandoffIntent, type HandoffReview } from "./handoff";
import type { WorkspaceContext } from "./types";
import "./handoff.css";

export function HandoffButton({ review, mode, initialIntent = "review", label = "Ask agent", prepare = false, onPrepared }: {
  review: HandoffReview; mode: WorkspaceContext["mode"]; initialIntent?: HandoffIntent; label?: string; prepare?: boolean; onPrepared?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); requestAnimationFrame(() => trigger.current?.focus()); };
  useEffect(() => setOpen(false), [review.id]);
  useEffect(() => {
    if (prepare) {
      setOpen(true);
      onPrepared?.();
    }
  }, [prepare, onPrepared]);
  return <>
    <button ref={trigger} className="button small handoff-trigger" onClick={() => setOpen(true)} aria-haspopup="dialog">
      <WorkspaceIcon name="ask-agent" size={16} /> {label}
    </button>
    {open && <HandoffModal review={review} mode={mode} initialIntent={initialIntent} onClose={close} />}
  </>;
}

export function HandoffModal({ review, mode, initialIntent, onClose }: { review: HandoffReview; mode: WorkspaceContext["mode"]; initialIntent: HandoffIntent; onClose: () => void }) {
  const container = useRef<HTMLElement>(null);
  const contextField = useRef<HTMLTextAreaElement>(null);
  useModalFocus(container, onClose);
  const [target, setTarget] = useState<HandoffTarget>("codex");
  const [intent, setIntent] = useState<HandoffIntent>(initialIntent);
  const [focus, setFocus] = useState<ReviewFocus>();
  const [prompts, setPrompts] = useState<AgentSettings["prompts"]>();
  useEffect(() => {
    if (mode !== "local") return;
    let current = true;
    request<AgentSettings>("/agents").then(settings => { if (current) setPrompts(settings.prompts); }).catch(() => {});
    request<ReviewSettings>("/review-preferences")
      .then(settings => { if (current) setFocus(settings.reviewFocus); })
      .catch(() => { if (current) setFocus("balanced"); });
    return () => { current = false; };
  }, [mode]);
  const [drafts, setDrafts] = useState<Partial<Record<HandoffIntent, string>>>({});
  const defaultText = useMemo(() => handoffContext(review, mode, location.origin, intent, focus, prompts?.[intent]?.override), [review, mode, intent, focus, prompts]);
  const text = mode === "local" && !focus ? "" : drafts[intent] ?? defaultText;
  const [copied, setCopied] = useState(false);
  const [opened, setOpened] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const app = handoffTargets[target];
  const link = useMemo(() => handoffLink(target, text, review, mode), [target, text, review, mode]);
  const count = review.threads.filter(thread => thread.state === "submitted" && !thread.resolved).length;
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setCopyError(false); }
    catch { setCopyError(true); contextField.current?.focus(); contextField.current?.select(); }
  };
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={container} role="dialog" aria-modal="true" aria-labelledby="handoff-title" className="modal handoff-modal">
      <div className="modal-heading"><h2 id="handoff-title">Continue in your coding tool</h2><button className="icon-button" onClick={onClose} aria-label="Close handoff"><X size={18} /></button></div>
      <p className="muted">Open a draft with this review context. You decide when to send it.</p>
      <div className="handoff-options">
        <label>Task<select autoFocus aria-label="Agent task" value={intent} onChange={event => { setIntent(event.target.value as HandoffIntent); setOpened(false); setCopied(false); }}>{Object.entries(handoffIntents).filter(([id]) => id !== "walkthrough" || !!review.source).map(([id, label]) => <option key={id} value={id} disabled={(id === "summary" || id === "comment" || id === "walkthrough") && (review.snapshot.id !== review.latestSnapshotId || review.status === "archived")}>{label}</option>)}</select></label>
        <label>Open in<select aria-label="Coding tool" value={target} onChange={event => { setTarget(event.target.value as HandoffTarget); setOpened(false); }}>{Object.entries(handoffTargets).map(([id, tool]) => <option key={id} value={id}>{tool.name}</option>)}</select></label>
      </div>
      <div className="handoff-context-heading"><label htmlFor="handoff-context">Context</label><span>{count} open submitted {count === 1 ? "thread" : "threads"}</span></div>
      <textarea ref={contextField} id="handoff-context" readOnly={mode === "local" && !focus} value={text} spellCheck={false} onChange={event => { setDrafts(previous => ({ ...previous, [intent]: event.target.value })); setCopied(false); setOpened(false); }} />
      <p className="handoff-hint">Draft comments stay in Preflight. {review.source ? "The saved diff is available through Preflight MCP." : target === "cursor" ? "Cursor opens in its active window; confirm the repository there." : mode === "hosted" ? "Choose the matching local repository in the app." : "Your repository path is included."}</p>
      {link.tooLong && <p className="handoff-warning" role="status">This context is too long for an app link. Shorten it above or copy it into {app.name}.</p>}
      {copyError && <p className="handoff-warning" role="status">Clipboard access is unavailable. The context is selected so you can copy it manually.</p>}
      {opened && <p className="handoff-hint" role="status">Opening {app.name}… If it didn’t open, check that the app is installed and allow your browser to open it. You can also copy the context.</p>}
      <footer>
        <button className="button" onClick={() => void copy()} disabled={!text.trim()}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? "Copied" : "Copy context"}</button>
        {link.tooLong || !text.trim() ? <button className="button primary" disabled><ArrowUpRight size={15} />Open in {app.name}</button> : <a className="button primary" href={link.href} onClick={() => setOpened(true)}><ArrowUpRight size={15} />Open in {app.name}</a>}
      </footer>
    </section>
  </div>;
}
