import { MarkdownEditor } from "./MarkdownEditor";
import { SummaryMarkdown } from "./SummaryMarkdown";
import { ShortcutHint } from "./shortcut-hints";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, FileCode2, MessageSquare, Pencil, SmilePlus, Trash2, X } from "lucide-react";
import type { Reaction, ReactionEmoji, Reply, Thread } from "./types";
import { commentBody } from "../../core/src/comment-revisions";
import { useModalFocus } from "./components";
import "./comment-actions.css";
import { orderedReplies } from "./discussion-utils";
import { shortDate } from "./review-utils";
function displayAuthor(item: {agent?: unknown; authorName?: string; authorKind?: string} | undefined, fallback: string) {
  return item?.agent || (item?.authorKind === "agent" && item.authorName?.startsWith("Agent#")) ? "Agent" : item?.authorName || fallback;
}

export function CommentLineLocation({ path, line, endLine, side }: {
  path?: string;
  line: number;
  endLine?: number;
  side: "old" | "new";
}) {
  const range = endLine !== undefined && endLine > line ? `Lines ${line}–${endLine}` : `Line ${line}`;
  return <div className="comment-line-location">
    {path && <span className="comment-line-path" title={path}><FileCode2 size={13} aria-hidden="true" />{path}</span>}
    <span>{range} · {side === "old" ? "Before" : "After"}</span>
  </div>;
}

export const reactionChoices: { emoji: ReactionEmoji; label: string }[] = [
  { emoji: "👍", label: "thumbs up" },
  { emoji: "👎", label: "thumbs down" },
  { emoji: "❤️", label: "heart" },
  { emoji: "🎉", label: "celebration" },
  { emoji: "🚀", label: "rocket" },
  { emoji: "👀", label: "eyes" },
];
export function ReactionBar({
  reactions = [],
  actorName,
  disabled,
  onToggle,
}: {
  reactions?: Reaction[];
  actorName?: string;
  disabled?: boolean;
  onToggle?: (emoji: ReactionEmoji, active: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const trigger = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const pickerId = useId();
  const close = (restore = true) => {
    setOpen(false);
    if (restore)
      requestAnimationFrame(() =>
        trigger.current?.focus({ preventScroll: true }),
      );
  };
  const alignPicker = () => {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) {
      close(false);
      return;
    }
    setPosition({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 256)),
      top:
        rect.bottom + 56 > window.innerHeight
          ? Math.max(8, rect.top - 52)
          : rect.bottom + 6,
    });
  };
  useEffect(() => {
    if (!open) return;
    picker.current
      ?.querySelector<HTMLButtonElement>("button")
      ?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      const path = event.composedPath();
      if (!path.includes(picker.current!) && !path.includes(trigger.current!))
        close(false);
    };
    const reposition = (event: Event) => {
      if (picker.current && event.composedPath().includes(picker.current))
        return;
      alignPicker();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open]);
  const reactionButton = (
    emoji: ReactionEmoji,
    label: string,
    inPicker = false,
  ) => {
    const matching = reactions.filter((item) => item.emoji === emoji);
    const active = matching.some(
      (item) => item.authorKind === "human" && item.authorName === actorName,
    );
    if (!inPicker && !matching.length) return null;
    return (
      <button
        key={emoji}
        type="button"
        className={`reaction-button ${active ? "selected" : ""}`}
        disabled={disabled || !onToggle}
        aria-pressed={active}
        aria-label={`${active ? "Remove" : "Add"} ${label} reaction${matching.length ? `, ${matching.length}` : ""}`}
        title={`${label}${matching.length ? ` · ${matching.map((item) => item.agent ? "Agent · " + (item.agent.model || item.agent.connectionName) : displayAuthor(item, "Reviewer")).join(", ")}` : ""}`}
        onClick={() => {
          onToggle?.(emoji, !active);
          if (inPicker) close();
        }}
      >
        <span aria-hidden="true">{emoji}</span>
        {matching.length > 0 && !inPicker && <span>{matching.length}</span>}
      </button>
    );
  };
  return (
    <div className="reaction-bar" aria-label="Reactions">
      {reactionChoices.map(({ emoji, label }) => reactionButton(emoji, label))}
      {onToggle && (
        <button
          ref={trigger}
          className="reaction-add"
          type="button"
          aria-label="Add reaction"
          title="Add reaction"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? pickerId : undefined}
          aria-disabled={disabled}
          onClick={() => {
            if (disabled) return;
            if (open) {
              close();
              return;
            }
            alignPicker();
            setOpen(true);
          }}
        >
          <SmilePlus size={15} />
        </button>
      )}
      {open &&
        createPortal(
          <div
            ref={picker}
            id={pickerId}
            className="reaction-picker"
            role="dialog"
            aria-label="Choose reaction"
            style={position}
            onKeyDown={(event) => {
              event.stopPropagation();
              const items = [
                ...(picker.current?.querySelectorAll<HTMLButtonElement>(
                  "button",
                ) ?? []),
              ];
              const index = items.indexOf(
                document.activeElement as HTMLButtonElement,
              );
              if (event.key === "Escape") {
                event.preventDefault();
                close();
              } else if (
                [
                  "ArrowRight",
                  "ArrowDown",
                  "ArrowLeft",
                  "ArrowUp",
                  "Home",
                  "End",
                ].includes(event.key)
              ) {
                event.preventDefault();
                const next =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? items.length - 1
                      : (index +
                          (["ArrowRight", "ArrowDown"].includes(event.key)
                            ? 1
                            : -1) +
                          items.length) %
                        items.length;
                items[next]?.focus();
              } else if (
                event.key === "Tab" &&
                ((event.shiftKey && index === 0) ||
                  (!event.shiftKey && index === items.length - 1))
              ) {
                event.preventDefault();
                close();
              }
            }}
          >
            {reactionChoices.map(({ emoji, label }) =>
              reactionButton(emoji, label, true),
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

type CommentActions = {
  onEditComment?: (body: string, replyId?: string) => Promise<boolean>;
  onDeleteComment?: (replyId?: string) => Promise<boolean>;
  showCommentHistory?: boolean;
};

function CommentContent({ record, replyId, busy, draft, actorName, onEditComment, onDeleteComment, showCommentHistory }: CommentActions & {
  record: Thread | Reply;
  replyId?: string;
  busy: boolean;
  draft?: boolean;
  actorName?: string;
}) {
  const body = commentBody(record);
  const noun = replyId ? "reply" : "comment";
  const owned = record.authorKind === "human" && (draft || (!!actorName && record.authorName === actorName));
  const [mode, setMode] = useState<"edit" | "delete">();
  const [pending, setPending] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const editButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const titleId = useId();
  const editing = mode === "edit" && owned && body !== null && !!onEditComment;
  const confirming = mode === "delete" && owned && body !== null && !!onDeleteComment;
  const close = () => {
    setMode(undefined);
    setError("");
    const trigger = mode === "edit" ? editButton : deleteButton;
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  };
  useModalFocus(dialog, () => { if (!pending) close(); }, !!confirming);

  const submit = async () => {
    if (busy || pending || (!editing && !confirming)) return;
    const card = deleteButton.current?.closest<HTMLElement>(".thread-card");
    const section = card?.closest<HTMLElement>(".diff-file, section, .diff-scroll");
    setPending(true);
    setError("");
    try {
      const ok = editing ? await onEditComment!(text, replyId) : await onDeleteComment!(replyId);
      if (!ok) throw new Error();
      close();
      if (confirming) requestAnimationFrame(() => {
        const target = card?.isConnected ? card : section?.querySelector<HTMLElement>("button:not(:disabled),textarea,[tabindex]");
        target?.focus({ preventScroll: true });
      });
    } catch {
      setError(`Couldn’t ${editing ? "save" : "delete"} the ${noun}. Try again.`);
    } finally {
      setPending(false);
    }
  };
  return <>
    {editing ? <form className="comment-edit-form" onSubmit={event => {
      event.preventDefault();
      if (text.trim() && text !== body) void submit();
    }}>
      <MarkdownEditor label={`Edit ${noun}`} autoFocus value={text} onChange={setText}
        disabled={pending} submitOnShortcut onEscape={close} />
      {error && <p role="alert">{error}</p>}
      <div className="comment-content-actions">
        <button className="button small primary" disabled={busy || pending || !text.trim() || text === body}
          data-shortcut="composer" aria-keyshortcuts="Meta+Enter Control+Enter">Save changes<ShortcutHint /></button>
        <button className="button small" type="button" disabled={pending} onClick={close}>Cancel</button>
      </div>
    </form> : <>
      {body === null ? <p className="comment-tombstone">{replyId ? "Reply deleted." : "Comment deleted."}</p> :
        <SummaryMarkdown text={body} />}
      {owned && body !== null && (onEditComment || onDeleteComment) && <div className="comment-content-actions">
        {onEditComment && <button className="text-button" type="button" disabled={busy || pending} aria-label={`Edit ${noun}`}
          ref={editButton}
          onClick={() => { setText(body); setError(""); setMode("edit"); }}><Pencil size={12} />Edit</button>}
        {onDeleteComment && <button className="text-button" type="button" disabled={busy || pending} aria-label={`Delete ${noun}`}
          ref={deleteButton} onClick={() => { setError(""); setMode("delete"); }}><Trash2 size={12} />Delete</button>}
      </div>}
    </>}
    {showCommentHistory && !!record.revisions?.length && <details className="comment-revisions">
      <summary>Edit history</summary>
      <ol>
        <li><strong>Original</strong> · {displayAuthor(record, "Reviewer")} · <time dateTime={record.createdAt}>{shortDate(record.createdAt)}</time><SummaryMarkdown text={record.body} /></li>
        {record.revisions.map(revision => <li key={revision.id}><strong>{revision.body === null ? "Deleted" : "Edited"}</strong> · {revision.authorName} · <time dateTime={revision.createdAt}>{shortDate(revision.createdAt)}</time>
          {revision.body !== null && <SummaryMarkdown text={revision.body} />}</li>)}
      </ol>
    </details>}
    {confirming && createPortal(<div className="modal-backdrop" onMouseDown={event => {
      if (event.target === event.currentTarget && !pending) close();
    }}>
      <section ref={dialog} className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="modal-heading"><h2 id={titleId}>Delete {noun}?</h2></div>
        <p>{draft ? "This will remove your private draft." : "The original text will remain in your private edit history."}</p>
        {error && <p role="alert">{error}</p>}
        <div className="modal-actions">
          <button className="button small" type="button" autoFocus disabled={pending} onClick={close}>Cancel</button>
          <button className="button small primary" type="button" disabled={busy || pending} onClick={() => void submit()}>Delete {noun}</button>
        </div>
      </section>
    </div>, document.body)}
  </>;
}

export function ThreadCard({
  thread,
  busy = false,
  actorName,
  lineFilePath,
  onReply,
  onResolve,
  onReaction,
  onElement,
  ...commentActions
}: CommentActions & {
  thread: Thread;
  busy?: boolean;
  actorName?: string;
  lineFilePath?: string;
  onReply?: (body: string, parentReplyId?: string) => Promise<boolean>;
  onResolve?: () => Promise<unknown>;
  onReaction?: (input: {
    replyId?: string;
    emoji: ReactionEmoji;
    active: boolean;
  }) => void;
  onElement?: (node: HTMLElement | null) => void;
}) {
  const [reply, setReply] = useState(""),
    [replying, setReplying] = useState(false),
    [parentReplyId, setParentReplyId] = useState<string>();
  const editable = thread.state !== "draft" && !!onReply;
  const startReply = (parent?: string) => {
    setParentReplyId(parent);
    setReplying(true);
  };
  const parent = thread.replies?.find((item) => item.id === parentReplyId);
  return (
    <article
      ref={onElement}
      tabIndex={-1}
      data-thread-id={thread.id}
      className={`thread-card ${thread.resolved ? "resolved" : ""}`}
    >
      <header>
        <span
          className={`avatar ${thread.authorKind === "agent" ? "agent" : ""}`}
        >
          {thread.authorKind === "agent"
            ? "A"
            : (thread.authorName || "You").slice(0, 1)}
        </span>
        <strong>{displayAuthor(thread, "You")}</strong>
        {thread.authorKind === "agent" && (
          <span className="source-label">{thread.agent?.model || thread.agent?.connectionName || "Agent"}</span>
        )}
        <span className="muted">{shortDate(thread.createdAt)}</span>
        {thread.state === "draft" && <span className="pill">Draft</span>}
        {thread.resolved && (
          <span className="resolved-label">
            <Check size={12} />
            Resolved
          </span>
        )}
      </header>
      {lineFilePath && (!thread.subject || thread.subject === "line") &&
        <CommentLineLocation path={lineFilePath} line={thread.line} endLine={thread.endLine} side={thread.side} />}
      <CommentContent record={thread} busy={busy} actorName={actorName} draft={thread.state === "draft"} {...commentActions} />
      <ReactionBar
        reactions={thread.reactions}
        actorName={actorName}
        disabled={busy}
        onToggle={
          editable && onReaction
            ? (emoji, active) => onReaction({ emoji, active })
            : undefined
        }
      />
      {orderedReplies(thread.replies ?? []).map(({ reply: item, depth }) => (
        <div
          className="thread-reply"
          key={item.id}
          style={{ marginLeft: `${18 + depth * 14}px` }}
        >
          <div className="reply-heading">
            <span
              className={`avatar ${item.authorKind === "agent" ? "agent" : ""}`}
            >
              {(item.authorName || "You").slice(0, 1)}
            </span>
            <strong>{displayAuthor(item, item.authorKind || "You")}</strong>
            {item.authorKind === "agent" && (
              <span className="source-label">{item.agent?.model || item.agent?.connectionName || "Agent"}</span>
            )}
            <time>{shortDate(item.createdAt)}</time>
          </div>
          {item.parentReplyId && (
            <span className="reply-context">
              Reply to{" "}
              {displayAuthor(thread.replies.find(entry => entry.id === item.parentReplyId), "earlier comment")}
            </span>
          )}
          <CommentContent record={item} replyId={item.id} busy={busy} actorName={actorName} {...commentActions} />
          <div className="reply-actions">
            <ReactionBar
              reactions={item.reactions}
              actorName={actorName}
              disabled={busy}
              onToggle={
                editable && onReaction
                  ? (emoji, active) =>
                      onReaction({ replyId: item.id, emoji, active })
                  : undefined
              }
            />
            {editable && (
              <button
                className="text-button"
                disabled={busy}
                onClick={() => startReply(item.id)}
                aria-label={`Reply to ${displayAuthor(item, "comment")}`}
              >
                <MessageSquare size={12} />
                Reply
              </button>
            )}
          </div>
        </div>
      ))}
      {editable && (
        <footer>
          <button
            className="text-button"
            disabled={busy}
            onClick={() =>
              replying && !parentReplyId ? setReplying(false) : startReply()
            }
          >
            <MessageSquare size={12} />
            Reply
          </button>
          {onResolve && (
            <button
              className="text-button"
              disabled={busy}
              onClick={() => void onResolve()}
            >
              <Check size={13} />
              {thread.resolved ? "Reopen" : "Resolve"}
            </button>
          )}
        </footer>
      )}
      {replying && (
        <form
          className="reply-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (
              !busy && reply.trim() &&
              (await onReply?.(reply, parentReplyId))
            ) {
              setReply("");
              setReplying(false);
            }
          }}
        >
          {parent && (
            <span className="reply-context">
              Replying to {displayAuthor(parent, "comment")}
            </span>
          )}
          <MarkdownEditor label="Reply to comment" autoFocus placeholder="Write a reply…"
            value={reply} onChange={setReply} submitOnShortcut />
          <div className="reply-form-actions">
            <button
              className="button primary small"
              disabled={busy || !reply.trim()}
              data-shortcut="composer"
              aria-keyshortcuts="Meta+Enter Control+Enter"
            >
              Add reply<ShortcutHint />
            </button>
            <button
              type="button"
              className="button small"
              onClick={() => setReplying(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </article>
  );
}
export function DraftCommentComposer({
  label,
  busy,
  draft,
  inputRef,
  onSave,
  onCancel,
}: {
  label: string;
  busy: boolean;
  draft?: { body: string; onChange: (body: string) => void };
  inputRef?: React.Ref<HTMLTextAreaElement>;
  onSave: (body: string) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [localBody, setLocalBody] = useState("");
  const body = draft?.body ?? localBody;
  const setBody = draft?.onChange ?? setLocalBody;
  const save = async () => {
    if (!busy && body.trim() && (await onSave(body))) {
      setBody("");
      onCancel?.();
    }
  };
  return (
    <form
      className="comment-composer scoped-comment-composer"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="composer-title">
        <strong>{label}</strong>
        <span className="pill">Private draft</span>
        {onCancel && (
          <button
            className="icon-button push-right"
            type="button"
            aria-label="Cancel file comment"
            onClick={onCancel}
          >
            <X size={15} />
          </button>
        )}
      </div>
      <MarkdownEditor fieldRef={inputRef} label={label} value={body}
        placeholder="Write your feedback…" onChange={setBody} submitOnShortcut />
      <footer>
        <span>Shared in Preflight when you submit this review.</span>
        <button
          className="button primary small"
          data-shortcut="composer"
          aria-keyshortcuts="Meta+Enter Control+Enter"
          disabled={busy || !body.trim()}
        >
          Add comment <ShortcutHint/>
        </button>
      </footer>
    </form>
  );
}
