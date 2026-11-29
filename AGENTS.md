# Preflight agent guide

## Start here

Read `README.md`, `docs/agent-handoff.md`, and the relevant section of
`docs/architecture.md` before changing behavior. `docs/verification.md` records
what was actually tested and which external integrations remain unverified.
Inspect the current working tree; the handoff is a dated checkpoint, not an
instruction to reset it.

## Working style

- Complete the requested outcome, using judgment for routine choices. Ask only
  when missing information materially changes the result or authorization is
  absent. Continue independent work while waiting.
- Use subagents for independent implementation or useful independent review.
  The user's current model preference is Astra. Assign explicit file ownership,
  preserve other agents' edits, and have the parent validate integration.
- Keep fixes scoped. Reuse passing evidence while its inputs are unchanged;
  rerun affected checks for changes and failures. Distinguish unit, browser,
  PostgreSQL, mocked-provider, native-app, and live-provider evidence.
- No commit, push, deployment, live PR mutation, or personal agent installation
  was authorized at the checkpoint. Follow later explicit user instructions.

## Product invariants

- Git capture is read-only. Do not stage, commit, push, stash, or execute a
  reviewed repository's hooks as part of review capture.
- Snapshots and submitted original bodies are immutable. Validate line/file
  subjects against their exact snapshot; review-wide comments have no fake line
  location. Preserve attribution, reply parents, and reaction ownership.
- Human drafts stay private until submission. A private verdict never posts to
  GitHub or Bitbucket. Agent approval/resolution/publication stay policy-gated.
- Acknowledgement is explicit and attributed to an agent/session. Reading
  feedback or opening an app is not delivery acknowledgement. Hooks surface
  feedback on supported lifecycle interactions; do not promise instant push.
- Hosted history needs owner isolation and current repository access. Keep
  producer, agent, and browser-owner authority separate.
- Public comments/replies require the exact preview token bound to owner,
  review, PR, content, reply target, operation ID and expiry. Preserve receipt
  idempotency and provider recovery markers. Never silently redirect a prepared
  comment after relinking a review.
- CI results are not proof of complete merge readiness. Unknown provider gates
  remain unknown; working-tree content is not an exact PR snapshot match.
- Handoff only prepares a composer. Do not turn native links into auto-running
  CLI prompts, send prompts automatically, include private drafts/credentials,
  invent hosted local paths, or silently truncate oversized context.

## Design and UI

Use the approved silver Offset mark, neutral surfaces, workspace SVG icons,
and Lucide utility controls. Reserve subtle gradients for inputs and buttons.
Use colour for meaningful states and code. Preserve reduced motion, keyboard navigation,
focus restoration and narrow layouts. Inspect the rendered UI after visual
changes. Keep technical connection state out of routine product chrome.

Private reactions show existing pills plus a compact picker. The picker is
portalled because diff annotations clip overflow; scrolling repositions it.
Dialogs must stay above notifications. Theme screenshot checks must inspect
actual highlighted tokens, not only the `color-scheme` property.

## Checks and local operation

```sh
bun install --frozen-lockfile
bun run typecheck
bun test packages
bun run build
bun run test:e2e --output=test-results/compiled
```

PostgreSQL tests are skipped without `PREFLIGHT_TEST_DATABASE_URL`; use a
dedicated disposable database to exercise them. See `docs/verification.md` for
hosted and focused browser commands. Do not run every suite for a docs-only edit.

Use a temporary `PREFLIGHT_HOME` and an unused `PREFLIGHT_PORT` for manual
fixtures. Do not overwrite the user's normal `~/.preflight` state. Never print
credentials or bootstrap tokens. Stop only processes started for your task.

The local server reads web assets at startup and the binary embeds them at
build time. Rebuild and restart the relevant isolated server when validating
changes; a stale binary is not evidence about current source.

`/Users/stephenradford/Sites/review-desk`, its data, and port **4747** are
read-only reference material. Leave them untouched.

## Source map

- `packages/core`: SQLite domain, Git snapshots, discussion and sync history.
- `packages/server`: authenticated loopback HTTP, sync worker, shared asset IO.
- `packages/cli`: executable, daemon, MCP, hooks and embedded-asset build.
- `packages/hosted`: PostgreSQL, OAuth/ACL, HTTP/MCP and forge adapters.
- `packages/web`: shared React UI and local/hosted data sources.
- `plugins`: separate Claude/Codex integration artifacts; opt-in installation.

Do not edit generated `dist/` output as the implementation. Pure web helpers
imported by `.test.ts` files should live in `.ts` modules: the root TS check does
not enable JSX. Use `packages/server/src/assets.ts` for binary-safe asset loading
and embedding instead of reading every web asset as UTF-8.
