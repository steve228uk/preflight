#!/bin/sh
set -eu

usage() {
  cat <<'HELP'
Usage: scripts/connect-chatgpt.sh [--dry-run | init TUNNEL_ID | doctor | run]

Configure OpenAI's tunnel-client for a private, single-owner Preflight desk.
Install tunnel-client and preflight on PATH. Supply CONTROL_PLANE_API_KEY
through your shell's secret manager for doctor and run. Use init once,
check the profile with doctor, then keep run open while using ChatGPT.
Set PREFLIGHT_TUNNEL_PROFILE to select a profile (default: preflight).
HELP
}

profile=${PREFLIGHT_TUNNEL_PROFILE:-preflight}
case "$profile" in ''|*[!a-zA-Z0-9_-]*) echo 'Choose an alphanumeric profile name with optional hyphens or underscores.' >&2; exit 2;; esac
# Limit the OpenAI runtime key to tunnel-client. The child discovers the
# machine's separate Preflight agent credential in its normal state directory.
mcp_command='env -u CONTROL_PLANE_API_KEY PREFLIGHT_AGENT_NAME=ChatGPT preflight mcp'
case "${1:---help}" in
  --help|-h) usage; exit 0;;
  --dry-run)
    printf '%s\n' "tunnel-client init --sample sample_mcp_stdio_local --profile $profile --tunnel-id <tunnel-id> --mcp-command '$mcp_command'" \
      "tunnel-client doctor --profile $profile --explain" "tunnel-client run --profile $profile"
    exit 0;;
  init) [ "$#" -eq 2 ] && [ -n "$2" ] || { usage >&2; exit 2; };;
  doctor|run) [ "$#" -eq 1 ] || { usage >&2; exit 2; };;
  *) usage >&2; exit 2;;
esac

command -v tunnel-client >/dev/null || { echo 'Install tunnel-client from OpenAI Platform tunnel settings.' >&2; exit 1; }
command -v preflight >/dev/null || { echo 'Install the Preflight executable on PATH.' >&2; exit 1; }

case "$1" in
  init) exec tunnel-client init --sample sample_mcp_stdio_local --profile "$profile" --tunnel-id "$2" --mcp-command "$mcp_command";;
  doctor|run)
    [ -n "${CONTROL_PLANE_API_KEY:-}" ] || { echo 'Set CONTROL_PLANE_API_KEY in the local environment.' >&2; exit 1; }
    if [ "$1" = doctor ]; then exec tunnel-client doctor --profile "$profile" --explain; fi
    exec tunnel-client run --profile "$profile";;
esac
