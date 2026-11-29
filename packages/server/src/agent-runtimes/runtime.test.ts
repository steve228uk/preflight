import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compatibleBaseUrl, testAgentConnection, startCodexLogin, getCodexLoginStatus, disconnectCodexLogin } from "./index";

function stream(delta: object, finish_reason: string) {
  const chunk = { id: "fixture", created: 1, model: "fixture", choices: [{ index: 0, delta, finish_reason: null }] };
  return new Response([JSON.stringify(chunk), JSON.stringify({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason }] }), "[DONE]"]
    .map(data => "data: " + data + "\n\n").join(""), { headers: { "Content-Type": "text/event-stream" } });
}
test("compatible endpoint executes the synthetic probe and sends its output in the next request", async () => {
  const requests: any[] = [];
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    requests.push(await req.json());
    expect(req.headers.get("Authorization")).toBe("Bearer fixture");
    return requests.length === 1 ? stream({ tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "preflight_ping", arguments: "{}" } }] }, "tool_calls")
      : stream({ content: "ready" }, "stop");
  } });
  try {
    const result = await testAgentConnection({ id: "test", kind: "compatible", name: "Local", baseUrl: server.url.href, model: "fixture", apiKey: "fixture" }, tmpdir());
    expect(result.toolCalling).toBe(true);
    expect(requests.length).toBe(2);
    expect(requests[1].messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_1" });
  } finally { server.stop(true); }
});
test("compatible endpoints refuse nonlocal HTTP and redirect responses", async () => {
  for (const url of ["http://example.test/v1", "https://a:b@example.test/", "https://example.test/?key=a"])
    expect(() => compatibleBaseUrl(url)).toThrow();
  let redirected = false;
  const sink = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch() { redirected = true; return new Response(); } });
  const source = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch() { return Response.redirect(sink.url.href, 307); } });
  try {
    await expect(testAgentConnection({ id: "test", kind: "compatible", name: "Local", baseUrl: source.url.href, model: "fixture", apiKey: "fixture" }, tmpdir())).rejects.toThrow();
    expect(redirected).toBe(false);
  } finally { source.stop(true); sink.stop(true); }
});

test("ChatGPT loopback callbacks validate state and bind new challenges to a stable host", async () => {
  const home = mkdtempSync(join(tmpdir(), "preflight-oauth-"));
  try {
    const start = new URL((await startCodexLogin(home, "reviewer")).url);
    expect(start.origin).toBe("https://auth.openai.com");
    expect(start.searchParams.get("client_id")).toBe("dynamic_agent_client");
    expect(start.searchParams.get("code_challenge_method")).toBe("S256");
    const callback = new URL(start.searchParams.get("redirect_uri")!);
    callback.search = "?state=wrong&error=access_denied";
    expect((await fetch(callback)).status).toBe(400);
    expect(getCodexLoginStatus(home, "reviewer").state).toBe("pending");
    callback.searchParams.set("state", start.searchParams.get("state")!);
    await fetch(callback);
    expect(getCodexLoginStatus(home, "reviewer").state).toBe("failed");
    const again = new URL((await startCodexLogin(home, "reviewer")).url);
    expect(again.searchParams.get("ext_agent_host_id")).toBe(start.searchParams.get("ext_agent_host_id"));
    expect(again.searchParams.get("code_challenge")).not.toBe(start.searchParams.get("code_challenge"));
  } finally { await disconnectCodexLogin(home, "reviewer"); rmSync(home, { recursive: true, force: true }); }
});

test("ChatGPT exchange verifies a signed ID token, refreshes once for concurrent callers and revokes the rotated session", async () => {
  const { createHash } = await import("node:crypto");
  const { exportJWK, generateKeyPair, SignJWT } = await import("jose");
  const { accessToken } = await import("./oauth");
  const { statSync } = await import("node:fs");
  const home = mkdtempSync(join(tmpdir(), "preflight-siwc-"));
  const original = globalThis.fetch;
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...await exportJWK(publicKey), alg: "RS256", kid: "fixture" };
  const issuer = "https://auth.openai.com", client = "oaiapp_fixture";
  let revoked = false, exchanges = 0;
  try {
    const start = new URL((await startCodexLogin(home, "reviewer")).url);
    const callback = new URL(start.searchParams.get("redirect_uri")!);
    callback.search = new URLSearchParams({ client_id: client, code: "fixture", state: start.searchParams.get("state")! }).toString();
    const idToken = await new SignJWT({ nonce: start.searchParams.get("nonce"), email: "fixture@example.test" })
      .setProtectedHeader({ alg: "RS256", kid: "fixture" }).setSubject("test").setAudience(client)
      .setExpirationTime("1h").setIssuer(issuer).sign(privateKey);
    globalThis.fetch = Object.assign(async (req: URL | RequestInfo, options?: RequestInit) => {
      const url = new URL(req instanceof Request ? req.url : req);
      if (url.origin !== issuer) throw Error("Unexpected outbound URL");
      if (url.pathname.endsWith("openid-configuration")) return Response.json({ issuer, jwks_uri: issuer + "/keys", revocation_endpoint: issuer + "/revoke" });
      if (url.pathname === "/keys") return Response.json({ keys: [jwk] });
      const fields = options?.body as URLSearchParams;
      if (url.pathname === "/revoke") { revoked = fields.get("token") === "rotated"; return new Response(); }
      exchanges++;
      expect(fields.get("client_id")).toBe(client);
      if (fields.get("grant_type") === "refresh_token") {
        expect(fields.get("refresh_token")).toBe("renewable");
        return Response.json({ access_token: "renewed", refresh_token: "rotated", token_type: "Bearer", expires_in: 3600 });
      }
      expect(createHash("sha256").update(fields.get("code_verifier")!).digest("base64url")).toBe(start.searchParams.get("code_challenge")!);
      return Response.json({ access_token: "initial", refresh_token: "renewable", token_type: "Bearer", id_token: idToken,
        scope: "openid chatgpt.tokens.use.direct", expires_in: 10 });
    }, { preconnect: original.preconnect });
    expect(await (await original(callback)).text()).toContain("Connected");
    expect(getCodexLoginStatus(home, "reviewer").state).toBe("connected");
    expect(await Promise.all([accessToken(home, "reviewer"), accessToken(home, "reviewer")])).toEqual(["renewed","renewed"]);
    expect(exchanges).toBe(2);
    expect(statSync(join(home, "agent-auth", createHash("sha256").update("reviewer").digest("hex") + ".json")).mode & 0o777).toBe(0o600);
    await disconnectCodexLogin(home, "reviewer");
    expect(revoked).toBe(true);
    expect(getCodexLoginStatus(home, "reviewer").state).toBe("disconnected");
    const again = new URL((await startCodexLogin(home, "reviewer")).url);
    expect(again.searchParams.get("client_id")).toBe(client);
  } finally {
    try { await disconnectCodexLogin(home, "reviewer"); } finally { globalThis.fetch = original; rmSync(home, { recursive: true, force: true }); }
  }
});

test("a text-only model rejecting the tool schema is retried without tools for the connection probe", async () => {
  const requests: any[] = [];
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    const request = await req.json() as any;
    requests.push(request);
    if (request.tools?.length) return Response.json({ error: { message: "Tool calling unavailable" } }, { status: 400 });
    return stream({ content: "ready" }, "stop");
  } });
  try {
    expect(await testAgentConnection({ id: "test", kind: "compatible", name: "Text", baseUrl: server.url.href, model: "fixture" }, tmpdir()))
      .toMatchObject({ ok: true, toolCalling: false });
    expect(requests.length).toBe(2);
  } finally { server.stop(true); }
});

test("native session state resumes only after completion for the same provider, connection, model and tool scope", async () => {
  const { workspace } = await import("./shared");
  const home = mkdtempSync(join(tmpdir(), "preflight-native-state-"));
  const input = { home, connection: { id: "one", name: "Codex", kind: "codex" as const },
    messages: [], tools: {}, signal: new AbortController().signal, emit() {} };
  try {
    const first = workspace(input);
    first.commit("thread-id");
    first.close();
    const other = workspace({ ...input, connection: { ...input.connection, id: "another" }, sessionId: "thread-id" });
    expect(other.resumed).toBe(false);
    other.close();
    const resumed = workspace({ ...input, sessionId: "thread-id" });
    expect(resumed.resumed).toBe(true);
    expect(resumed.cwd).toBe(first.cwd);
    resumed.close();
    const interrupted = workspace({ ...input, sessionId: "thread-id" });
    expect(interrupted.resumed).toBe(false);
    expect(interrupted.cwd).not.toBe(first.cwd);
    interrupted.close();
  } finally { rmSync(home, { recursive: true, force: true }); }
});
