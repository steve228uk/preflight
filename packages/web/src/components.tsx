import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  Circle,
  FolderGit2,
  LoaderCircle,
  Plus,
  Search,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import type { NewReview, Policy, Review, ReviewDetail, Thread } from "./types";
import { request, type DataSource } from "./data-source";
import { ReviewStatusIcon } from "./ReviewIcons";
import { bitbucketConnectionPath, type BitbucketConnectionState } from "./LocalBitbucketConnection";
import { InboxReviewQueue, InboxReviewRow, type InboxDisplay, type useInboxReviewQueue } from "./InboxReviewQueue";
import type { ProjectIconChoice } from "./project-preferences";
import { ReviewRequests } from "./ReviewRequests";
import { InboxReviewList } from "./InboxReviewList";
import { providerNames } from "./connections";
import { reviewProject, projectLabel, inboxGroups, inboxGroup, needsMyReview } from "./review-utils";
export function InboxPage({
  reviews,
  project,
  loading,
  onNew,
  onSelect,
  onImport,
  attentionOnly,
  onAttentionChange,
  hosted = false,
  hideNew = false,
  ownerId,
  scrollPositions,
  display,
  projectIcons,
  queue,
}: {
  reviews: Review[];
  project: string | null;
  loading: boolean;
  onNew: () => void;
  onSelect: (id: string, visibleOrder: Review[]) => void;
  onImport: (review: ReviewDetail) => void;
  attentionOnly: boolean;
  onAttentionChange: (value: boolean) => void;
  hosted?: boolean;
  hideNew?: boolean;
  ownerId?: string;
  scrollPositions: Map<string, number>;
  display: InboxDisplay;
  projectIcons: Record<string, ProjectIconChoice>;
  queue: ReturnType<typeof useInboxReviewQueue>;
}) {
  const [filter, setFilter] = useState("");
  const matches = reviews.filter(
    (r) =>
      (!project || reviewProject(r) === project) &&
      `${r.title} ${r.branch} ${r.repoPath} ${reviewProject(r)}`
        .toLowerCase()
        .includes(filter.toLowerCase()),
  );
  const [localBitbucket, setLocalBitbucket] = useState(false);
  useEffect(() => {
    if (hosted || project) return;
    let active = true;
    request<BitbucketConnectionState>(bitbucketConnectionPath)
      .then(state => { if (active) setLocalBitbucket(state.connected); })
      .catch(() => { if (active) setLocalBitbucket(false); });
    return () => { active = false; };
  }, [hosted, project]);
  const ownerProvider = hosted ? ownerId?.split(":", 1)[0] : undefined;
  const provider = !hosted && !project && localBitbucket ? "bitbucket" : ownerProvider === "github" || ownerProvider === "bitbucket" ? ownerProvider : undefined;
  const showRequests = attentionOnly && !!provider;
  const attention = matches.filter(needsMyReview);
  const visible = attentionOnly ? attention : matches;
  const visibleGroups = inboxGroups.map(group => visible.filter(review => inboxGroup(review) === group.key));
  const visibleQueue = filter ? { ...queue, sections: queue.sectionsFor(visibleGroups[0]) } : queue;
  const selectReview = (id: string) => onSelect(id, [
    ...visibleQueue.sections.flatMap(section => section.rows.map(row => row.review)),
    ...visibleGroups.slice(1).flat(),
  ]);
  const view = JSON.stringify([project, attentionOnly]);
  const registeredReviews = loading ? (
    <div className="loading-state">
      <LoaderCircle className="spin" />
      Loading saved reviews…
    </div>
  ) : visible.length ? (
    <div>
      {inboxGroups.map((group, index) => {
        const items = visibleGroups[index];
        return items.length ? (
          <details open
            className={`inbox-group inbox-group-${group.key}`}
            key={group.key}
            aria-label={group.label}
          >
            <summary className="inbox-group-heading">
              <ChevronRight size={12} className="group-chevron" />
              <ReviewStatusIcon status={group.key} />
              <span>{group.label}</span>
              <span className="count">{items.length}</span>
            </summary>
            {group.key === "needs_review" ? (
              <InboxReviewQueue model={visibleQueue} project={project}
                display={display} icons={projectIcons} onSelect={selectReview} />
            ) : items.map(review => <InboxReviewRow key={review.id} review={review} onSelect={selectReview} />)}
          </details>
        ) : null;
      })}
    </div>
  ) : showRequests ? (
    <p className="muted">{filter ? "No matching saved reviews." : "No saved reviews need your attention."}</p>
  ) : (
    <div className="empty-inbox">
      <div className="empty-art" aria-hidden="true">
        <FolderGit2 size={28} />
      </div>
      <h2>{filter ? "No matching reviews" : attentionOnly ? "Nothing needs your review" : "No reviews yet"}</h2>
      <p>
        {filter
          ? "Try a different title, branch, or repository name."
          : attentionOnly ? "" : hosted ? "Connect a workspace to sync a review." : "Choose a repository to start a review."}
      </p>
      {attentionOnly && !filter && (
        <button className="button" onClick={() => onAttentionChange(false)}>View all reviews</button>
      )}
      {!filter && !attentionOnly && (
        <>
          <button className="button primary" onClick={onNew}>
            <FolderGit2 size={16} />
            {hosted ? "Connect a workspace" : "Open a repository"}
          </button>
          <div className="cli-hint">
            <Terminal size={13} />
            <code>preflight add . &amp;&amp; preflight open</code>
          </div>
        </>
      )}
    </div>
  );
  return (
    <main className="inbox-page">
      <div className="page-heading">
        <h1>{project ? projectLabel(project) : "Inbox"}</h1>
        {!hideNew && <button className="button primary" onClick={onNew}>
          <Plus size={16} />
          {hosted ? "Connect workspace" : "New review"}
        </button>}
      </div>
      <div className="inbox-toolbar">
        <div className="segmented inbox-filters" role="group" aria-label="Inbox filter">
          <button aria-pressed={attentionOnly} onClick={() => onAttentionChange(true)}>
            Needs my review {!provider && <span>{attention.length}</span>}
          </button>
          <button aria-pressed={!attentionOnly} onClick={() => onAttentionChange(false)}>
            All <span>{matches.length}</span>
          </button>
        </div>
        <label className="search">
          <Search size={15} />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Find a review…"
            aria-label="Find a review"
          />
          <kbd>/</kbd>
        </label>
      </div>
      {showRequests && provider ? (
        <InboxReviewList key={view + ":requests"} view={view} positions={scrollPositions}>
          <ReviewRequests
            key={ownerId}
            provider={provider}
            onImport={onImport}
            localBitbucket={!hosted && provider === "bitbucket"}
            heading={providerNames[provider] + " review requests"}
            project={project ?? undefined}
            search={filter}
          />
          <section aria-label="Saved reviews">
            <h2 className="inbox-group-heading">Saved reviews</h2>
            {registeredReviews}
          </section>
        </InboxReviewList>
      ) : !loading && visible.length ? (
        <InboxReviewList key={view} view={view} positions={scrollPositions}>{registeredReviews}</InboxReviewList>
      ) : registeredReviews}
    </main>
  );
}
export { ThreadCard } from "./PrivateDiscussion";
export function NewReviewModal({
  initialPath,
  busy,
  onClose,
  onCreate,
}: {
  initialPath: string;
  busy: boolean;
  onClose: () => void;
  onCreate: (input: NewReview) => Promise<unknown>;
}) {
  const [path, setPath] = useState(initialPath),
    [base, setBase] = useState("main"),
    [scope, setScope] = useState<"working" | "committed">("working"),
    [title, setTitle] = useState("");
  const [picking, setPicking] = useState(false);
  const [pickerError, setPickerError] = useState("");
  async function browse() {
    setPicking(true);
    setPickerError("");
    try {
      const {path} = await request<{path: string | null}>("/folder-picker", "POST");
      if (path) setPath(path);
    } catch (error) {
      setPickerError(error instanceof Error ? error.message : "Enter the repository path.");
    } finally {
      setPicking(false);
    }
  }
  const container = useRef<HTMLElement>(null);
  useModalFocus(container, onClose);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <section
        ref={container}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-review-title"
      >
        <div className="modal-heading">
          <span className="modal-icon">
            <FolderGit2 size={22} />
          </span>
          <button
            className="icon-button"
            aria-label="Close new review"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        <h2 id="new-review-title">New review</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onCreate({
              cwd: path.trim(),
              baseRef: base.trim(),
              scope,
              ...(title.trim() ? { title: title.trim() } : {}),
            });
          }}
        >
          <div className="folder-field">
            <label htmlFor="repository-path">Repository path</label>
            <div className="folder-field-controls">
            <input
              id="repository-path"
              autoFocus
              required
              placeholder="/Users/you/projects/your-app"
              value={path}
              onChange={(e) => { setPath(e.target.value); setPickerError(""); }}
            />
            <button type="button" className="button" disabled={busy || picking} onClick={() => void browse()}>
              <FolderGit2 size={15} />{picking ? "Choosing…" : "Choose folder"}
            </button>
            </div>
            {pickerError && <p role="alert">{pickerError}</p>}
          </div>
          <label>
            Review title <span className="muted">optional</span>
            <input
              placeholder="A short description of the changes"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <div className="form-grid">
            <label>
              Base branch
              <input
                required
                value={base}
                onChange={(e) => setBase(e.target.value)}
                placeholder="main"
              />
            </label>
            <label>
              Include
              <select
                value={scope}
                onChange={(e) =>
                  setScope(e.target.value as "working" | "committed")
                }
              >
                <option value="working">All working changes</option>
                <option value="committed">Committed changes</option>
              </select>
            </label>
          </div>
          <footer>
            <button type="button" className="button" onClick={onClose}>
              Cancel
            </button>
            <button
              className="button primary"
              disabled={busy || picking || !path.trim() || !base.trim()}
            >
              {busy ? (
                <LoaderCircle className="spin" size={15} />
              ) : (
                <ArrowRight size={15} />
              )}
              Create review
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
export function useModalFocus(
  ref: React.RefObject<HTMLElement | null>,
  onClose: () => void,
  enabled = true,
) {
  const callback = useRef(onClose);
  callback.current = onClose;
  useEffect(() => {
    if (!enabled) return;
    const previous = document.activeElement as HTMLElement;
    const listener = (e: KeyboardEvent) => {
      if (e.key === "Escape") callback.current();
      if (e.key === "Tab") {
        const elements = ref.current?.querySelectorAll<HTMLElement>(
          "button:not(:disabled),input,select,textarea,a[href]",
        );
        if (!elements?.length) return;
        const first = elements[0],
          last = elements[elements.length - 1];
        if (!ref.current?.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", listener);
    return () => {
      document.removeEventListener("keydown", listener);
      previous?.focus();
    };
  }, [ref, enabled]);
}
export function HelpModal({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useModalFocus(ref, onClose);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        className="modal help-modal"
      >
        <div className="modal-heading">
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <button
            className="icon-button"
            autoFocus
            onClick={onClose}
            aria-label="Close shortcuts"
          >
            <X size={18} />
          </button>
        </div>
        {[
          ["Search sidebar", window.__PREFLIGHT_DESKTOP__ ? "⌘K" : "Ctrl+K"],
          ...(window.__PREFLIGHT_DESKTOP__ ? [["Open Settings", "⌘,"]] : []),
          ["Find a review", "/"],
          ["Find in changes", window.__PREFLIGHT_DESKTOP__ ? "⌘F" : "⌘F / Ctrl+F"],
          ["Next file", "J"],
          ["Previous file", "K"],
          ["Mark file viewed", "V"],
          ["Next thread", "N"],
          ["Previous thread", "P"],
          ["Start a comment", "C"],
          ["Submit review", "⌘ / Ctrl + Enter"],
          ["Save comment while editing", "⌘ / Ctrl + Enter"],
          ["Close dialog", "Esc"],
          ["Show shortcuts", "?"],
        ].map(([label, key]) => (
          <div className="shortcut-row" key={label}>
            <span>{label}</span>
            <kbd>{key}</kbd>
          </div>
        ))}
      </section>
    </div>
  );
}
export function AgentPermissionsSettings({
  reviewId,
  source,
  onClose,
  onCompare,
  onDeleteReview,
  busy,
  canPublish = true,
}: {
  reviewId: string;
  source: DataSource;
  canPublish?: boolean;
  onClose: () => void;
  onCompare?: () => void;
  onDeleteReview: () => Promise<boolean>;
  busy: boolean;
}) {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const generation = useRef(0);
  const ref = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const cancelDeleteButton = useRef<HTMLButtonElement>(null);
  const dismiss = () => {
    if (deleting) return;
    if (!confirmingDelete) {
      onClose();
      return;
    }
    setConfirmingDelete(false);
    setDeleteError("");
    requestAnimationFrame(() => deleteButton.current?.focus());
  };
  useModalFocus(ref, dismiss);
  useEffect(() => { closeButton.current?.focus(); }, []);
  useEffect(() => {
    if (confirmingDelete) cancelDeleteButton.current?.focus();
  }, [confirmingDelete]);
  useEffect(() => {
    const current = ++generation.current;
    setPolicy(null);
    setSaving(false);
    setError("");
    source.getPolicy(reviewId).then((result) => {
      if (generation.current === current) setPolicy(result);
    }).catch(() => {
      if (generation.current === current) setError("Couldn’t load permissions.");
    });
    return () => { generation.current++; };
  }, [source, reviewId]);

  async function save(key: keyof Policy, checked: boolean) {
    if (!policy || saving) return;
    const current = generation.current;
    setSaving(true);
    setError("");
    try {
      const result = await source.setPolicy(reviewId, { ...policy, [key]: checked });
      if (generation.current === current) setPolicy(result);
    } catch {
      if (generation.current === current) setError("Couldn’t save permissions. Try again.");
    } finally {
      if (generation.current === current) setSaving(false);
    }
  }
  async function deleteReview() {
    if (busy || deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      if (!await onDeleteReview()) setDeleteError("Couldn’t delete the review. Try again.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) dismiss();
    }}>
      <section ref={ref} className="modal agent-permissions-settings" role="dialog" aria-modal="true"
        aria-label={confirmingDelete ? "Delete review?" : "Review settings"}>
        {confirmingDelete ? <>
          <div className="modal-heading"><h2>Delete review?</h2></div>
          <p>This removes the review from this workspace and closes its private review links.</p>
          {deleteError && <p role="alert">{deleteError}</p>}
          <div className="review-settings-actions">
            <button ref={cancelDeleteButton} type="button" className="button" disabled={deleting} onClick={dismiss}>Cancel</button>
            <button type="button" className="button review-delete-button" disabled={busy || deleting}
              onClick={() => void deleteReview()}>{deleting ? "Deleting…" : "Delete review"}</button>
          </div>
        </> : <>
        <div className="modal-heading">
          <h2>Agent permissions</h2>
          <button ref={closeButton} className="icon-button" aria-label="Close review settings" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        {error && <p className="muted" role="alert">{error}</p>}
        {policy && ([
          ["agentReply", "Reply to threads"],
          ["agentPublish", "Publish pull requests"],
          ["agentResolve", "Resolve threads"],
          ["agentApprove", "Approve this review"],
        ] as const).filter(([key]) => canPublish || key !== "agentPublish").map(([key, label]) => (
          <label key={key} className="policy-row">
            <span>{label}</span>
            <input type="checkbox" checked={policy[key]} disabled={saving}
              onChange={(event) => void save(key, event.target.checked)} />
          </label>
        ))}
        {!policy && !error && <p className="muted" role="status">Loading permissions…</p>}
        <div className="review-settings-actions">
          {onCompare && <button type="button" className="button" disabled={busy || saving}
            onClick={onCompare}>Compare changes</button>}
          <button ref={deleteButton} type="button" className="button review-delete-button" disabled={busy || saving}
            onClick={() => setConfirmingDelete(true)}><Trash2 size={14} aria-hidden="true" />Delete review</button>
        </div>
        </>}
      </section>
    </div>
  );
}
export function ReviewSettings({
  review,
  busy,
  error,
  onClose,
  onSave,
}: {
  review: Review;
  busy: boolean;
  error?: string | null;
  onClose: () => void;
  onSave: (input: Partial<NewReview>) => Promise<unknown>;
}) {
  const [base, setBase] = useState(review.baseRef),
    [scope, setScope] = useState(review.scope);
  const [branches, setBranches] = useState<string[]>([]);
  const [manual, setManual] = useState(false);
  useEffect(() => {
    let active = true;
    request<{branches: string[]}>(`/reviews/${encodeURIComponent(review.id)}/branches`)
      .then(result => { if (active) setBranches(result.branches); })
      .catch(() => { /* Manual Git refs remain available when the checkout is offline. */ });
    return () => { active = false; };
  }, [review.id]);
  const ref = useRef<HTMLElement>(null);
  useModalFocus(ref, onClose);
  return (
    <div className="modal-backdrop">
      <section
        ref={ref}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="review-settings-title"
      >
        <div className="modal-heading">
          <h2 id="review-settings-title">Compare changes</h2>
          <button
            className="icon-button"
            aria-label="Close review settings"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        <p className="muted">
          Choose the base and changes for the next snapshot. Earlier snapshots
          stay available.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onSave({ baseRef: base.trim(), scope });
          }}
        >
          <label>
            Base branch
            <select autoFocus value={manual ? "" : base} onChange={event => {
              const selected = event.target.value;
              setManual(!selected);
              if (selected) setBase(selected);
            }}>
              {Array.from(new Set([review.baseRef, ...branches])).filter(Boolean).map(branch =>
                <option key={branch} value={branch}>{branch}</option>)}
              <option value="">Enter a Git ref…</option>
            </select>
          </label>
          {manual && <label>
            Git ref
            <input required autoFocus value={base} onChange={event => setBase(event.target.value)} />
          </label>}
          <label>
            Include
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as Review["scope"])}
            >
              <option value="working">All working changes</option>
              <option value="committed">Committed changes</option>
            </select>
          </label>
          {error && <p role="alert">{error}</p>}
          <footer>
            <button type="button" className="button" onClick={onClose}>
              Cancel
            </button>
            <button
              className="button primary"
              disabled={busy || !base.trim() || review.status === "archived"}
            >
              Update comparison
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
