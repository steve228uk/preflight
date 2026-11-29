# Optional trusted local hooks

The hooks.json overlay is for manual, trusted local installation in a Codex host that supports command hooks. It includes session context, prompt context, a stop continuation check, and a push check. Enable it explicitly in the host; it is not installed automatically or included as an automatic public-package hook registration. Claude and Codex use separate named agent identities. Pass the hook session ID to acknowledge_feedback to scope delivery correctly.
