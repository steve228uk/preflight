import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testAgentConnection } from "./index";

function responseStream(...events: object[]) {
  return new Response(new TextEncoder().encode(events.map(event =>
    "event: response\r\ndata: " + JSON.stringify(event) + "\r\n\r\n").join("")));
}

test("ChatGPT subscription chooses an account model, calls a scoped tool and reports streamed plan limits", async () => {
  const home = mkdtempSync(join(tmpdir(), "preflight-plan-"));
  const originalFetch = globalThis.fetch;
  const connection = { id: "subscription", kind: "codex" as const, name: "ChatGPT" };
  const signal = AbortSignal.timeout(5000);
  const authDir = join(home, "agent-auth");
  mkdirSync(authDir);
  writeFileSync(join(authDir, createHash("sha256").update(connection.id).digest("hex") + ".json"),
    JSON.stringify({ grant: { access: "fixture-token", expires: Date.now() + 600_000 } }));
  let limited = false;
  let responses = 0;
  const call = { type: "function_call", namespace: "preflight", name: "preflight_ping", call_id: "call_fixture", arguments: "{}" };
  const reasoning = { type: "reasoning", id: "rs_fixture", encrypted_content: "fixture-context", summary: [] };
  try {
    globalThis.fetch = Object.assign(async (req: URL | RequestInfo, options?: RequestInit) => {
      const url = new URL(req instanceof Request ? req.url : req);
      expect(url.origin).toBe("https://api.openai.com");
      expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer fixture-token");
      expect(options?.redirect).toBe("error");
      if (url.pathname === "/v1/models") return Response.json({ models: [
        { visibility: "hidden", slug: "hidden" },
        { visibility: "list", slug: "plan-model", display_name: "Plan model" },
      ] });
      expect(url.pathname).toBe("/v1/responses");
      responses++;
      const body = JSON.parse(String(options?.body));
      expect(body).toMatchObject({
        model: "plan-model", store: false, stream: true,
        tools: [{ type: "namespace", name: "preflight", tools: [{ type: "function", name: "preflight_ping" }] }],
      });
      expect(body).not.toHaveProperty("previous_response_id");
      expect(body.input[0].role).toBe("user");
      if (limited) return responseStream({
        type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded" } },
      });
      if (responses === 1) return responseStream({ type: "response.completed", response: { output: [reasoning, call] } });
      expect(body.input.slice(1)).toEqual([reasoning, call, { type: "function_call_output", call_id: "call_fixture", output: '{"ready":true}' }]);
      return responseStream({ type: "response.output_text.delta", delta: "ready" },
        { type: "response.completed", response: { model: "plan-model", output: [] } });
    }, { preconnect: originalFetch.preconnect });
    expect(await testAgentConnection(connection, home, signal)).toMatchObject({ ok: true, toolCalling: true });
    expect(responses).toBe(2);
    limited = true;
    await expect(testAgentConnection(connection, home, signal)).rejects.toThrow("ChatGPT plan usage limit");
    expect(responses).toBe(3);
  } finally {
    globalThis.fetch = originalFetch;
    rmSync(home, { recursive: true, force: true });
  }
});
