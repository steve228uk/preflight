# Preflight

A local review desk for ChatGPT, Claude and Codex. Open a Bitbucket pull request or a local diff, ask your agent what changed, and keep comments attached to the snapshot you reviewed.

## Install

On Apple Silicon, `bun run desktop:package` builds [Preflight.app](dist/desktop/Preflight.app) and a ZIP in `dist/desktop/`. Open the app from Finder to use the same workspace as the CLI and MCP integrations. See the [macOS installation and packaging guide](docs/installation.md).

The [installation guide](docs/installation.md) covers the ChatGPT Desktop plugin, Claude Desktop extension, standalone CLI and optional private ChatGPT web connection. From source, `bun install --frozen-lockfile` followed by `bun run release:package` produces native installers in `dist/release/`.

Once installed, ask **“Show Preflight settings”** to choose a review focus and connect Bitbucket. Paste a Bitbucket Cloud PR URL, then choose **Review this**.

## Run locally

Requires Bun and Git. Build the embedded React UI and standalone binary:

```sh
bun install
bun run build
./dist/preflight add /absolute/path/to/repository --base main --scope working
./dist/preflight open
```

Use `--scope committed` to review the branch's committed diff. `preflight serve` runs in the foreground. The daemon defaults to `127.0.0.1:4848`; `PREFLIGHT_PORT` changes it. Data lives in `~/.preflight`, overridable with `PREFLIGHT_HOME`. No hosted account is needed. For source development, run `bun run dev` after building the web UI.

The browser opens through a private bootstrap URL and receives an HttpOnly session cookie. CLI/MCP clients use a separate local agent credential. Keep `credentials.json` private. Human drafts are excluded from agent feedback until submission.

The [local API quick reference](docs/api.md) covers curl access and Markdown export.

## Documentation

- [Architecture and data flows](docs/architecture.md)
- [Next-agent handoff](docs/agent-handoff.md) and [repository guidance](AGENTS.md)
- [Agent setup](plugins/README.md) and [desktop handoff behavior](docs/handoff-integrations.md)
- [Deployment](docs/deployment.md), [API reference](docs/api.md), and [verification record](docs/verification.md)
- [UI decisions](docs/ui-refinement.md) and [brand assets with exact generation prompts](docs/brand/imagegen.md)

## Agent integrations

The desktop packages include the native MCP server. Claude Code and Codex also have developer integrations with lifecycle hooks. See [agent integrations](plugins/README.md).

In **Settings → MCP setup**, choose a client to copy an install command or a stdio configuration for this workspace. In clients that render MCP Apps, ask **“Show me the review”** to open its overview, changes and private discussion. Use **Expand** for full screen where supported and **Done with review** to prepare the submitted findings for that chat.

Agent capabilities are configurable in **Review settings**. Replying is enabled by default; resolution, approval and PR publication need explicit enablement. All agent actions retain their attribution. These local capabilities are workflow controls within the user's OS account.

**Ask agent** opens local chat beside the saved diff. Under **Settings → Agents**, choose **Subscription** for your ChatGPT plan or Claude Code, or **API** for Codex, Claude, and OpenAI-compatible endpoints. You can also edit the default prompts. The agent streams replies and tool activity. Confirm private summaries, findings, replies, reactions, checkout patches, and validation commands from the chat.

A connected ChatGPT account can choose from its plan's model list under **Edit**. API connections can **Load models** from the provider or accept a model ID. Claude Code subscriptions use the active session's `/model` picker.

Choose **Claude Code** under **Subscription** to prepare the task in your signed-in Claude Desktop app. The opt-in Claude Code plugin reports session activity and submits proposals back to Preflight. The macOS app can also open your installed Claude Code in a terminal pane with the bundled plugin. **Open in another app** retains editable Codex, Claude and Cursor handoffs and a copy option. [Handoff guide](docs/handoff-integrations.md)

Local branches do not need a PR to receive **Approve** or **Request changes**. Submitted feedback becomes available to the integration; configured lifecycle hooks surface it on the next interaction. The UI distinguishes feedback awaiting acknowledgement from feedback explicitly acknowledged by an agent/session. Opening a tool or reading feedback does not acknowledge it. Host hook support and installation differ; see the integration guide above.

## Review workspace

Open **Projects → Add Project** to register a local Git repository before it has reviews. From the project list you can pin it and choose a preset icon or emoji. Pinned projects also appear in the compact sidebar. Sort the expanded sidebar by recent activity or name, and collapse the **Needs my review** queue independently.

Open **New review → Choose folder** to select a local checkout, or enter its path. Starting a review from a registered project fills in its repository path. The local CLI and MCP can also register a checkout directly.

The sidebar expands to show projects and their reviews. **Needs my review** shows saved reviews awaiting attention. Filter the changed file list by path or regular expression. In **Settings → Review preferences**, enable **Mark files as viewed when moving to another file** to mark the file you leave.

To browse Bitbucket Cloud locally, open **Settings → Connections → Connect Bitbucket**. Enter a scoped Bitbucket API token with read access to your user, workspaces, repositories and pull requests. You can also choose to sign in with the Atlassian email associated with that token. The daemon keeps the token in an owner-only file under `PREFLIGHT_HOME`. Disconnecting removes the local copy. [Create a Bitbucket API token](https://support.atlassian.com/bitbucket-cloud/docs/create-an-api-token/).

Choose **View pull requests**, open a request or paste a Bitbucket Cloud PR URL, then click **Review this**. Preflight saves the PR diff locally and prepares a review request for Claude or Codex. The agent uses MCP to read the saved snapshot, summarize changes, flag specific lines, and comment or reply privately in Preflight. A local checkout is optional. The Bitbucket connection only reads from the provider.

You can also give a connected agent the PR URL directly. In a client that renders MCP Apps, **Review this** on the review card requests the walkthrough in the current chat. The terminal equivalent is `preflight import-pr <bitbucket-pr-url>`. Use the same local Preflight instance for the browser and the MCP integration. See [agent setup](plugins/README.md).

Opening the same active PR reuses its review. **Refresh from Bitbucket** captures the current source and destination commits. Previously saved snapshots and discussions remain accessible offline. Imports support unified diffs up to 2 MiB and 500 files.

The inbox lives at `/reviews`. Individual reviews and their overviews have shareable paths within the same workspace. The Files and Notes panels collapse independently. In **Settings → Review preferences**, choose the opening view, default diff layout, and whether to group test files into a collapsed section. You can override the layout for each review. In **Changes**, select a file header to collapse its diff, or use **Collapse all**.

Select **Discussion** to jump to review feedback. Click or drag line numbers to attach a comment to a line or range on one side of the diff. You can also comment on an entire file or the review. New private comments remain drafts until review submission. You can edit or delete your private comments and replies. Submitted revisions retain their original text in **Edit history**. Use **Delete summary** in Overview to clear the summary, and **Delete review** in Review settings to remove a review from this workspace.

For a local review, **Review settings → Compare changes** lets you choose a different base branch and capture a new snapshot. Earlier snapshots remain available in the review.

For a linked PR in hosted mode, the overview shows provider CI/checks, merge conflicts, available gates, requested reviewers, approvals, and change requests. Incomplete permissions or provider coverage are shown as unknown. This is a status view; it does not merge or rerun CI.

Forge comments retain provider attribution. Supported replies, PR comments, and reactions are explicit public actions; submitting a private Preflight review never posts them. Public comment text is previewed before posting. GitHub supports native replies to inline review comments; Bitbucket supports comment replies but currently has no supported reaction API. Local mode keeps private discussion available without requiring forge sign-in.

## Hosted and self-hosted

The same Bun server and PostgreSQL stack supports managed or self-hosted operation. See [deployment instructions](docs/deployment.md) and `.env.example`.

Opt in per review. Requesting review queues an immutable upload; ordinary edits do not continuously upload. Saved snapshots remain available while the originating machine is offline. Team discussion stays in GitHub or Bitbucket. PR handoff previews a summary and selected history, then publishes a repository-authorized history link.

A URL alone does not authorize access to private review history. Provider identity and current target-repository access are checked by the hosted service. Hosting requires configured OAuth applications and a reachable HTTPS origin.

## Review guarantees

- Git operations are read-only; no staging, committing, pushing, stashing or repository hooks are executed.
- Line comments reference validated lines in immutable snapshots; file and review comments retain their snapshot without inventing a line anchor.
- Approval identifies the reviewed snapshot. Changed content makes it stale; unresolved submitted threads prevent a passing push check.
- A working-tree approval does not authorize a different committed diff.
- Snapshots and submitted history upload atomically. Revision conflicts remain visible instead of overwriting newer work.
- Legacy import is explicit and idempotent; original attribution is preserved.

## Checks

```sh
bun run typecheck
bun run test
bun run build
bun run test:e2e
```

PostgreSQL tests run when `PREFLIGHT_TEST_DATABASE_URL` is set to a dedicated test database. Without it, those tests are explicitly skipped. Browser tests use Chrome on macOS by default; set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` on other platforms. Browser tests create disposable Git repositories and isolated app state.

See [verification notes](docs/verification.md) for measured results and remaining live-environment limits.

## Reference project

`~/Sites/review-desk`, its data and its running service on port 4747 are read-only reference material. Development does not publish, deploy, commit, push, buy domains, or alter personal agent configuration automatically.

## License

MIT — see [LICENSE](LICENSE).
