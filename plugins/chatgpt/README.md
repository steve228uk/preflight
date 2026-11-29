# Preflight for ChatGPT

## ChatGPT Desktop

With the packaged marketplace release, extract it to a permanent directory. From the directory containing `install.sh` and `chatgpt-marketplace/`, run `sh install.sh --chatgpt`. With a current Codex CLI, this registers the local marketplace and installs the plugin. Follow the installer’s instructions for manual installation on older clients.

To produce the same plugin from a checkout, build the native Preflight binary and package it for the current machine.

```sh
bun run build
bun scripts/package-chatgpt.ts
```

For a private installation, put the generated `dist/release/chatgpt-marketplace` directory in a stable location on the same platform and architecture. Register the directory as a local marketplace with the Codex CLI. From the repository root, if keeping the release directory in place, run:

```sh
codex plugin marketplace add ./dist/release/chatgpt-marketplace
```

Restart ChatGPT Desktop, open the Plugins Directory, select the **Preflight** marketplace, install **Preflight** from the local marketplace and open **… → Preflight** in the sidebar. The inbox opens without a prompt. You can also mention Preflight in a local chat. The catalog lives under `.agents/plugins/marketplace.json` in the marketplace directory. OpenAI supports registering a local marketplace directory by filesystem path. [OpenAI local plugin guide](https://developers.openai.com/plugins/build/plugins)

The sibling `preflight-chatgpt-<platform>-<arch>.zip` contains the portable plugin, executable, review skill, and approved branding. If you have only the ZIP, choose a stable empty directory, create `.agents/plugins` and `plugins/preflight` inside it, and extract the ZIP into `plugins/preflight` with `unzip`. Save this catalog as `.agents/plugins/marketplace.json` and register that directory using its new path.

```json
{
  "name": "preflight-local",
  "interface": { "displayName": "Preflight" },
  "plugins": [{
    "name": "preflight",
    "source": { "source": "local", "path": "./plugins/preflight" },
    "policy": { "installation": "AVAILABLE", "authentication": "ON_INSTALL" },
    "category": "Developer Tools"
  }]
}
```

The bundled server runs locally using the same Preflight data as the desk. Each machine connects its own forge account under **Settings → Connections**. Public directory submission of a local MCP package requires an approved OpenAI partner organization, identity verification and a clean desktop installation test. [Desktop-only submission](https://developers.openai.com/plugins/deploy/desktop-only) · [Archive limits](https://developers.openai.com/plugins/deploy/submission-errors)

## Private ChatGPT web connection

Use a Secure MCP Tunnel for a personal ChatGPT custom plugin backed by your own desk. Requests pass through OpenAI and run with the local desk owner's agent access. Keep this connection and its tools private to that owner. Shared workspace access requires per-user authentication and authorization at the server.

1. In OpenAI Platform tunnel settings, create or select a tunnel associated with the target ChatGPT workspace. Creating one requires **Tunnels Read + Manage**. The operator and restricted runtime key require **Tunnels Read + Use**. The workspace must allow custom MCP servers.
2. Install OpenAI's supported `tunnel-client` and put the compiled `preflight` on PATH. Use `tunnel-client help quickstart` to inspect the installed client. Supply the restricted runtime key through `CONTROL_PLANE_API_KEY` in your local environment. [Secure MCP Tunnel setup](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)
3. On macOS or Linux, run the helper from this repository. The dry run prints the commands without contacting OpenAI. Use a distinct `PREFLIGHT_TUNNEL_PROFILE` if you already have a profile named `preflight`. Replace `YOUR_TUNNEL_ID` with the ID from Platform.

   ```sh
   scripts/connect-chatgpt.sh --dry-run
   scripts/connect-chatgpt.sh init YOUR_TUNNEL_ID
   scripts/connect-chatgpt.sh doctor
   scripts/connect-chatgpt.sh run
   ```

4. Leave the tunnel process running. In ChatGPT on the web, open **Plugins → + → Add custom MCP server**. Select **Tunnel**, choose the matching ID, and select **No authentication** for this single-owner stdio server. Install the resulting personal plugin and call `list_reviews`. Stop the tunnel with Ctrl-C. [Connect a custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server)

For a Bitbucket PR, pass its URL to `import_bitbucket_pr`. The tool returns an immutable snapshot ID that ChatGPT can use to read the diff, summarize it and discuss private findings.
