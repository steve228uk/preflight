import { useEffect, useState } from "react";
import { request } from "./data-source";

export const bitbucketConnectionPath = "/connections/bitbucket";
export type BitbucketConnectionState = { connected: boolean; displayName?: string };

export function LocalBitbucketConnection({ onReviews }: { onReviews: () => void }) {
  const [account, setAccount] = useState<BitbucketConnectionState>();
  const [editing, setEditing] = useState(false);
  const [useEmail, setUseEmail] = useState(false);
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    request<BitbucketConnectionState>(bitbucketConnectionPath)
      .then(value => { if (active) setAccount(value); })
      .catch(() => { if (active) setError("Couldn’t read the local connection."); });
    return () => { active = false; };
  }, [attempt]);

  async function changeConnection(connect: boolean) {
    setBusy(true);
    setError("");
    try {
      const value = await request<BitbucketConnectionState>(bitbucketConnectionPath,
        connect ? "PUT" : "DELETE", connect ? {token:token.trim(), ...(useEmail && {email:email.trim()})} : undefined);
      setAccount(connect ? value : {connected:false});
      setEditing(false);
      setToken("");
      setEmail("");
      setUseEmail(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t update the local connection.");
    } finally { setBusy(false); }
  }

  return <section className="bitbucket-connection" aria-label="Bitbucket Cloud">
    <div className="settings-row">
      <div><h3>Bitbucket Cloud</h3><p className="muted">{account?.connected
        ? account.displayName || "Connected" : account ? "Review pull requests locally" : "Checking connection…"}</p></div>
      {account && !editing && <button className="button small" onClick={() => account.connected ? void changeConnection(false) : setEditing(true)} disabled={busy}>
        {account.connected ? "Disconnect" : "Connect Bitbucket"}
      </button>}
    </div>
    {account?.connected && !editing && <div className="connection-actions">
      <button className="button small" onClick={onReviews}>View pull requests</button>
      <button className="text-button" onClick={() => setEditing(true)}>Replace token</button>
    </div>}
    {editing && <form className="bitbucket-token-form" onSubmit={e => { e.preventDefault(); void changeConnection(true); }}>
      <label className="settings-field">API token<input type="password" autoComplete="off" required value={token} onChange={e => setToken(e.target.value)} /></label>
      <label className="settings-checkbox"><input type="checkbox" checked={useEmail} onChange={e => {setUseEmail(e.target.checked); setError("");}} />
        Sign in with Atlassian email and token
      </label>
      {useEmail && <label className="settings-field">Atlassian email<input type="email" autoComplete="off" required value={email} onChange={e => setEmail(e.target.value)} /></label>}
      <p className="muted">
        <a href="https://id.atlassian.com/manage-profile/security/api-tokens" target="_blank" rel="noreferrer">Open Atlassian API tokens ↗</a>.
        {" "}Choose <strong>Create API token with scopes</strong>, select <strong>Bitbucket</strong> and add these scopes.
      </p>
      <p className="muted">
        <code>read:user:bitbucket</code>, <code>read:workspace:bitbucket</code>,{" "}
        <code>read:repository:bitbucket</code>, <code>read:pullrequest:bitbucket</code>
      </p>
      <p className="muted">Preflight stores the token on this device.</p>
      <div className="connection-actions">
        <button className="button primary small" disabled={busy || !token.trim() || (useEmail && !email.trim())}>{busy ? "Connecting…" : "Save connection"}</button>
        <button className="button small" type="button" disabled={busy} onClick={() => { setToken(""); setEmail(""); setUseEmail(false); setError(""); setEditing(false); }}>Cancel</button>
      </div>
    </form>}
    {error && <p role="alert">{error} {!account && <button className="text-button" onClick={() => { setError(""); setAttempt(attempt + 1); }}>Retry</button>}</p>}
  </section>;
}
