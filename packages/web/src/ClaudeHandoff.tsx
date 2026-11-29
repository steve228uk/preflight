import { lazy, Suspense, useRef, useState } from "react";
import { ArrowUpRight, Copy, Terminal } from "lucide-react";
import type { AgentChat } from "../../server/src/agent-contract";
import { handoffContext, handoffLink } from "./handoff";
import { request } from "./data-source";
import type { ReviewDetail } from "./types";

const ClaudeTerminal = lazy(() => import("./ClaudeTerminal"));
export function ClaudeHandoff({chat, review, prompt}: {chat: AgentChat; review: ReviewDetail; prompt: string}) {
  const [edited, setEdited] = useState<string>();
  const [notice, setNotice] = useState("");
  const [terminal, setTerminal] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const linked = chat.externalLinked || !!chat.externalSessionId;
  const text = edited ?? handoffContext(review, "local", location.origin, chat.task, undefined,
    'Call preflight_claude_handoff with handoffId: ' + chat.id + ' to link this Claude Code session. Then use preflight_claude_action for this review, including proposals, and continue the task below. Submit changes, commands and review actions as proposals for confirmation in Preflight.\n\n' + prompt);
  const link = handoffLink("claude", text, review, "local");
  return <div className="agent-external">
    <strong>{linked ? "Linked Claude Code session" : "Continue in Claude Code"}</strong>
    <p className="muted">{linked ? "Activity from this session appears here." : "Open the prepared prompt, then send it in Claude Code to link your session."}</p>
    <details open={!linked || undefined}><summary>Prepared prompt</summary>
      <textarea ref={field} aria-label="Claude Code prompt" value={text} rows={5} onChange={event => setEdited(event.target.value)} />
    </details>
    <div className="connection-actions">
      {!linked && (link.tooLong || !text.trim() ? <button className="button small" disabled>Open in Claude Code</button> :
        <a href={link.href} className="button small"><ArrowUpRight size={14}/>Open in Claude Code</a>)}
      {chat.resumeAvailable && <button className="button small" onClick={async () => {
        try {await request("/agents/chats/" + encodeURIComponent(chat.id) + "/resume", "POST"); setNotice("Opening Claude…");}
        catch (e) {setNotice((e as Error).message);}
      }}>Resume in Claude</button>}
      <button className="button small" disabled={!text.trim()} onClick={async () => {
        try { await navigator.clipboard.writeText(text); setNotice("Copied."); }
        catch { if (field.current) { field.current.closest("details")!.open = true; field.current.focus(); field.current.select(); } setNotice("Select and copy the prepared prompt."); }
      }}><Copy size={13}/>Copy prompt</button>
      {window.__PREFLIGHT_TERMINAL__ && !terminal && <button className="button small" onClick={() => setTerminal(true)}>
        <Terminal size={14}/>Open Claude terminal</button>}
    </div>
    {terminal && <Suspense fallback={<p>Opening terminal…</p>}><ClaudeTerminal reviewId={review.id} onClose={() => setTerminal(false)}/></Suspense>}
    {link.tooLong && !linked && <p className="muted">The prompt exceeds the app link limit. Copy it into Claude Code or shorten it above.</p>}
    {notice && <p role="status">{notice}</p>}
  </div>;
}
