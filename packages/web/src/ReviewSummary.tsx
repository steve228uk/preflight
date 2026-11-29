import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useModalFocus } from "./components";
import { ChevronDown, Pencil, Trash2 } from "lucide-react";
import { MarkdownEditor } from "./MarkdownEditor";
import { SummaryMarkdown } from "./SummaryMarkdown";
import { WorkspaceIcon } from "./WorkspaceIcon";
import { HandoffButton } from "./HandoffPanel";
import { ShortcutHint } from "./shortcut-hints";
import type { ReviewDetail, WorkspaceContext } from "./types";

export function ReviewSummary({ review, mode, readOnly, busy, text, onChange, onSave, onDelete, onAsk }: {
  review: ReviewDetail;
  mode: WorkspaceContext["mode"];
  readOnly: boolean;
  busy: boolean;
  text: string;
  onChange: (value: string) => void;
  onSave: () => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  onAsk?: (opener: HTMLButtonElement) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const deleteButton = useRef<HTMLButtonElement>(null);
  const deleteDialog = useRef<HTMLElement>(null);
  const deleteTitle = useId();
  const editButton = useRef<HTMLButtonElement>(null);
  const finish = () => {
    setEditing(false);
    requestAnimationFrame(() => editButton.current?.focus());
  };
  const closeDelete = (deleted: boolean) => {
    setConfirmingDelete(false);
    requestAnimationFrame(() => (deleted ? editButton : deleteButton).current?.focus());
  };
  const cancelDelete = () => {
    if (!deleting) closeDelete(false);
  };
  const showDeleteDialog = confirmingDelete && !readOnly && !!review.summary;
  useModalFocus(deleteDialog, cancelDelete, showDeleteDialog);
  const deleteSummary = async () => {
    if (busy || deleting || readOnly) return;
    setDeleting(true);
    let deleted = false;
    try {
      deleted = await onDelete();
    } catch {
      setDeleteError("Couldn’t delete the summary. Try again.");
    } finally {
      setDeleting(false);
      closeDelete(deleted);
    }
  };
  return <details className="overview-section review-summary" open>
    <summary><h2>Review summary</h2><ChevronDown size={15} /></summary>
    {review.source && review.summary && review.summarySnapshotId && review.summarySnapshotId !== review.snapshot.id &&
      <p className="muted summary-provenance">This summary describes a different snapshot.</p>}
    {editing && !readOnly ? <form onSubmit={async event => {
      event.preventDefault();
      if (!busy && text !== review.summary && await onSave()) finish();
    }}>
      <MarkdownEditor label="Review summary" previewLabel="Summary preview" autoFocus rows={8}
        value={text} onChange={onChange} placeholder="What changed? What needs attention?" submitOnShortcut />
      <div className="summary-actions">
        <button className="button small primary" disabled={busy || text === review.summary}
          data-shortcut="composer" aria-keyshortcuts="Meta+Enter Control+Enter">Save summary<ShortcutHint /></button>
        <button className="button small" type="button" onClick={() => {
          onChange(review.summary || "");
          finish();
        }}>Cancel</button>
      </div>
    </form> : <>
      {review.summary && review.summaryAgent && <p className="muted summary-provenance">Agent · {review.summaryAgent.model || review.summaryAgent.connectionName}</p>}
      {review.summary ? <SummaryMarkdown text={review.summary} /> :
        <p className="summary-empty">No summary yet.</p>}
      {!readOnly && <div className="summary-actions">
        {onAsk ? <button className="button small" onClick={event => onAsk(event.currentTarget)}>
          <WorkspaceIcon name="ask-agent" size={16} /> Summarize with agent
        </button> : <HandoffButton review={review} mode={mode} initialIntent="summary" label="Summarize with agent" />}
        <button ref={editButton} className="text-button" disabled={busy || deleting} onClick={() => setEditing(true)}>
          <Pencil size={13} />{review.summary ? "Edit summary" : "Write summary"}
        </button>
        {review.summary && <button ref={deleteButton} type="button" className="text-button" disabled={busy || deleting}
          onClick={() => { setDeleteError(""); setConfirmingDelete(true); }}><Trash2 size={13} aria-hidden="true" />Delete summary</button>}
      </div>}
      {deleteError && <p role="alert">{deleteError}</p>}
      {showDeleteDialog && createPortal(
        <div className="modal-backdrop" onMouseDown={event => {
          if (event.target === event.currentTarget) cancelDelete();
        }}>
          <section className="modal" ref={deleteDialog} role="dialog" aria-modal="true" aria-labelledby={deleteTitle}>
            <div className="modal-heading"><h2 id={deleteTitle}>Delete summary?</h2></div>
            <p>This will remove the saved summary from this review.</p>
            <div className="summary-actions">
              <button type="button" autoFocus className="button small" disabled={deleting} onClick={cancelDelete}>Cancel</button>
              <button type="button" className="button small primary" disabled={busy || deleting}
                onClick={() => void deleteSummary()}>Delete summary</button>
            </div>
          </section>
        </div>, document.body)}
    </>}
  </details>;
}
