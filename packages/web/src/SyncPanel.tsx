import { useEffect, useState, useRef } from "react";
import {
  Check,
  Cloud,
  Copy,
  Link2,
  LoaderCircle,
  RefreshCw,
  TriangleAlert,
  X,
} from "lucide-react";
import { useModalFocus } from "./components";
import { reviewPath } from "./review-route";
import { request } from "./data-source";
import type { Review, SyncConfig, SyncState } from "./types";
export function SyncPanel({
  review,
  onError,
}: {
  review: Review;
  onError: (message: string) => void;
}) {
  const [state, setState] = useState<SyncState | null>(null),
    [busy, setBusy] = useState(false),
    [enabled, setEnabled] = useState(false),
    [url, setUrl] = useState(""),
    [remoteId, setRemoteId] = useState(""),
    [producer, setProducer] = useState(
      () => `laptop_${crypto.randomUUID().slice(0, 8)}`,
    ),
    [credential, setCredential] = useState(""),
    [provider, setProvider] = useState("github"),
    [repository, setRepository] = useState(""),
    [saved, setSaved] = useState(false),
    [summaryChoice, setSummaryChoice] = useState<"local" | "remote" | "">("");
  const load = async () => {
    const result = await request<
      SyncState & Partial<SyncConfig> & { binding?: SyncConfig | null }
    >(`/reviews/${encodeURIComponent(review.id)}/sync`);
    const value: SyncState = {
      config:
        result.config ??
        result.binding ??
        (result.remoteUrl ? (result as SyncConfig) : null),
      pending: result.pending ?? [],
      syncState: result.syncState,
      pullError: result.pullError,
    };
    setState(value);
    return value;
  };
  useEffect(() => {
    let active = true;
    load()
      .then((value) => {
        if (!active) return;
        setEnabled(value.config?.enabled ?? false);
        setUrl(value.config?.remoteUrl ?? "");
        setRemoteId(value.config?.remoteReviewId ?? "");
        if (value.config?.producerId) setProducer(value.config.producerId);
      })
      .catch((e) => onError(e.message));
    const interval = setInterval(() => load().catch(() => {}), 10000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [review.id]);
  const retry = async () => {
    setBusy(true);
    try {
      await request(
        `/reviews/${encodeURIComponent(review.id)}/sync/retry`,
        "POST",
      );
      await load();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="sync-panel" id="sync-settings">
      <div className="section-heading">
        <Cloud size={16} />
        <h2>Private saved review</h2>
        {state?.config?.enabled && <span className="pill">Enabled</span>}
      </div>
      <p className="muted">
        Keep this review available on your private Preflight server when your
        laptop is offline.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setSaved(false);
          try {
            await request(
              `/reviews/${encodeURIComponent(review.id)}/sync`,
              "PUT",
              {
                enabled,
                remoteUrl: url.trim(),
                remoteReviewId: remoteId.trim(),
                producerId: producer.trim(),
                producerGeneration: state?.config?.producerGeneration ?? 1,
                revision: state?.config?.revision ?? 0,
                ...(credential ? { credential } : {}),
                ...(!remoteId.trim()
                  ? {
                      repository: { provider, fullName: repository.trim() },
                      branch: review.branch,
                    }
                  : {}),
              },
            );
            setCredential("");
            const result = await load();
            setRemoteId(result.config?.remoteReviewId ?? "");
            setSaved(true);
          } catch (e) {
            onError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="policy-row">
          <span>Save this review to a private server</span>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => {
              setEnabled(e.target.checked);
              setSaved(false);
            }}
          />
        </label>
        {(enabled || state?.config) && (
          <div className="sync-fields">
            <label>
              Server URL
              <input
                type="url"
                required={enabled}
                placeholder="https://reviews.example.com"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>
            <div className="form-grid">
              <label>
                Producer ID
                <input
                  required={enabled}
                  value={producer}
                  onChange={(e) => setProducer(e.target.value)}
                />
              </label>
              <label>
                Pairing credential
                <input
                  type="password"
                  autoComplete="off"
                  placeholder={
                    state?.config
                      ? "Leave blank to keep current"
                      : "Paste from your private server"
                  }
                  value={credential}
                  onChange={(e) => setCredential(e.target.value)}
                />
              </label>
            </div>
            <p className="form-hint">
              Generate a producer credential in the private server using this
              producer ID.
            </p>
            <label>
              Saved review ID{" "}
              <span className="muted">optional for a new review</span>
              <input
                value={remoteId}
                onChange={(e) => setRemoteId(e.target.value)}
                placeholder="Create a new saved review"
              />
            </label>
            {!remoteId && (
              <div className="form-grid">
                <label>
                  Git provider
                  <select
                    value={provider}
                    onChange={(e) => setProvider(e.target.value)}
                  >
                    <option value="github">GitHub</option>
                    <option value="bitbucket">Bitbucket</option>
                  </select>
                </label>
                <label>
                  Repository
                  <input
                    required={enabled}
                    value={repository}
                    onChange={(e) => setRepository(e.target.value)}
                    placeholder="owner/repository"
                  />
                </label>
              </div>
            )}
          </div>
        )}
        <div className="sync-form-actions">
          <button
            className="button small"
            disabled={busy || (!enabled && !state?.config)}
          >
            {busy ? (
              <LoaderCircle size={13} className="spin" />
            ) : (
              <Check size={13} />
            )}
            Save settings
          </button>
          {saved && (
            <span className="saved-label">
              <Check size={12} />
              Settings saved
            </span>
          )}
        </div>
      </form>
      {state?.config?.enabled && (
        <div className="sync-status">
          <Cloud size={15} />
          <div>
            <strong>
              {state.pending.length
                ? `${state.pending.length} upload${state.pending.length === 1 ? "" : "s"} waiting`
                : "No uploads waiting"}
            </strong>
            <p>
              {state.pending.length
                ? "Your queued snapshots are kept until the server confirms receipt."
                : "Use “Request another review” to save the current snapshot and submitted feedback."}
            </p>
          </div>
          {state.pending.length > 0 && (
            <button
              className="button small"
              onClick={() => void retry()}
              disabled={busy}
            >
              <RefreshCw size={12} />
              Retry
            </button>
          )}
        </div>
      )}
      {state?.syncState?.conflict && (
        <section className="sync-conflict">
          <h3>
            <TriangleAlert size={15} /> Changes need your choice
          </h3>
          <p>
            The local and saved review changed separately. Keep all submitted
            discussion and choose which summary to retain.
          </p>
          {state.syncState.remoteSummary !== review.summary && (
            <fieldset>
              <legend>Review summary</legend>
              <label>
                <input
                  type="radio"
                  name="sync-summary"
                  checked={summaryChoice === "local"}
                  onChange={() => setSummaryChoice("local")}
                />
                <span>
                  Keep local summary
                  <small>{review.summary || "Empty summary"}</small>
                </span>
              </label>
              <label>
                <input
                  type="radio"
                  name="sync-summary"
                  checked={summaryChoice === "remote"}
                  onChange={() => setSummaryChoice("remote")}
                />
                <span>
                  Use saved summary
                  <small>
                    {state.syncState.remoteSummary || "Empty summary"}
                  </small>
                </span>
              </label>
            </fieldset>
          )}
          <button
            className="button small"
            disabled={
              busy ||
              (state.syncState.remoteSummary !== review.summary &&
                !summaryChoice)
            }
            onClick={async () => {
              setBusy(true);
              try {
                await request(
                  `/reviews/${encodeURIComponent(review.id)}/sync/resolve`,
                  "POST",
                  summaryChoice ? { summary: summaryChoice } : {},
                );
                setSummaryChoice("");
                await load();
              } catch (e) {
                onError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <RefreshCw size={13} />
            Resolve and retry upload
          </button>
        </section>
      )}
      {state?.pullError && (
        <p className="sync-error" role="alert">
          <TriangleAlert size={14} />
          {state.pullError}
        </p>
      )}
      {state?.pending
        .filter((item) => item.lastError)
        .map((item) => (
          <div className="sync-error" key={item.id}>
            <TriangleAlert size={14} />
            <span>{item.lastError}</span>
          </div>
        ))}
      {state?.config?.remoteReviewId && (
        <a
          className="text-button"
          href={`${state.config.remoteUrl.replace(/\/$/, "")}${reviewPath(state.config.remoteReviewId)}`}
          target="_blank"
          rel="noreferrer"
        >
          <Link2 size={12} />
          Open private saved review
        </a>
      )}
    </section>
  );
}
export function PairingPanel() {
  const [producer, setProducer] = useState(
      () => `laptop_${crypto.randomUUID().slice(0, 8)}`,
    ),
    [kind, setKind] = useState("producer"),
    [token, setToken] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [copied, setCopied] = useState(false);
  return (
    <section className="pairing-panel">
      <div className="section-heading">
        <Link2 size={17} />
        <h2>Connect a local workspace</h2>
      </div>
      <p className="muted">
        Create a credential for your laptop or an agent. Your private server
        remains available while the laptop is offline.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          setToken("");
          try {
            const result = await request<{ token: string }>("/pair", "POST", {
              producerId: producer.trim(),
              kind,
            });
            setToken(result.token);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="form-grid">
          <label>
            Producer ID
            <input
              required
              value={producer}
              onChange={(e) => setProducer(e.target.value)}
            />
          </label>
          <label>
            Credential type
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="producer">Local workspace</option>
              <option value="agent">Agent</option>
            </select>
          </label>
        </div>
        <button className="button small" disabled={busy || !producer.trim()}>
          <Link2 size={13} />
          Create pairing credential
        </button>
      </form>
      {error && <p className="sync-error">{error}</p>}
      {token && (
        <div className="pair-token">
          <p>
            Copy this credential into your local review’s private server
            settings.
          </p>
          <div>
            <input
              type="password"
              readOnly
              aria-label="Pairing credential"
              value={token}
            />
            <button
              className="button small"
              onClick={async () => {
                await navigator.clipboard.writeText(token);
                setCopied(true);
              }}
            >
              <Copy size={13} />
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export function PairingModal({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useModalFocus(ref, onClose);
  return (
    <div className="modal-backdrop">
      <section
        ref={ref}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Connect local workspace"
      >
        <div className="modal-heading">
          <h2>Connect workspace</h2>
          <button
            autoFocus
            className="icon-button"
            aria-label="Close connection settings"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        <PairingPanel />
      </section>
    </div>
  );
}
