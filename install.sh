#!/bin/sh
# Installs or removes Orkivo for the current user on Linux (x64) and macOS (Apple silicon).
#
#   curl -fsSL https://raw.githubusercontent.com/egin10/orkivo/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/egin10/orkivo/main/install.sh | sh -s -- --uninstall
#
# Downloads the latest GitHub release, checks it against the release's SHA256SUMS and installs
# without sudo. Removing Orkivo keeps your data (~/.local/share/dev.orkivo.desktop or
# ~/Library/Application Support/dev.orkivo.desktop).
set -eu

REPO="egin10/orkivo"
API="https://api.github.com/repos/$REPO/releases/latest"

say() { printf '%s\n' "$*"; }
die() { printf 'orkivo install: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "'$1' is required"; }

os=$(uname -s)
arch=$(uname -m)
case "$os/$arch" in
  Linux/x86_64) pattern='_amd64\.AppImage$' ;;
  Darwin/arm64) pattern='_aarch64\.dmg$' ;;
  Darwin/*) die "only Apple silicon Macs have a release build; build from source instead" ;;
  *) die "no release build for $os/$arch; on Windows use install.ps1, otherwise build from source" ;;
esac

# Linux paths
bin_dir="$HOME/.local/bin"
app_image="$bin_dir/orkivo"
desktop_file="$HOME/.local/share/applications/orkivo.desktop"
icon_file="$HOME/.local/share/icons/hicolor/256x256/apps/orkivo.png"
# macOS path
mac_app="$HOME/Applications/Orkivo.app"

if [ "${1:-}" = "--uninstall" ]; then
  if [ "$os" = Linux ]; then
    rm -f "$app_image" "$desktop_file" "$icon_file"
  else
    rm -rf "$mac_app"
  fi
  say "Orkivo removed. Your data was kept."
  exit 0
fi
[ $# -eq 0 ] || die "unknown option: $1 (use --uninstall to remove Orkivo)"

need curl
if command -v sha256sum >/dev/null 2>&1; then sha() { sha256sum "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
else die "'sha256sum' or 'shasum' is required"; fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT INT TERM

say "Looking up the latest Orkivo release..."
curl -fsSL -H "Accept: application/vnd.github+json" "$API" -o "$tmp/release.json" \
  || die "could not read $API (is there a published release?)"
urls=$(grep -o '"browser_download_url": *"[^"]*"' "$tmp/release.json" | sed 's/.*"\(https[^"]*\)"/\1/')
asset_url=$(printf '%s\n' "$urls" | grep -E "$pattern" | head -n1 || true)
sums_url=$(printf '%s\n' "$urls" | grep -E '/SHA256SUMS$' | head -n1 || true)
[ -n "$asset_url" ] || die "the latest release has no installer for $os/$arch"
[ -n "$sums_url" ] || die "the latest release has no SHA256SUMS; refusing to install unverified files"
asset=$(basename "$asset_url")
case "$asset" in */*|.*|'') die "unexpected asset name: $asset" ;; esac

say "Downloading $asset..."
curl -fL --progress-bar "$asset_url" -o "$tmp/$asset"
curl -fsSL "$sums_url" -o "$tmp/SHA256SUMS"
expected=$(awk -v f="$asset" '$2 == f || $2 == "*"f { print $1 }' "$tmp/SHA256SUMS")
[ -n "$expected" ] || die "$asset is not listed in SHA256SUMS"
[ "$(sha "$tmp/$asset")" = "$expected" ] || die "checksum mismatch for $asset; not installing"
say "Checksum verified."

if [ "$os" = Linux ]; then
  mkdir -p "$bin_dir" "$(dirname "$desktop_file")" "$(dirname "$icon_file")"
  install -m 755 "$tmp/$asset" "$app_image"
  curl -fsSL "https://raw.githubusercontent.com/$REPO/main/apps/desktop/src-tauri/icons/128x128@2x.png" -o "$icon_file" || true
  cat > "$desktop_file" <<EOF
[Desktop Entry]
Type=Application
Name=Orkivo
Comment=Local-first workspace for CLI agents
Exec=$app_image
Icon=orkivo
Terminal=false
Categories=Development;
EOF
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$(dirname "$desktop_file")" >/dev/null 2>&1 || true
  say "Installed to $app_image. Start it from your app menu or run 'orkivo'."
  case ":$PATH:" in *":$bin_dir:"*) ;; *) say "Note: add $bin_dir to your PATH to run 'orkivo' from a terminal." ;; esac
else
  mount_dir="$tmp/mnt"
  mkdir -p "$mount_dir" "$HOME/Applications"
  hdiutil attach -nobrowse -readonly -mountpoint "$mount_dir" "$tmp/$asset" >/dev/null
  rm -rf "$mac_app"
  cp -R "$mount_dir/Orkivo.app" "$mac_app" || { hdiutil detach "$mount_dir" >/dev/null; die "Orkivo.app not found in $asset"; }
  hdiutil detach "$mount_dir" >/dev/null
  say "Installed to $mac_app."
  say ""
  say "This build is not signed by Apple yet, so macOS blocks the first launch."
  say "Open it once with right-click → Open, or, if you trust this download, run:"
  say "  xattr -dr com.apple.quarantine \"$mac_app\""
  say "That removes macOS's download check for this app only."
fi
