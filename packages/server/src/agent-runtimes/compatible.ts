import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { APICallError, streamText, stepCountIs, jsonSchema, dynamicTool, type JSONSchema7 } from "ai";
import { execute, instructions, type AgentRunInput } from "./shared";

export function compatibleBaseUrl(value?: string | null) {
  const url = new URL(value || "https://api.openai.com/v1");
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
      url.username || url.password || url.search || url.hash) throw Error("Use HTTPS or a loopback HTTP API endpoint without embedded credentials.");
  return url.href.replace(/\/$/, "");
}
export class ToolProbeRejected extends Error {}

export async function runCompatible(input: AgentRunInput) {
  const { connection } = input;
  if (!connection.model) throw Error("Choose a model for this connection.");
  const baseURL = compatibleBaseUrl(connection.baseUrl);
  const provider = createOpenAICompatible({
    name: "preflight-compatible", baseURL,
    apiKey: connection.apiKey || undefined,
    fetch: Object.assign((url: RequestInfo | URL, options?: RequestInit) => fetch(url, { ...options, redirect: "error" }), { preconnect: fetch.preconnect })
  });
  const tools = Object.fromEntries(Object.entries(input.tools).map(([name, spec]) => [
    name, dynamicTool({ description: spec.description, inputSchema: jsonSchema(spec.schema as JSONSchema7),
      execute: (args, { toolCallId }) => execute(input, toolCallId, name, args) })
  ]));
  const session = input.sessionId || crypto.randomUUID();
  input.emit({ type: "session", id: session, model: connection.model });
  const stream = streamText({ model: provider.chatModel(connection.model), tools, system: instructions,
    messages: input.messages.map(m => ({ role: m.role, content: m.text })),
    maxRetries: 0, streamRetries: 0, abortSignal: input.signal, stopWhen: stepCountIs(16), onError: () => {} });
  for await (const part of stream.fullStream) {
    if (part.type === "text-delta") input.emit({ type: "text", text: part.text });
    if (part.type === "finish-step" && part.response.modelId) input.emit({ type: "session", id: session, model: part.response.modelId });
    if (part.type === "error") {
      const message = "The model endpoint rejected the request or returned an invalid stream. Check its URL, key, model and tool support.";
      if (input.transient && APICallError.isInstance(part.error) && [400, 422, 501].includes(part.error.statusCode ?? 0)) throw new ToolProbeRejected(message);
      throw Error(message);
    }
    if (part.type === "abort") throw Error("Run cancelled.");
  }
  input.signal.throwIfAborted();
}
