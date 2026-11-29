import { createSdkMcpServer, query, tool, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { agentExecutable, execute, instructions, prompt, workspace, type AgentRunInput } from "./shared";

export async function runClaude(input: AgentRunInput) {
  const key = input.connection.apiKey;
  if (!key) throw Error("Configure an Anthropic API key for this connection.");
  const cli = agentExecutable("claude");
  if (!cli) throw Error("Install the Claude Code CLI to use the Claude Agent SDK.");
  const sandbox = workspace(input);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  input.signal.addEventListener("abort", cancel, { once: true });
  try {
    input.signal.throwIfAborted();
    const tools = Object.entries(input.tools).map(([name, spec]) => {
      const object = z.fromJSONSchema(spec.schema);
      if (!(object instanceof z.ZodObject)) throw Error("Review tools require object schemas.");
      return tool(name, spec.description, object.shape, async args => {
        const value = await execute(input, crypto.randomUUID(), name, args);
        return { content: [{ type: "text", text: JSON.stringify(value) ?? "null" }] };
      });
    });
    const server = createSdkMcpServer({ name: "review", alwaysLoad: true, tools });
    const sessionId = sandbox.resumed ? input.sessionId! : crypto.randomUUID();
    async function* messages(): AsyncGenerator<SDKUserMessage> {
      yield { type: "user", session_id: sessionId, parent_tool_use_id: null, message: { role: "user", content: sandbox.resumed ? input.messages.at(-1)!.text : prompt(input) } };
    }
    const conversation = query({ prompt: messages(), options: {
      pathToClaudeCodeExecutable: cli, cwd: sandbox.cwd, env: { ...sandbox.env, ANTHROPIC_API_KEY: key,
        CLAUDE_CONFIG_DIR: sandbox.dir, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" },
      extraArgs: { bare: null, restricted: null }, ...(sandbox.resumed ? { resume: sessionId } : { sessionId }), persistSession: true,
      systemPrompt: instructions, model: input.connection.model || undefined, maxTurns: 16,
      abortController: controller, includePartialMessages: true, settingSources: [], tools: [],
      mcpServers: { review: server }, strictMcpConfig: true, allowedTools: tools.map(t => "mcp__review__" + t.name),
      permissionMode: "dontAsk"
    } });
    let finished = false;
    try {
      for await (const event of conversation) {
        if (event.type === "system" && event.subtype === "init") {
          const allowed = new Set(tools.map(t => "mcp__review__" + t.name));
          if (event.tools.some(name => !allowed.has(name))) throw Error("Unexpected tools enabled in Claude runtime.");
          input.emit({ type: "session", id: event.session_id, model: event.model });
        }
        if (event.type === "stream_event" && event.event.type === "content_block_delta" && event.event.delta.type === "text_delta")
          input.emit({ type: "text", text: event.event.delta.text });
        if (event.type === "result") {
          if (event.subtype !== "success" || event.is_error) throw Error("Claude could not complete the request. Check the API key, model and usage limits.");
          finished = true;
        }
      }
      if (!finished) throw Error("Claude ended before the response completed.");
      sandbox.commit(sessionId);
    } finally { conversation.close(); }
  } finally { input.signal.removeEventListener("abort", cancel); sandbox.close(); }
}
