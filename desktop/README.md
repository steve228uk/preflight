# Preflight for macOS

The bundled helper requires macOS 13 or later. Build on Apple Silicon with Bun, Rust and the Xcode command-line tools installed.

```sh
bun install --frozen-lockfile
bun run desktop:package
open dist/desktop/Preflight.app
```

The build creates a signed app bundle and a ZIP in `dist/desktop/`. Double-click the extracted app in Finder. The app starts or reuses the local daemon and opens the review desk in a single WebKit window. Closing the window hides it. Reopening the app reveals the same window. Quitting or force-quitting the app shuts down the daemon it started. A daemon already running for the CLI or MCP keeps running until you use `preflight stop` with its home and port.

The bundle includes the compiled CLI, shared web assets and Claude plugin. The launcher authenticates the daemon with a fresh challenge, reads the browser session through a private pipe and installs an HttpOnly cookie in an ephemeral WebKit store. SQLite review history persists between launches. External HTTPS links and supported agent-composer links use the system handler.

**Open Claude terminal** starts the user's installed Claude Code in a native PTY, with the packaged plugin enabled for that process. A private working directory under `PREFLIGHT_HOME/terminal-workspaces/` keeps each review separate. Copy the prepared prompt, paste it into Claude and send it when ready. Claude owns interactive sign-in and tool prompts. Your terminal input and output stay in the process's bounded memory buffer. Any history Claude Code itself saves follows its own settings. Closing Preflight's process ends its terminal children.

## Distribution signing

The default build signs locally with an ad-hoc identity. To produce a Developer ID build, supply a configured identity on a release Mac.

```sh
PREFLIGHT_SIGN_IDENTITY='Developer ID Application: YOUR NAME (TEAMID)' bun run desktop:package
```

The script signs the Bun helper first with hardened runtime and the JIT entitlement, then signs the outer bundle, verifies it and creates the ZIP. For an authorized public release, a maintainer can submit the ZIP using a separately configured Apple notarization keychain profile, staple the accepted ticket, validate Gatekeeper and regenerate the ZIP with the stapled app.

```sh
xcrun notarytool submit dist/desktop/Preflight-macos-arm64.zip --keychain-profile PREFLIGHT_RELEASE --wait
xcrun stapler staple dist/desktop/Preflight.app
xcrun stapler validate dist/desktop/Preflight.app
spctl --assess --type execute --verbose dist/desktop/Preflight.app
ditto -c -k --keepParent dist/desktop/Preflight.app dist/desktop/Preflight-macos-arm64-notarized.zip
```

Check the native navigation policy, review scope and PTY transport with `cargo test --locked --release --manifest-path desktop/Cargo.toml`.

After building, run `bun desktop/smoke.ts` to exercise the signed app through LaunchServices against an isolated local daemon and a fake Claude executable. This checks the authenticated WebKit session, inaccessible session cookie, review binding, PTY input/output and bundled plugin path.
