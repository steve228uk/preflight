import { accessToken } from "./oauth";
import { execute, instructions, type AgentRunInput } from "./shared";

const base = "https://api.openai.com/v1";
const toolNamespace = "preflight";
const safeId = (value: unknown): value is string => typeof value === "string" && /^[\w.:-]{1,150}$/.test(value);

type ProviderError = { code?: unknown; param?: unknown };
type ResponseItem = {
  type: string; namespace?: string; name?: string; call_id?: string; arguments?: string;
  content?: { type: string; text?: string; refusal?: string }[];
};
type ResponseEvent = {
  type: string; delta?: string; code?: unknown; param?: unknown;
  response?: { model?: string; output?: ResponseItem[]; error?: ProviderError };
};

function chatgptError(response: Response, error?: ProviderError) {
  let message: string;
  switch (error?.code) {
    case "subscription_sharing_usage_limit_exceeded":
      return Error("This connection reached its ChatGPT plan usage limit. Check Usage in ChatGPT settings.");
    case "subscription_sharing_user_not_eligible":
      return Error("The selected ChatGPT account or workspace cannot share plan usage with Preflight.");
    case "subscription_sharing_invalid_user":
    case "chatpass_v2_scope_not_authorized":
    case "chatpass_v2_invalid_authorization_context":
      return Error("ChatGPT rejected this connection’s permissions. Reconnect with ChatGPT.");
    case "subscription_sharing_usage_unavailable":
    case "subscription_sharing_user_unavailable":
      return Error("ChatGPT plan usage is temporarily unavailable. Try again later.");
    case "model_not_found":
      return Error("This model is unavailable on the connected ChatGPT plan. Choose another model in Agents settings.");
    case "subscription_sharing_unsupported_capability":
      message = "The ChatGPT subscription does not support this request";
      break;
    default:
      if (response.status === 401) return Error("ChatGPT rejected this sign-in. Reconnect with ChatGPT.");
      if (response.status === 429) return Error("ChatGPT is rate limiting this connection. Try again later.");
      if (response.status === 403) return Error("ChatGPT denied plan access for this request. Check your account and workspace permissions.");
      message = response.ok ? "ChatGPT could not complete the response" : `ChatGPT rejected the request (HTTP ${response.status})`;
  }
  const param = error?.param;
  const requestId = response.headers.get("x-request-id");
  const details = [safeId(param) ? param : "", safeId(requestId) ? "request " + requestId : ""].filter(Boolean);
  return Error(message + (details.length ? " (" + details.join(", ") + ")." : "."));
}

async function request(path: "/models" | "/responses", token: string, signal: AbortSignal, body?: object) {
  let response: Response;
  try {
    response = await fetch(base + path, {
      signal, redirect: "error",
      headers: { Authorization: "Bearer " + token, ...(body && { "Content-Type": "application/json" }) },
      ...(body && { method: "POST", body: JSON.stringify(body) }),
    });
  } catch {
    signal.throwIfAborted();
    throw Error("Could not reach ChatGPT. Check your network and try again.");
  }
  if (!response.ok) {
    const result = await response.json().catch(() => null) as { error?: ProviderError } | null;
    throw chatgptError(response, result?.error);
  }
  return response;
}

export async function chatgptModels(token: string, signal: AbortSignal) {
  const response = await request("/models", token, signal);
  const data = await response.json().catch(() => null) as {
    models?: { visibility?: string; slug?: string; display_name?: string }[];
  } | null;
  if (!Array.isArray(data?.models)) throw Error("ChatGPT did not return a model list.");
  return data.models.flatMap(model => model?.visibility === "list" && safeId(model.slug)
    ? [{ id: model.slug, name: typeof model.display_name === "string" ? model.display_name.slice(0, 100) : model.slug }] : []);
}

async function streamedOutput(response: Response, input: AgentRunInput) {
  // ChatGPT plan responses can omit Content-Type even while delivering SSE.
  // The parser still requires valid events and response.completed.
  const contentType = response.headers.get("content-type");
  if (!response.body || (contentType && !/^text\/event-stream(?:\s*;|$)/i.test(contentType)))
    throw Error("ChatGPT did not return a response stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "", eventData: string[] = [], streamed = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const raw of lines) {
        const line = raw.replace(/\r$/, "");
        if (line.startsWith("data:")) eventData.push(line.slice(5).replace(/^ /, ""));
        if (line || !eventData.length) continue;
        const data = eventData.join("\n");
        eventData = [];
        if (data === "[DONE]") continue;
        let event: ResponseEvent;
        try { event = JSON.parse(data); }
        catch { throw Error("ChatGPT returned an invalid response stream."); }
        if (event.type === "response.output_text.delta" || event.type === "response.refusal.delta") {
          if (typeof event.delta === "string" && event.delta) {
            streamed = true;
            input.emit({ type: "text", text: event.delta });
          }
        } else if (event.type === "response.completed" && Array.isArray(event.response?.output)) {
          return { ...event.response, output: event.response.output, streamed };
        } else if (event.type === "response.failed" || event.type === "error") {
          throw chatgptError(response, event.response?.error ?? event);
        } else if (event.type === "response.incomplete") {
          throw Error("ChatGPT stopped before completing the response. Try a shorter request.");
        }
      }
    }
    throw Error("The ChatGPT stream ended before completion.");
  } finally { await reader.cancel().catch(() => {}); }
}

export async function runChatgpt(input: AgentRunInput) {
  const token = await accessToken(input.home, input.connection.id);
  const model = input.connection.model || (await chatgptModels(token, input.signal))[0]?.id;
  if (!model) throw Error("No models are available on the connected ChatGPT plan.");
  const session = input.sessionId || crypto.randomUUID();
  const history: object[] = input.messages.map(({ role, text }) => ({ role, content: text }));
  const tools = Object.entries(input.tools).map(([name, spec]) => ({
    type: "function", name, description: spec.description, parameters: spec.schema, strict: false,
  }));
  const seen = new Set<string>();
  input.emit({ type: "session", id: session, model });
  for (let step = 0; step < 16; step++) {
    input.signal.throwIfAborted();
    const response = await request("/responses", token, input.signal, {
      model, instructions, input: history, include: ["reasoning.encrypted_content"], store: false, stream: true,
      ...(tools.length && { tools: [{ type: "namespace", name: toolNamespace, description: "Scoped Preflight review tools.", tools }] }),
    });
    const result = await streamedOutput(response, input);
    if (safeId(result.model)) input.emit({ type: "session", id: session, model: result.model });
    if (!result.streamed) {
      for (const item of result.output) {
        if (item.type !== "message") continue;
        for (const part of item.content ?? []) {
          const text = part.type === "output_text" ? part.text : part.type === "refusal" ? part.refusal : undefined;
          if (text) input.emit({ type: "text", text });
        }
      }
    }
    const calls = result.output.filter(item => item.type === "function_call");
    if (!calls.length) return;
    history.push(...result.output);
    for (const call of calls) {
      if (!safeId(call.call_id) || seen.has(call.call_id)) throw Error("ChatGPT returned an invalid tool call.");
      seen.add(call.call_id);
      let output = '{"error":"Unavailable review tool or invalid input."}';
      if (safeId(call.name) && (!call.namespace || call.namespace === toolNamespace)) {
        try { output = JSON.stringify(await execute(input, call.call_id, call.name, JSON.parse(call.arguments ?? ""))) ?? "null"; }
        catch { input.signal.throwIfAborted(); }
      }
      history.push({ type: "function_call_output", call_id: call.call_id, output });
    }
  }
  throw Error("ChatGPT reached the tool-call limit for this message.");
}
