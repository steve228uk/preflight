import { useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { hostedOrigin, hostedOriginKey, providerNames, signInUrl, type ConnectionProvider } from "./connections";
import type { ReviewSection } from "./review-route";
import type { WorkspaceContext } from "./types";
import { LocalBitbucketConnection } from "./LocalBitbucketConnection";
import { McpSetupSection } from "./McpSetupSection";
import { request } from "./data-source";
import { reviewFocusOptions, type ReviewSettings, type ReviewFocus } from "../../core/src/review-focus";
import "./connections.css";
import { AgentSettingsSection } from "./AgentSettings";

type Theme = "system" | "light" | "dark";
type ReviewOrder = "saved-first" | "inbox";
type DefaultVerdict = "comment" | "request_changes";

function readOrigin() {
  try { return hostedOrigin(localStorage.getItem(hostedOriginKey) || "", location.hostname) || ""; }
  catch { return ""; }
}

function Connections({ context, onReviewRequests }: { context: WorkspaceContext; onReviewRequests: () => void }) {
  const local = context.mode === "local";
  const [input, setInput] = useState(readOrigin);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const origin = local ? hostedOrigin(input, location.hostname) : location.origin;
  const active = context.user?.id.split(":", 1)[0];
  const activeProvider = active === "github" || active === "bitbucket" ? active : undefined;
  const providers: ConnectionProvider[] = local ? ["github", "bitbucket"] : context.providers || [];
  async function signOut() {
    setSigningOut(true);
    setSignOutError(false);
    try {
      const result = await fetch("/auth/logout", { method: "POST", credentials: "same-origin", redirect: "error" });
      if (!result.ok) throw new Error();
      location.reload();
    } catch {
      setSigningOut(false);
      setSignOutError(true);
    }
  }
  function persistOrigin() {
    if (!local) return;
    try {
      if (origin) localStorage.setItem(hostedOriginKey, origin);
      else if (!input.trim()) localStorage.removeItem(hostedOriginKey);
    } catch { /* Preferences can be used without persistent storage. */ }
  }
  const signInLinks = providers.filter(provider => local || provider !== activeProvider).map(provider => {
        const label = "Sign in with " + providerNames[provider];
        return origin
          ? <a key={provider} href={signInUrl(origin, provider)} className="button" target={local ? "_blank" : undefined}
              rel="noreferrer noopener" onClick={persistOrigin}>{label}<ArrowUpRight size={14} /></a>
          : <button className="button" key={provider} disabled>{label}</button>;
      });
  return <section id="connections" aria-labelledby="connection-title" className="settings-section">
    <h2 id="connection-title">Connections</h2>
    {local ? <>
      <LocalBitbucketConnection onReviews={onReviewRequests} />
      <details className="hosted-connection"><summary>Hosted workspace</summary>
      <label className="settings-field" htmlFor="hosted-origin">Hosted workspace URL
        <input id="hosted-origin" type="url" spellCheck={false} autoComplete="url"
          placeholder="https://preflight.example.com" value={input}
          onChange={event => setInput(event.target.value)} onBlur={persistOrigin}
          aria-invalid={Boolean(input && !origin)} aria-describedby="connection-help" />
      </label>
      <p id="connection-help" className="muted">{input && !origin
        ? "Enter an HTTPS origin without a path. For local hosting, use a separate loopback hostname."
        : "Forge sign-in opens in your hosted Preflight workspace."}</p>
      <div className="connection-actions">{signInLinks}</div>
      </details>
    </> : <>
      {context.user && activeProvider && <p>Signed in to {providerNames[activeProvider]} as <strong>{context.user.name}</strong>.</p>}
      {providers.some(provider => provider !== activeProvider) && <p className="muted">Signing in with another provider opens its separate Preflight account.</p>}
      {!providers.length && <p className="muted">Provider sign-in is unavailable on this deployment.</p>}
    </>}
    <div className="connection-actions">
      {!local && signInLinks}
      {!local && activeProvider && <button className="button" onClick={onReviewRequests}>View review requests</button>}
      {!local && context.user && <button className="button" disabled={signingOut} onClick={signOut}>
        {signingOut ? "Signing out…" : "Sign out"}
      </button>}
    </div>
    {signOutError && <p role="alert">Couldn’t sign out. Try again.</p>}
  </section>;
}

function ReviewFocusSetting() {
  const [focus, setFocus] = useState<ReviewFocus>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    request<ReviewSettings>("/review-preferences")
      .then(settings => { if (current) setFocus(settings.reviewFocus); })
      .catch(() => { if (current) setError("Could not load review focus."); });
    return () => { current = false; };
  }, []);
  return <>
    <label className="settings-row">
      <span>Review focus</span>
      <select disabled={!focus || saving} value={focus || ""} onChange={async event => {
        setSaving(true);
        setError("");
        try {
          const result = await request<ReviewSettings>("/review-preferences", "PUT", {reviewFocus:event.target.value});
          setFocus(result.reviewFocus);
        } catch { setError("Could not save review focus."); }
        finally { setSaving(false); }
      }}>
        {!focus && <option value="">—</option>}
        {Object.entries(reviewFocusOptions).map(([id, option]) => <option value={id} key={id}>{option.label}</option>)}
      </select>
    </label>
    {error && <p role="alert">{error}</p>}
  </>;
}

export function SettingsPage({ context, theme, onTheme, autoMarkViewed, onAutoMarkViewed,
  defaultReviewSection, onDefaultReviewSection, defaultDiffLayout, onDefaultDiffLayout,
  reviewOrder, onReviewOrder, defaultVerdict, onDefaultVerdict,
  groupTestFiles, onGroupTestFiles, onReviewRequests, onShowShortcuts }: {
  context: WorkspaceContext;
  theme: Theme;
  onTheme: (value: Theme) => void;
  defaultReviewSection: ReviewSection;
  onDefaultReviewSection: (value: ReviewSection) => void;
  defaultDiffLayout: "split" | "unified";
  onDefaultDiffLayout: (value: "split" | "unified") => void;
  reviewOrder: ReviewOrder;
  onReviewOrder: (value: ReviewOrder) => void;
  defaultVerdict: DefaultVerdict;
  onDefaultVerdict: (value: DefaultVerdict) => void;
  groupTestFiles: boolean;
  onGroupTestFiles: (value: boolean) => void;
  autoMarkViewed: boolean;
  onAutoMarkViewed: (value: boolean) => void;
  onReviewRequests: () => void;
  onShowShortcuts: () => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (["#connections", "#agent-settings"].includes(location.hash)) document.getElementById(location.hash.slice(1))?.scrollIntoView({block: "start"});
    else title.current?.focus({preventScroll: true});
  }, []);
  return <main className="settings-page">
    <div className="settings-content">
      <h1 ref={title} tabIndex={-1}>Settings</h1>
      <section className="settings-section" aria-labelledby="appearance-title">
        <h2 id="appearance-title">Appearance</h2>
        <label className="settings-row">
          <span>Theme</span>
          <select value={theme} onChange={event => onTheme(event.target.value as Theme)}>
            <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
          </select>
        </label>
      </section>
      <section className="settings-section" aria-labelledby="review-preferences-title">
        <h2 id="review-preferences-title">Review preferences</h2>
        <label className="settings-row">
          <span>Open reviews in</span>
          <select value={defaultReviewSection} onChange={event => onDefaultReviewSection(event.target.value as ReviewSection)}>
            <option value="overview">Overview</option><option value="changes">Changes</option>
          </select>
        </label>
        <label className="settings-row">
          <span>Default diff layout</span>
          <select value={defaultDiffLayout} onChange={event => onDefaultDiffLayout(event.target.value as "split" | "unified")}>
            <option value="split">Split</option><option value="unified">Unified</option>
          </select>
        </label>
        {context.mode === "local" && <ReviewFocusSetting />}
        <label className="settings-row">
          <span>Review navigation order</span>
          <select className="review-order-select" value={reviewOrder} onChange={event => onReviewOrder(event.target.value as ReviewOrder)}>
            <option value="saved-first">Saved, then inbox</option>
            <option value="inbox">Inbox order</option>
          </select>
        </label>
        <label className="settings-row">
          <span>Default review verdict</span>
          <select value={defaultVerdict} onChange={event => onDefaultVerdict(event.target.value as DefaultVerdict)}>
            <option value="comment">Comment</option>
            <option value="request_changes">Request changes</option>
          </select>
        </label>
        <label className="settings-row">
          <span>Group test files in a collapsed section</span>
          <input type="checkbox" checked={groupTestFiles} onChange={event => onGroupTestFiles(event.target.checked)} />
        </label>
        <label className="settings-row">
          <span>Mark files as viewed when moving to another file</span>
          <input type="checkbox" checked={autoMarkViewed} onChange={event => onAutoMarkViewed(event.target.checked)} />
        </label>
      </section>
      <Connections context={context} onReviewRequests={onReviewRequests} />
      {context.mode === "local" && <>
        <McpSetupSection />
        <AgentSettingsSection />
      </>}
      <section className="settings-section" aria-labelledby="keyboard-title">
        <h2 id="keyboard-title">Keyboard</h2>
        <button type="button" className="button" onClick={onShowShortcuts}>Keyboard shortcuts</button>
      </section>
    </div>
  </main>;
}
