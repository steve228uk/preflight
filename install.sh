#!/bin/sh
set -eu

usage() {
  cat <<'HELP'
Usage: sh install.sh [--bin-dir DIRECTORY] [--binary PATH] [--sha256 DIGEST] [--chatgpt]

Install or update Preflight in ~/.local/bin. Run this script beside the
unpacked release binary or from a checkout after running bun run build.
Use --sha256 with the trusted SHA-256 of the executable.
With --chatgpt, install the bundled local plugin with Codex for ChatGPT
Desktop. Extract the marketplace to a permanent directory first.
HELP
}
fail() { printf 'Preflight installer: %s\n' "$*" >&2; exit 1; }

script_dir=$(CDPATH='' cd -P "$(dirname "$0")" && pwd)
bin_dir=${PREFLIGHT_BIN_DIR:-"$HOME/.local/bin"}
digest() {
  if command -v sha256sum >/dev/null; then output=$(sha256sum < "$1") || fail "Cannot read $1 for verification."
  elif command -v shasum >/dev/null; then output=$(shasum -a 256 < "$1") || fail "Cannot read $1 for verification."
  else fail "Install sha256sum or shasum to verify the executable."; fi
  printf '%s\n' "${output%% *}"
}

binary=
chatgpt=false
marketplace=
expected=
while [ "$#" -gt 0 ]; do
  case $1 in
    --help|-h) usage; exit 0 ;;
    --chatgpt) chatgpt=true; shift ;;
    --bin-dir|--binary|--sha256)
      [ "$#" -ge 2 ] && [ -n "$2" ] || fail "Supply a value after $1."
      case $1 in --bin-dir) bin_dir=$2 ;; --binary) binary=$2 ;; --sha256) expected=$2 ;; esac
      shift 2 ;;
    *) fail "Unknown option $1. Run sh install.sh --help." ;;
  esac
done

if [ -n "$expected" ]; then
  case $expected in *[!0123456789abcdefABCDEF]*) fail "A SHA-256 digest must contain 64 hexadecimal characters." ;; esac
  [ "${#expected}" -eq 64 ] || fail "A SHA-256 digest must contain 64 hexadecimal characters."
  expected=$(printf '%s' "$expected" | tr 'ABCDEF' 'abcdef')
fi

case $(uname -s) in Darwin) platform=darwin ;; Linux) platform=linux ;; *) fail "This installer supports macOS and Linux." ;; esac
case $(uname -m) in
  arm64|aarch64) arch=arm64 ;;
  x86_64|amd64) arch=x64 ;;
  *) fail "No Preflight release for this CPU architecture." ;;
esac

for candidate in "$script_dir/chatgpt-marketplace" "$script_dir/dist/release/chatgpt-marketplace"; do
  if [ -f "$candidate/.agents/plugins/marketplace.json" ] && [ -f "$candidate/plugins/preflight/bin/preflight" ]; then
    marketplace=$candidate
    break
  fi
done
if [ "$chatgpt" = true ]; then
  [ -n "$marketplace" ] || fail "Extract the ChatGPT marketplace archive beside install.sh, or run the installer without --chatgpt to install only the CLI."
  if [ -z "$binary" ]; then binary=$marketplace/plugins/preflight/bin/preflight; fi
fi

if [ -z "$binary" ]; then
  for candidate in "$script_dir/preflight" "$script_dir/preflight-$platform-$arch" "$script_dir/dist/preflight"; do
    if [ -f "$candidate" ]; then binary=$candidate; break; fi
  done
fi
if [ -z "$binary" ] && [ -n "$marketplace" ]; then binary=$marketplace/plugins/preflight/bin/preflight; fi
[ -n "$binary" ] && [ -f "$binary" ] || fail "Unpack the $platform-$arch release beside this script. From source, run bun install --frozen-lockfile and bun run build first."
case $binary in /*) ;; *) binary=$PWD/$binary ;; esac
case $bin_dir in /*) ;; *) bin_dir=$PWD/$bin_dir ;; esac

command -v file >/dev/null || fail "Install the file utility to check the platform of the executable."
format=$(LC_ALL=C file -bL "$binary")
case "$platform-$arch:$format" in
  darwin-arm64:*Mach-O*arm64*|darwin-x64:*Mach-O*x86_64*|linux-arm64:*ELF*64-bit*aarch64*|linux-x64:*ELF*64-bit*x86-64*) ;;
  *) fail "Incompatible executable. Select the Preflight $platform-$arch release." ;;
esac

mkdir -p "$bin_dir" || fail "Choose a writable directory with --bin-dir."
target=$bin_dir/preflight
[ ! -L "$target" ] && [ ! -d "$target" ] || fail "$target is a link or directory. Choose a different --bin-dir."
stage=$(mktemp "$bin_dir/.preflight-install.XXXXXXXX") || fail "Cannot stage the executable in $bin_dir."
trap 'rm -f "$stage"' 0
trap 'exit 1' HUP INT TERM
cp "$binary" "$stage"
chmod 755 "$stage"
incoming=$(digest "$stage")
[ -z "$expected" ] || [ "$expected" = "$incoming" ] || fail "SHA-256 mismatch. Check the release and expected executable digest."
receipts=$bin_dir/.preflight-installs
[ ! -L "$receipts" ] || fail "$receipts is a symlink. Choose a different --bin-dir."
if [ -e "$target" ]; then
  [ -f "$target" ] || fail "An unrelated file exists at $target. Choose a different --bin-dir."
  installed=$(digest "$target")
  if [ "$installed" != "$incoming" ] && [ ! -f "$receipts/$installed" ]; then
    fail "An unrecognized executable exists at $target. Move it aside or choose a different --bin-dir."
  fi
fi
version=$("$stage" --version) || fail "The packaged Preflight executable could not start on this machine."
printf '%s\n' "$version" | LC_ALL=C grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.+-]+)?$' || fail "The selected binary did not report a Preflight release version."
# Record before the atomic rename. Either the previous or the new executable
# remains recognizable if an update is interrupted or another update finishes.
(umask 077 && mkdir -p "$receipts" && touch "$receipts/$incoming")
mv -f "$stage" "$target"
printf 'Installed Preflight %s at %s\n' "$version" "$target"
case ":${PATH-}:" in
  *:"$bin_dir":*) ;;
  *) printf 'Add %s to your PATH to run preflight from any directory.\n' "$bin_dir" ;;
esac

if [ "$chatgpt" = true ]; then
  printf 'Keep this marketplace directory in place: %s\n' "$marketplace"
  if command -v codex >/dev/null; then
    codex plugin marketplace add "$marketplace" || fail "The CLI installed, but marketplace registration failed. Open the marketplace directory as a local workspace in ChatGPT Desktop to use its catalog."
    if codex plugin add --help >/dev/null 2>&1; then
      codex plugin add preflight@preflight-local || fail "Marketplace registered. Open the Plugins Directory and select Preflight to finish installation."
      printf 'Installed the Preflight plugin. Reopen ChatGPT Desktop and ask Preflight to show its settings.\n'
      exit 0
    fi
    printf 'Registered the Preflight marketplace.\n'
  else
    printf 'Codex CLI was not found. Open the marketplace directory above as a local workspace in ChatGPT Desktop to use its catalog.\n'
  fi
  printf 'Restart ChatGPT Desktop, open the Plugins Directory, select the Preflight marketplace and install Preflight.\n'
fi
