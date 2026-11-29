import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { agentExecutable, execute, instructions, prompt, workspace, type AgentRunInput } from "./shared";

const disabled = ["shell_tool", "unified_exec", "code_mode", "code_mode_host", "browser_use", "computer_use", "apps", "plugins", "multi_agent", "skill_search", "view_image", "workspace_dependencies", "goals", "tool_suggest", "plugin_discovery_prefetch"];

export function codexLaunch(base = "https://api.openai.com/v1") {
  const config = ['model_provider="preflight_openai"', 'model_providers.preflight_openai.name="OpenAI"',
    'model_providers.preflight_openai.base_url=' + JSON.stringify(base),
    'model_providers.preflight_openai.env_key="ACCESS_TOKEN"', 'model_providers.preflight_openai.wire_api="responses"',
    'model_providers.preflight_openai.requires_openai_auth=false', 'model_providers.preflight_openai.supports_websockets=false',
    'web_search="disabled"', 'project_doc_max_bytes=0', 'shell_environment_policy.inherit="none"',
    'features.skip_host_skill_discovery=true', ...disabled.map(key => "features." + key + "=false")];
  return ["app-server", "--listen", "stdio://", "--strict-config", ...config.flatMap(value => ["-c", value])];
}

export async function runCodex(input: AgentRunInput) {
  const cli = agentExecutable("codex");
  if (!cli) throw Error("Install the Codex CLI to use Codex App Server.");
  const key = input.connection.apiKey;
  if (!key) throw Error("Enter an OpenAI API key for Codex App Server.");
  input.signal.throwIfAborted();
  const sandbox = workspace(input);
  const child = spawn(cli, codexLaunch(), { cwd: sandbox.cwd, env: { ...sandbox.env, CODEX_HOME: sandbox.dir, ACCESS_TOKEN: key },
    stdio: ["pipe", "pipe", "ignore"] });
  const lines = createInterface({ input: child.stdout });
  const pending = new Map<number, ReturnType<typeof Promise.withResolvers<any>>>();
  const turn = Promise.withResolvers<void>();
  // Events may complete or the process may fail while a request is still pending.
  void turn.promise.catch(() => {});
  let seq = 0, threadId = "", closed = false;
  const send = (value: unknown) => child.stdin.write(JSON.stringify(value) + "\n");
  const fail = () => {
    closed = true;
    const error = Error(input.signal.aborted ? "Run cancelled." : "Codex App Server ended before completing the request.");
    for (const req of pending.values()) req.reject(error);
    pending.clear();
    turn.reject(error);
  };
  const stop = () => { fail(); child.kill("SIGKILL"); };
  const request = (method: string, params: object) => {
    if (closed) throw Error("Codex App Server is unavailable.");
    const req = Promise.withResolvers<any>();
    pending.set(++seq, req);
    send({ id: seq, method, params });
    return req.promise;
  };
  async function receive(line: string) {
    const msg = JSON.parse(line);
    if (!msg.method) {
      const req = pending.get(msg.id);
      if (!req) return;
      pending.delete(msg.id);
      if (msg.error) req.reject(Error("Codex rejected the request. Check the installed CLI version, model and account access."));
      else req.resolve(msg.result);
      return;
    }
    const p = msg.params;
    if (msg.id !== undefined) {
      if (msg.method !== "item/tool/call" || !threadId || p.threadId !== threadId || p.namespace) {
        send({ id: msg.id, error: { code: -32601, message: "Unavailable in Preflight." } });
        return;
      }
      let success = false, text = "Review tool failed.";
      try { text = JSON.stringify(await execute(input, p.callId, p.tool, p.arguments)) ?? "null"; success = true; } catch {}
      if (!closed) send({ id: msg.id, result: { success, contentItems: [{ type: "inputText", text }] } });
    } else if (threadId && p?.threadId === threadId) {
      if (msg.method === "item/agentMessage/delta") input.emit({ type: "text", text: p.delta });
      if (msg.method === "turn/completed") {
        if (p.turn.status === "completed") turn.resolve();
        else turn.reject(Error("Codex could not complete the turn. Check your model, connection and usage limits."));
      }
    }
  }
  child.on("error", fail); child.on("exit", fail); child.stdin.on("error", fail);
  lines.on("line", line => { void receive(line).catch(stop); });
  input.signal.addEventListener("abort", stop, { once: true });
  try {
    input.signal.throwIfAborted();
    await request("initialize", { clientInfo: { name: "Preflight", title: "Preflight", version: "0.2.0" }, capabilities: { experimentalApi: true } });
    send({ method: "initialized" });
    const thread = await request(sandbox.resumed ? "thread/resume" : "thread/start", {
      model: input.connection.model || undefined, cwd: sandbox.cwd, approvalPolicy: "never", sandbox: "read-only",
      runtimeWorkspaceRoots: [], baseInstructions: instructions,
      ...(sandbox.resumed ? { threadId: input.sessionId } : { environments: [], selectedCapabilityRoots: [], ephemeral: false,
      dynamicTools: Object.entries(input.tools).map(([name, tool]) => ({ type: "function", name, description: tool.description, inputSchema: tool.schema })) })
    });
    if (thread.instructionSources?.length || thread.sandbox?.type !== "readOnly" || thread.sandbox.networkAccess !== false || thread.approvalPolicy !== "never")
      throw Error("Codex could not establish an isolated review thread.");
    threadId = thread.thread.id;
    const mcp = await request("mcpServerStatus/list", { threadId, limit: 1, detail: "toolsAndAuthOnly" });
    if (!Array.isArray(mcp.data) || mcp.data.length || mcp.nextCursor)
      throw Error("Codex reports external MCP servers in this review thread.");
    input.emit({ type: "session", id: threadId, model: thread.model });
    await request("turn/start", { threadId, environments: [], input: [{ type: "text", text: sandbox.resumed ? input.messages.at(-1)!.text : prompt(input), text_elements: [] }] });
    await turn.promise;
    sandbox.commit(threadId);
  } finally {
    input.signal.removeEventListener("abort", stop); lines.close();
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      const exited = new Promise<void>(resolve => child.once("close", () => resolve()));
      child.kill("SIGKILL"); await exited;
    }
    sandbox.close();
  }
}
