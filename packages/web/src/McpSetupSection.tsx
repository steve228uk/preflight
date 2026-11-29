import { useEffect, useRef, useState } from "react";
import { Copy } from "lucide-react";
import { request } from "./data-source";
import "./mcp-setup.css";

type Launch = {
  command: string;
  args: string[];
  env: { PREFLIGHT_HOME: string; PREFLIGHT_PORT: string };
};
type Client = "codex" | "claude-code" | "claude-desktop" | "other";

const instructions: Record<Client, string> = {
  codex: "Run this command in Terminal, then reopen Codex.",
  "claude-code": "Run this command in Terminal, then open a new Claude Code session.",
  "claude-desktop": "Add the Preflight entry under mcpServers in claude_desktop_config.json, then restart Claude Desktop.",
  other: "Add the Preflight entry to your client's local stdio MCP configuration.",
};

function quote(value: string) {
  return "'" + value.replaceAll("'", "'\"'\"'") + "'";
}

function setupText(client: Client, launch: Launch) {
  const env = {
    PREFLIGHT_HOME: launch.env.PREFLIGHT_HOME,
    PREFLIGHT_PORT: launch.env.PREFLIGHT_PORT,
  };
  const flags = Object.entries(env).map(([key, value]) => "--env " + quote(key + "=" + value)).join(" ");
  const command = [launch.command, ...launch.args].map(quote).join(" ");
  if (client === "codex") return `codex mcp add ${flags} preflight -- ${command}`;
  if (client === "claude-code") return `claude mcp add --transport stdio --scope user preflight ${flags} -- ${command}`;
  return JSON.stringify({ mcpServers: { preflight: { command: launch.command, args: launch.args, env } } }, null, 2);
}

export function McpSetupSection() {
  const [client, setClient] = useState<Client>("codex");
  const [launch, setLaunch] = useState<Launch | null>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);
  const output = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let current = true;
    request<Launch | null>("/integrations/mcp")
      .then(value => { if (current) setLaunch(value); })
      .catch(() => { if (current) setError("Could not load MCP setup."); });
    return () => { current = false; };
  }, [attempt]);

  const cli = client === "codex" || client === "claude-code";
  const text = launch ? setupText(client, launch) : "";
  const label = cli ? "Setup command" : "MCP configuration";

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("Copied.");
    } catch {
      output.current?.focus({ preventScroll: true });
      output.current?.select();
      setNotice("Text selected. Use your copy shortcut to copy it.");
    }
  }

  return (
    <section id="mcp-setup" className="settings-section mcp-setup" aria-labelledby="mcp-setup-heading">
      <h2 id="mcp-setup-heading">MCP setup</h2>
      {error ? (
        <div className="mcp-setup-actions">
          <p role="alert">{error}</p>
          <button className="button small" type="button" onClick={() => { setError(""); setAttempt(value => value + 1); }}>
            Retry
          </button>
        </div>
      ) : launch === undefined ? (
        <p className="muted" role="status">Loading setup…</p>
      ) : launch === null ? (
        <p className="muted">Open Preflight from its macOS app or an installed Preflight executable to generate MCP setup.</p>
      ) : (
        <>
          <label className="settings-row">MCP client
            <select value={client} onChange={event => { setClient(event.target.value as Client); setNotice(""); }}>
              <option value="codex">Codex</option>
              <option value="claude-code">Claude Code</option>
              <option value="claude-desktop">Claude Desktop</option>
              <option value="other">Other</option>
            </select>
          </label>
          <p>{instructions[client]}</p>
          <textarea ref={output} className="mcp-setup-output" value={text} readOnly aria-label={label}
            rows={cli ? 3 : 9} spellCheck={false} />
          <div className="mcp-setup-actions">
            <button className="button small" type="button" onClick={() => void copy()}>
              <Copy size={14} aria-hidden="true" />{cli ? "Copy command" : "Copy configuration"}
            </button>
            {notice && <p className="muted" role="status">{notice}</p>}
          </div>
          <p className="muted">Ask your client to “Show Preflight settings” to check the connection. Interactive panels require MCP Apps support.</p>
        </>
      )}
    </section>
  );
}
