import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { createRemoteJWKSet, jwtVerify } from "jose";

const issuer = "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
const direct = "chatgpt.tokens.use.direct";
type Profile = { client: string; sub: string; email?: string; grant?: { access: string; refresh: string; expires: number } };
type Attempt = { stop(): void };
const attempts = new Map<string, Attempt>();
const failures = new Map<string, string>();
const refreshing = new Map<string, Promise<string>>();
function files(home: string, id: string) {
  const dir = join(home, "agent-auth");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return { profile: join(dir, createHash("sha256").update(id).digest("hex") + ".json"), host: join(dir, "host") };
}
function read(file: string): Profile | undefined {
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
}
function save(file: string, value: Profile) {
  const temp = file + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
  renameSync(temp, file);
}
function stableHost(file: string) {
  if (!existsSync(file)) {
    try { writeFileSync(file, "urn:uuid:" + randomUUID(), { flag: "wx", mode: 0o600 }); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  }
  return readFileSync(file, "utf8");
}
async function metadata() {
  const response = await fetch(issuer + "/.well-known/openid-configuration", { redirect: "error", signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw Error("OpenAI sign-in discovery failed.");
  const info = await response.json() as { issuer: string; jwks_uri: string; revocation_endpoint: string };
  if (info.issuer !== issuer || [info.jwks_uri, info.revocation_endpoint].some(u => new URL(u).origin !== issuer))
    throw Error("Invalid OpenAI sign-in configuration.");
  return info;
}
type Tokens = { access_token?: string; refresh_token?: string; id_token?: string; expires_in?: number; scope?: string; token_type?: string };
async function exchange(fields: Record<string,string>) {
  const response = await fetch(issuer + "/api/accounts/oauth/token", { method: "POST", body: new URLSearchParams({ ...fields, resource }),
    redirect: "error", signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Error("OpenAI could not renew this connection. Sign in again.");
  return await response.json() as Tokens;
}
function grant(tokens: Tokens, previous?: Profile["grant"]) {
  if (!tokens.access_token || tokens.token_type?.toLowerCase() !== "bearer" || !Number.isFinite(tokens.expires_in) || Number(tokens.expires_in) <= 0 ||
      !(tokens.refresh_token || previous?.refresh) ||
      ((tokens.scope !== undefined || !previous) && !tokens.scope?.split(" ").includes(direct)))
    throw Error("ChatGPT plan access was not granted.");
  return { access: tokens.access_token, refresh: tokens.refresh_token || previous!.refresh, expires: Date.now() + Number(tokens.expires_in) * 1000 };
}

export function getCodexLoginStatus(home: string, id: string): { state: "disconnected" | "pending" | "connected" | "failed"; message?: string } {
  const { profile } = files(home, id);
  if (attempts.has(profile)) return { state: "pending" };
  if (failures.has(profile)) return { state: "failed", message: failures.get(profile) };
  const saved = read(profile);
  return saved?.grant ? { state: "connected", message: saved.email } : { state: "disconnected" };
}
export async function startCodexLogin(home: string, id: string) {
  const { host, profile } = files(home, id);
  const registration = read(profile);
  const hostId = stableHost(host);
  const state = randomBytes(32).toString("base64url"), nonce = randomBytes(32).toString("base64url"), verifier = randomBytes(32).toString("base64url");
  attempts.get(profile)?.stop(); failures.delete(profile);
  let consumed = false;
  const stop = () => { clearTimeout(timeout); server.stop(false); attempts.delete(profile); };
  const attempt = { stop };
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    const parsed = new URL(req.url);
    if (req.method !== "GET" || parsed.origin !== server.url.origin || parsed.pathname !== "/auth/callback" || consumed ||
        parsed.searchParams.get("state") !== state) return new Response("Invalid sign-in callback.", { status: 400 });
    consumed = true;
    let message = "Connected. You can return to Preflight.";
    try {
      const code = parsed.searchParams.get("code"), client = parsed.searchParams.get("client_id") || registration?.client;
      if (parsed.searchParams.has("error") || !code || !client || client === "dynamic_agent_client" ||
          (registration && client !== registration.client)) throw Error();
      const tokens = await exchange({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: callback, client_id: client });
      const jwks = createRemoteJWKSet(new URL((await metadata()).jwks_uri));
      const { payload } = await jwtVerify(tokens.id_token || "", jwks, { issuer, audience: client, algorithms: ["RS256"], requiredClaims: ["exp", "sub", "nonce"] });
      if (!payload.sub || payload.nonce !== nonce || (registration && payload.sub !== registration.sub)) throw Error();
      const credentials = grant(tokens);
      if (attempts.get(profile) !== attempt) throw Error();
      save(profile, { client, sub: payload.sub, email: typeof payload.email === "string" ? payload.email : undefined, grant: credentials });
    } catch {
      message = "Sign-in was not completed. Return to Preflight and try again.";
      if (attempts.get(profile) === attempt) failures.set(profile, message);
    } finally { if (attempts.get(profile) === attempt) stop(); }
    return new Response(message, { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Type": "text/plain; charset=utf-8" } });
  } });
  const timeout = setTimeout(() => { stop(); failures.set(profile, "Sign-in timed out. Start again."); }, 5 * 60_000);
  timeout.unref();
  const callback = new URL("/auth/callback", server.url).href;
  attempts.set(profile, attempt);
  const url = new URL("/api/accounts/authorize", issuer);
  url.search = new URLSearchParams({ client_id: registration?.client || "dynamic_agent_client", ...(registration ? {} : { agent_name_hint: "Preflight" }),
    ext_agent_host_id: hostId, response_type: "code", redirect_uri: callback, scope: "openid profile email offline_access resource.invoke " + direct,
    resource, state, nonce, code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") }).toString();
  return { url: url.href };
}

export async function accessToken(home: string, id: string): Promise<string> {
  const { profile } = files(home, id);
  const saved = read(profile);
  if (!saved?.grant) throw Error("Connect your ChatGPT plan or configure an OpenAI API key.");
  if (saved.grant.expires > Date.now() + 60_000) return saved.grant.access;
  const active = refreshing.get(profile);
  if (active) return active;
  const previous = saved.grant;
  const refresh = (async () => {
    const tokens = await exchange({ grant_type: "refresh_token", client_id: saved.client, refresh_token: previous.refresh });
    const next = grant(tokens, previous);
    if (read(profile)?.grant?.refresh !== previous.refresh) throw Error("The selected ChatGPT connection changed.");
    save(profile, { ...saved, grant: next });
    return next.access;
  })();
  refreshing.set(profile, refresh);
  try { return await refresh; } finally { refreshing.delete(profile); }
}

export async function disconnectCodexLogin(home: string, id: string) {
  const { profile } = files(home, id);
  attempts.get(profile)?.stop(); failures.delete(profile);
  const saved = read(profile);
  if (!saved?.grant) return;
  const token = saved.grant.refresh;
  save(profile, { ...saved, grant: undefined });
  try {
    const info = await metadata();
    const response = await fetch(info.revocation_endpoint, { method: "POST",
      body: new URLSearchParams({ token, token_type_hint: "refresh_token", client_id: saved.client }), redirect: "error", signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw Error();
  } catch { throw Error("Signed out locally. Remote revocation was unconfirmed. You can disconnect Preflight in ChatGPT Settings."); }
}
