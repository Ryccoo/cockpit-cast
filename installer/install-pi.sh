#!/usr/bin/env bash
# CockpitCast display app: setup for a Raspberry Pi without a desktop (Raspberry Pi OS Lite).
#
#   curl -fsSL https://github.com/Ryccoo/cockpit-cast/releases/latest/download/install-pi.sh | bash -s -- --screen 3
#   wget -qO-  https://github.com/Ryccoo/cockpit-cast/releases/latest/download/install-pi.sh | bash -s -- --screen 3
#
# Run it as the user the app should run as (not root); it asks sudo for the system parts. It:
#   1. installs the libraries the app needs (apt),
#   2. downloads the flutter-pi build for this OS (32 or 64-bit) from the release, checks its checksum and
#      unpacks it to ~/cockpitcast (an older copy there is replaced),
#   3. sets up a service that starts the app at power-on (/etc/systemd/system/cockpitcast.service) and
#      turns off the text login on the screen (tty1) so it doesn't draw over the display,
#   4. starts it.
# Run it again to update, or with other options to change them. --uninstall removes it all again.
set -euo pipefail

main() {
  local repo=Ryccoo/cockpit-cast
  local screen="" host="" name="" version="" from="" uninstall=0 keep_console=0

  usage() {
    cat <<EOF
Usage: install-pi.sh --screen <id> [options]

  --screen <id>     the screen this Pi shows: its number in the host's Screens tab (e.g. 3)
  --host <address>  the sim PC's address, if the Pi doesn't find it by itself
  --name <name>     the name the host lists this Pi under (no spaces)
  --version <x.y.z> install that release instead of the latest
  --from <file>     install from a downloaded CockpitCast-Client-flutterpi-*.tar.gz instead
  --keep-console    leave the text login on the screen (tty1) on
  --uninstall       stop and remove the app, its service and ~/cockpitcast
EOF
  }

  while [ $# -gt 0 ]; do
    case "$1" in
      --screen) screen=${2:-}; shift 2 ;;
      --host) host=${2:-}; shift 2 ;;
      --name) name=${2:-}; shift 2 ;;
      --version) version=${2#v}; shift 2 ;;
      --from) from=${2:-}; shift 2 ;;
      --keep-console) keep_console=1; shift ;;
      --uninstall) uninstall=1; shift ;;
      -h|--help) usage; return 0 ;;
      *) echo "Unknown option: $1" >&2; usage >&2; return 2 ;;
    esac
  done

  say() { printf '\033[1m%s\033[0m\n' "$*"; }
  fail() { printf '\033[31mError:\033[0m %s\n' "$*" >&2; exit 1; }

  [ "$(uname -s)" = Linux ] || fail "this is for Raspberry Pi OS (Linux)."
  [ "$(id -u)" -ne 0 ] || fail "run it as the user the app should run as, not as root (it asks sudo itself)."
  command -v sudo >/dev/null || fail "sudo is missing."
  command -v systemctl >/dev/null || fail "systemd is missing."

  local user dir unit
  user=$(id -un)
  dir="$HOME/cockpitcast"
  unit=/etc/systemd/system/cockpitcast.service

  if [ "$uninstall" = 1 ]; then
    say "Removing CockpitCast"
    sudo systemctl disable --now cockpitcast 2>/dev/null || true # not installed: nothing to stop
    sudo rm -f "$unit"
    sudo systemctl daemon-reload
    sudo systemctl enable getty@tty1 2>/dev/null || true # turns the text login back on
    rm -rf "$dir"
    say "Done. The text login on the screen is back after a restart (or: sudo systemctl start getty@tty1)."
    return 0
  fi

  [ -n "$screen" ] || { usage >&2; fail "--screen is needed: the number of the screen in the host's Screens tab."; }
  local v
  for v in "$screen" "$host" "$name"; do
    case "$v" in *[[:space:]\"\\]*) fail "options can't contain spaces, quotes or backslashes: '$v'" ;; esac
  done

  # Which build: the OS decides (a 32-bit OS on a 64-bit Pi still needs the 32-bit build).
  local arch
  case "$(dpkg --print-architecture 2>/dev/null || uname -m)" in
    armhf|armv7l) arch=armv7 ;;
    arm64|aarch64) arch=arm64 ;;
    *) fail "this build is for Raspberry Pi OS on ARM (32 or 64-bit); this is $(uname -m)." ;;
  esac

  local model=""
  [ -r /proc/device-tree/model ] && model=$(tr -d '\0' </proc/device-tree/model)
  say "CockpitCast setup on ${model:-this board} ($arch), user $user"
  case "$model" in
    *"Raspberry Pi 5"*) echo "Note: the Pi 5 has no H.264 decoder, so the displays come as pictures (JPEG), slower than video." ;;
  esac
  if systemctl is-active --quiet display-manager 2>/dev/null; then
    echo "Note: a desktop is running. This build draws straight to the screen and needs it free: use Raspberry"
    echo "      Pi OS Lite, or the desktop build (CockpitCast-Client-linux-arm64.tar.gz) instead."
  fi

  say "1/4 Installing the libraries"
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
    ca-certificates curl libegl1 libgles2 libgbm1 libdrm2 libinput10 libxkbcommon0 libudev1 \
    gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-libav >/dev/null

  local file
  CC_TMP=$(mktemp -d)
  trap 'rm -rf "${CC_TMP:-}"' EXIT
  local tmp=$CC_TMP
  file="CockpitCast-Client-flutterpi-$arch.tar.gz"
  if [ -n "$from" ]; then
    say "2/4 Unpacking $from"
    [ -f "$from" ] || fail "no file $from"
    cp "$from" "$tmp/$file"
  else
    local base
    if [ -n "$version" ]; then base="https://github.com/$repo/releases/download/v$version"
    else base="https://github.com/$repo/releases/latest/download"; fi
    say "2/4 Downloading $file (${version:-latest release})"
    curl -fsSL --retry 3 -o "$tmp/$file" "$base/$file" || fail "download failed: $base/$file"
    if curl -fsSL --retry 3 -o "$tmp/SHA256SUMS.txt" "$base/SHA256SUMS.txt"; then
      (cd "$tmp" && grep " $file\$" SHA256SUMS.txt | sha256sum -c --quiet -) || fail "the download's checksum doesn't match; try again."
    else
      echo "Note: the release has no checksum list; skipped the check."
    fi
  fi
  rm -rf "$tmp/new" && mkdir "$tmp/new"
  tar -xzf "$tmp/$file" -C "$tmp/new" || fail "the file is not a CockpitCast download."
  [ -x "$tmp/new/cockpitcast/flutter-pi" ] || fail "the file is not a flutter-pi CockpitCast download."

  say "3/4 Setting up the service"
  sudo systemctl stop cockpitcast 2>/dev/null || true # first install: nothing to stop
  rm -rf "$dir.old"
  [ -e "$dir" ] && mv "$dir" "$dir.old"
  mv "$tmp/new/cockpitcast" "$dir"
  rm -rf "$dir.old"

  local args="--screen $screen"
  [ -n "$host" ] && args="$args --host $host"
  [ -n "$name" ] && args="$args --name $name"
  sudo tee "$unit" >/dev/null <<EOF
[Unit]
Description=CockpitCast display app (flutter-pi)
After=network-online.target
Wants=network-online.target

[Service]
User=$user
SupplementaryGroups=video render input
WorkingDirectory=$dir
Environment="COCKPITCAST_ARGS=$args"
ExecStart=$dir/flutter-pi --release $dir
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
  sudo systemctl daemon-reload
  if [ "$keep_console" = 0 ]; then
    sudo systemctl disable --now getty@tty1 2>/dev/null || true # already off: fine
  fi

  say "4/4 Starting"
  sudo systemctl enable --now cockpitcast >/dev/null 2>&1
  sudo systemctl restart cockpitcast
  sleep 5
  if systemctl is-active --quiet cockpitcast; then
    say "Done: CockpitCast runs and starts at power-on, showing screen $screen."
  else
    echo "The app didn't stay running. Its log: journalctl -u cockpitcast -n 50" >&2
    exit 1
  fi
  cat <<EOF

  Log:          journalctl -u cockpitcast -f   (and ~/.local/share/cockpitcast/logs)
  Change:       run this again with other options
  Update:       run this again (it installs the latest release)
  Remove:       run this again with --uninstall
EOF
}

main "$@"
