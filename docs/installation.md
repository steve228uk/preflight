# Install Preflight

Choose the package for the computer running your chat app. The macOS Apple Silicon target is `darwin-arm64`. Each desktop package includes the Preflight executable. You can review a Bitbucket Cloud pull request without installing Bun, choosing a checkout, or creating a Preflight account.

## ChatGPT Desktop and Codex

1. Extract `preflight-chatgpt-marketplace-darwin-arm64.tar.gz` into a folder you intend to keep. It contains `install.sh` and `chatgpt-marketplace/`.
2. In that folder, run `sh install.sh --chatgpt`. With a current Codex CLI, the installer registers the private marketplace and installs Preflight. It also installs the standalone CLI in `~/.local/bin`. Use `--bin-dir DIRECTORY` to choose a different location.
3. Reopen the desktop app and choose **… → Preflight** in the sidebar to open the saved review inbox. Reviews are grouped by project. Open **Overview** to read or edit the Markdown summary, or **Changes** to filter files and read their saved diffs. Select a line to read its discussion, post a comment, or reply. These messages stay in the private Preflight review and appear there under **Preflight app**. Choose **Review this** when you want the agent to review it. You can also mention Preflight in a local chat. If the installer reports manual setup, open the extracted marketplace as a local workspace in ChatGPT Desktop, open the Plugins Directory and install **Preflight** from its local catalog. Your client must support local plugins. [OpenAI local plugins](https://developers.openai.com/plugins/build/plugins)

## Claude Desktop

Open **Settings → Desktop app → Extensions → Advanced settings → Install Extension** and choose `preflight-claude-darwin-arm64.mcpb`. Some versions place Advanced settings under **Manage**. Enable Preflight and open a new chat. The extension’s configuration lets you select the local port and data directory. The defaults share the same reviews as the standalone desk and ChatGPT Desktop. [Claude Desktop extensions](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop)

## Your first review

1. Ask **“Show Preflight settings.”** Choose **Balanced**, **Correctness**, or **Test coverage**. This preference is saved locally and applies to subsequent review requests.
2. Choose **Open connection settings** on the settings card, then connect Bitbucket in the local browser window. Enter a scoped Bitbucket API token with read access to your user, workspaces, repositories and pull requests. You can also choose to sign in with the Atlassian email associated with that token. [Create a Bitbucket API token](https://support.atlassian.com/bitbucket-cloud/docs/create-an-api-token/)
3. Paste a Bitbucket Cloud pull request URL into chat and ask Preflight to open it. Choose **Review this** on the resulting card or ask the agent to summarize the changes, flag findings and comment in Preflight. The host may ask you to confirm the follow-up. The local Bitbucket connection reads PRs. Comments and replies from this flow stay in Preflight.

Clients with tool support can use the same operations in conversation if an interactive card is unavailable. The desktop apps share `~/.preflight` and port `4848` by default. Review data requested by a chat becomes available to that chat host. The forge token stays in the local desk.

## Standalone CLI

Extract `preflight-cli-darwin-arm64.tar.gz` and run `sh install.sh` in the extracted directory. Run `~/.local/bin/preflight open` to open the desk. For a client that accepts a custom stdio MCP server, use the installed executable’s absolute path as the command and `mcp` as its only argument. Set `PREFLIGHT_HOME` and `PREFLIGHT_PORT` if you want a separate local instance. Local checkout reviews also need Git.

In the desktop app, **Settings → MCP setup** prepares the same server connection. Choose **Codex** or **Claude Code** to copy an install command, or choose **Claude Desktop** or **Other** for a JSON configuration. Keep the executable at the displayed path. The workspace variables select the same reviews when the client launches its stdio process.

## ChatGPT on the web

A personal ChatGPT web connection can reach the local desk through OpenAI’s Secure MCP Tunnel. This requires a workspace that allows custom MCP servers, a tunnel and a restricted runtime key. It grants access to the desk of the local user running the tunnel. Use it as a single-owner connection. The CLI archive includes `connect-chatgpt.sh`.

1. Create a tunnel in OpenAI Platform and install its `tunnel-client`. Put the installed Preflight CLI on PATH.
2. Run `sh connect-chatgpt.sh init YOUR_TUNNEL_ID`. Supply the runtime key to the tunnel client through the `CONTROL_PLANE_API_KEY` environment variable. Run `sh connect-chatgpt.sh doctor`, then `sh connect-chatgpt.sh run`.
3. In ChatGPT, add a **custom MCP server**, select **Tunnel**, choose the corresponding tunnel and select **No authentication** for this private local server. Keep the tunnel process running while using the plugin. [OpenAI tunnel setup](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) · [Custom MCP servers](https://developers.openai.com/api/docs/guides/custom-mcp-server)

## Verify, update and remove

The release includes a SHA-256 manifest. With all four downloaded archives in the same directory as the trusted manifest, run `shasum -a 256 -c SHA256SUMS-darwin-arm64.txt` before extracting them.

To update, run `preflight stop` for the running workspace, install the new package using the same method and reopen the client. For an earlier release running in a terminal, use Ctrl-C there. For an earlier background daemon on macOS, quit its `preflight serve` process in Activity Monitor. Keep the same workspace settings to retain your reviews. To remove a plugin, uninstall it in the host’s plugin or extension settings. The local review database remains available to other clients.

## Build a release

From a checkout with Bun installed, run:

```sh
bun install --frozen-lockfile
bun run release:package
```

The packages and checksums are written to `dist/release/` for the current platform and architecture. The `.zip` is the portable ChatGPT plugin submission bundle. Use the marketplace tarball for a private install. To package a separately signed native binary, run `bun scripts/package-release.ts --binary /absolute/path/to/preflight`.

The local macOS build carries an ad-hoc signature. Public distribution still needs a Developer ID and notarization workflow, and public listing of a desktop-only ChatGPT plugin requires OpenAI partner approval. [OpenAI desktop-only submission](https://developers.openai.com/plugins/deploy/desktop-only)


## macOS review app

On an Apple Silicon Mac running macOS 13 or later, extract `Preflight-macos-arm64.zip` and drag **Preflight.app** into Applications, or open the DMG and drag the app to its Applications shortcut. Launch it in Finder. The app shares your configured local daemon, reviews and connections with the CLI. Quitting or force-quitting the app shuts down a daemon started by that app. If the CLI or MCP already started the daemon, it stays available.

From a checkout with Bun, Rust and Xcode command-line tools installed, build the local ad-hoc signed app, ZIP and optional DMG with the following commands. Select Xcode 26 or later to compile the layered Light and Dark icon. Builds using standalone command-line tools use the white Iris Fold image for the classic icon.

```sh
bun install --frozen-lockfile
PREFLIGHT_DMG=1 bun run desktop:package
open dist/desktop/Preflight.app
```

For distribution, use a configured Developer ID Application identity and an existing notarization keychain profile on the release Mac. The following commands build, sign and notarize the DMG. Wait for an **Accepted** result before stapling.

```sh
PREFLIGHT_SIGN_IDENTITY='Developer ID Application: YOUR NAME (TEAMID)' PREFLIGHT_DMG=1 bun run desktop:package
xcrun notarytool submit dist/desktop/Preflight-macos-arm64.dmg --keychain-profile PREFLIGHT_RELEASE --wait
xcrun stapler staple dist/desktop/Preflight-macos-arm64.dmg
xcrun stapler validate dist/desktop/Preflight-macos-arm64.dmg
spctl --assess --type open --context context:primary-signature --verbose dist/desktop/Preflight-macos-arm64.dmg
```

For ZIP distribution, staple the accepted app and regenerate its archive as described in the [desktop build guide](../desktop/README.md).

### Claude Desktop Code activity

Preflight’s built-in Claude terminal loads the bundled plugin for that session automatically. To enable session, prompt and tool activity from a separate **local Code** session in Claude Desktop, opt into the bundled marketplace. First move the app to a permanent location. Ensure the Desktop Code environment’s `PATH` includes a directory containing the matching `preflight` executable, such as `/Applications/Preflight.app/Contents/Helpers`. Keep the existing PATH entries for other tools. A custom Preflight workspace also needs the same `PREFLIGHT_HOME` and `PREFLIGHT_PORT` as the app.

With the app in Applications, these commands register its local marketplace and install the plugin for your Claude Code user account.

```sh
claude plugin marketplace add /Applications/Preflight.app/Contents/Resources
claude plugin install preflight@preflight-desktop
```

Open a new local Claude Desktop Code session, check **Plugins → Manage plugins** for Preflight, then send the prepared handoff prompt to link it to the review. The hooks report supported lifecycle events after linking. [Claude Desktop plugins](https://code.claude.com/docs/en/desktop#install-plugins) · [Claude Code local marketplaces](https://code.claude.com/docs/en/plugin-marketplaces)
