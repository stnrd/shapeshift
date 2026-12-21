#!/usr/bin/env bash
# Installs or updates Shapeshift, the host that runs on your computer:
#
#   curl -fsSL https://getshapeshift.app/install.sh | bash
#
# The latest release goes in ~/.local/share/shapeshift, with a `shapeshift` command in ~/.local/bin.
# No sudo, and your projects (~/.shapeshift) are not touched. To uninstall, remove those two.
#
# SHAPESHIFT_VERSION=<tag> installs that release instead. SHAPESHIFT_REPO=<git url> is for testing.
set -euo pipefail

REPO="${SHAPESHIFT_REPO:-https://github.com/stnrd/shapeshift}"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}/shapeshift"
BIN="$HOME/.local/bin"
UNFINISHED=""

say() { printf '%s\n' "$*"; }
fail() {
  printf '\nshapeshift install: %s\n' "$1" >&2
  shift
  for line in "$@"; do printf '  %s\n' "$line" >&2; done
  exit 1
}

check_tools() {
  case "$(uname -s)" in
    Darwin | Linux) ;;
    *) fail "Shapeshift runs on macOS and Linux, not on $(uname -s)." ;;
  esac

  # On a Mac without the command line tools, `git` exists but only offers to install them.
  if ! git --version >/dev/null 2>&1; then
    if [ "$(uname -s)" = Darwin ]; then
      fail "Git is missing. Install it with this command, then run the installer again:" "xcode-select --install"
    fi
    fail "Git is missing. Install it with your package manager, then run the installer again:" \
      "sudo apt install git      (Debian, Ubuntu)" "sudo dnf install git      (Fedora)" "sudo pacman -S git        (Arch)"
  fi

  local found
  found="$(node --version 2>/dev/null)" && found="you have $found" || found="it is not installed"
  if ! node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 18) ? 0 : 1)' >/dev/null 2>&1; then
    fail "Shapeshift needs Node.js 22.18 or newer; $found." \
      "Get the LTS version from https://nodejs.org/en/download, then run the installer again."
  fi
  if ! command -v npx >/dev/null 2>&1; then
    fail "npx is missing; it normally comes with Node.js." "Install npm with your package manager, or Node.js from https://nodejs.org/en/download."
  fi
}

# GitHub sends /releases/latest to the page of the latest release, whose address ends in its tag.
latest_release() {
  local url
  url="$(curl -fsSL -o /dev/null -w '%{url_effective}' "$REPO/releases/latest")" ||
    fail "Can't reach $REPO. Check your internet connection and try again."
  case "$url" in
    */releases/tag/*) say "${url##*/}" ;;
    *) fail "No release found at $REPO/releases." ;;
  esac
}

cleanup() {
  local status=$?
  if [ -n "$UNFINISHED" ]; then
    rm -rf "$UNFINISHED"
    # bash 3.2 (macOS) reports some errors as 0 here.
    if [ "$status" = 0 ]; then exit 1; fi
  fi
}

# Shows the output of a step only when it fails.
quietly() {
  local log="$DATA/install.log"
  if ! "$@" >"$log" 2>&1 </dev/null; then
    tail -n 30 "$log" >&2
    fail "That didn't work. The full output is in $log."
  fi
  rm -f "$log"
}

install_dependencies() {
  local pnpm
  cd "$1" || return
  pnpm="$(node -p 'require("./package.json").packageManager')" || return
  # The Studio's packages too: the host checks plugins against the types of its native modules.
  npx --yes "$pnpm" install --frozen-lockfile --prod --filter '@shapeshift/host...' --filter @shapeshift/studio
}

path_help() {
  # shellcheck disable=SC2016 # $HOME and $PATH are for the user's shell
  local line='export PATH="$HOME/.local/bin:$PATH"' file
  say "~/.local/bin is not on your PATH yet. Add it by running:"
  say ""
  case "${SHELL##*/}" in
    fish) say "  fish_add_path ~/.local/bin" ;;
    *)
      case "${SHELL##*/}" in
        zsh) file="~/.zshrc" ;;
        bash) if [ "$(uname -s)" = Darwin ]; then file="~/.bash_profile"; else file="~/.bashrc"; fi ;;
        *) file="~/.profile" ;;
      esac
      say "  echo '$line' >> $file && . $file"
      ;;
  esac
  say ""
}

has_agent() {
  local name
  for name in opencode claude codex pi vibe; do
    if command -v "$name" >/dev/null 2>&1; then return 0; fi
  done
  [ -e "$HOME/.opencode/bin/opencode" ]
}

# Everything is in a function, so a download that stops halfway runs nothing.
main() {
  [ -n "${HOME:-}" ] || fail "HOME is not set."
  check_tools

  local link="$BIN/shapeshift" previous="" version dir old
  if [ -L "$link" ]; then previous="$(readlink "$link")"; fi
  case "$previous" in
    "$DATA"/*) previous="${previous#"$DATA"/}" && previous="${previous%%/*}" ;;
    *)
      if [ -e "$link" ] || [ -L "$link" ]; then
        fail "$link already exists and wasn't made by this installer." "Move or remove it, then run the installer again."
      fi
      ;;
  esac

  version="${SHAPESHIFT_VERSION:-$(latest_release)}"
  case "$version" in
    '' | .* | -* | *[!A-Za-z0-9._-]*) fail "\"$version\" is not a release tag." ;;
  esac
  dir="$DATA/$version"

  if [ -e "$dir/.installed" ]; then
    say "Shapeshift $version is already installed."
  else
    mkdir -p "$DATA"
    rm -rf "$dir" # left by an install that was cut off
    UNFINISHED="$dir"
    trap cleanup EXIT
    trap 'exit 130' INT TERM
    say "Downloading Shapeshift ${version}…"
    # A clone, not an archive: `shapeshift export` asks git for the list of files.
    quietly git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$version" "$REPO" "$dir"
    say "Installing what it needs (this can take a few minutes)…"
    quietly install_dependencies "$dir"
    quietly node "$dir/packages/host/bin/shapeshift.js" --help
    touch "$dir/.installed"
    UNFINISHED=""
  fi

  mkdir -p "$BIN"
  ln -sfn "$dir/packages/host/bin/shapeshift.js" "$link"

  # Keep the version this one replaces: a host may still be running from it.
  for old in "$DATA"/*/; do
    old="${old%/}"
    case "${old##*/}" in
      "$version" | "$previous" | '*') ;;
      *) rm -rf "$old" ;;
    esac
  done

  say ""
  if [ -n "$previous" ] && [ "$previous" != "$version" ]; then
    say "✓ Shapeshift is updated from $previous to $version. Restart it if it is running."
  else
    say "✓ Shapeshift $version is ready."
  fi
  say ""
  case ":$PATH:" in
    *":$BIN:"*) ;;
    *) path_help ;;
  esac
  if ! has_agent; then
    say "You also need a coding agent. OpenCode works with a free model:"
    say ""
    say "  curl -fsSL https://opencode.ai/install | bash"
    say ""
  fi
  say "Start it, then scan the QR code with Shapeshift Studio on your phone:"
  say ""
  say "  shapeshift --lan"
  say ""
}

main "$@"
