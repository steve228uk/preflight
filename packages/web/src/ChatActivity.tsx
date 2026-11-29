import { Check, ChevronDown, LoaderCircle, X } from "lucide-react";
import type { AgentProposal, AgentToolCall } from "../../server/src/agent-contract";

const approvals: Record<AgentProposal["kind"], string> = {
  summary: "Save summary", finding: "Add finding", reply: "Add reply", reaction: "Update reaction", patch: "Apply patch", command: "Run command",
};

export function ToolActivity({calls}: {calls?: AgentToolCall[]}) {
  if (!calls?.length) return null;
  return <ul className="agent-tools" aria-label="Agent activity">{calls.map(call =>
    <li key={call.id}><details><summary>
      {call.state === "running" ? <LoaderCircle className="spin" size={13}/> : call.state === "done" ? <Check size={13}/> : <X size={13}/>}
      <span>{call.name.replaceAll("_", " ")}</span><small>{call.state}</small>
      {call.detail && <ChevronDown size={12}/>}</summary>
      {call.detail && <pre>{call.detail}</pre>}
    </details></li>)}</ul>;
}

export function ProposalCard({proposal, busy, readonly, decide}: {
  proposal: AgentProposal; busy: boolean; readonly: boolean; decide: (approve: boolean) => void;
}) {
  return <article className="agent-proposal">
    <header><strong>{proposal.title}</strong><small>{proposal.kind}</small></header>
    <pre>{proposal.preview}</pre>
    {proposal.output && <pre aria-label="Action result">{proposal.output}</pre>}
    {proposal.status === "pending" ? <div className="connection-actions">
      <button type="button" className="button small" disabled={busy || readonly} onClick={() => decide(true)}>{approvals[proposal.kind]}</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => decide(false)}>Decline</button>
    </div> : <small role="status">{proposal.status === "approved" ? "Approved" : proposal.status === "declined" ? "Declined" : proposal.status === "failed" ? "Failed" : "Running…"}</small>}
  </article>;
}
