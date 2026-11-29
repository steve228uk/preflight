import { runCompatible, ToolProbeRejected } from "./compatible";
import { runCodex } from "./codex";
import { runChatgpt } from "./chatgpt";
import { runClaude } from "./claude";
import type { AgentRunInput, RuntimeConnection } from "./shared";
export type { AgentRunInput, AgentRunEvent, RuntimeConnection } from "./shared";
export { compatibleBaseUrl } from "./compatible";
export { startCodexLogin, getCodexLoginStatus, disconnectCodexLogin } from "./oauth";
export { chatgptModels } from "./chatgpt";
export { accessToken } from "./oauth";

export async function runAgent(input: AgentRunInput) {
  input.signal.throwIfAborted();
  switch (input.connection.kind) {
    case "compatible": return runCompatible(input);
    case "codex": return input.connection.apiKey ? runCodex(input) : runChatgpt(input);
    case "claude": return runClaude(input);
    default: throw Error("Unsupported agent provider.");
  }
}

export async function testAgentConnection(connection: RuntimeConnection, home: string, signal = AbortSignal.timeout(60_000)) {
  let toolCalling = false, text = "";
  const probe: AgentRunInput = { connection, home, signal, transient: true, emit: e => { if (e.type === "text") text += e.text; },
    messages: [{ role: "user", text: "Test this connection. Call preflight_ping once, then answer ready." }],
    tools: { preflight_ping: { description: "Return a fixed connection-test result.", schema: { type: "object", properties: {}, additionalProperties: false },
      run: async () => { toolCalling = true; return { ready: true }; } } } };
  try { await runAgent(probe); }
  catch (error) {
    if (!(error instanceof ToolProbeRejected) || connection.kind !== "compatible") throw error;
    text = "";
    toolCalling = false;
    await runAgent({ ...probe, tools: {}, messages: [{ role: "user", text: "Test this text connection. Reply ready." }] });
  }
  if (!toolCalling && !text.trim()) throw Error("The provider returned no text or tool calls.");
  return { ok: true as const, toolCalling, message: toolCalling ? "Connected. Tool calling verified." : "Connected. The model did not call the test tool." };
}
