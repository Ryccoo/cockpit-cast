#!/usr/bin/env bash
# CockpitCast display app: setup for a Raspberry Pi without a desktop (Raspberry Pi OS Lite).
#
#   curl -fsSL https://github.com/Ryccoo/cockpit-cast/releases/latest/download/install-pi.sh | bash -s -- --screen 3
#   wget -qO-  https://github.com/Ryccoo/cockpit-cast/releases/latest/download/install-pi.sh | bash -s -- --screen 3
#
# Run it as the user the app should run as (not root); it asks sudo for the system parts. It:
#   1. installs the libraries the app needs (apt),
#   2. downloads the flutter-pi build for this OS (32 or 64-bit) from the release and checks it against the
#      release's checksum list (or takes a downloaded file with --from),
#   3. puts it in ~/cockpitcast (an older copy there is replaced, or kept if that fails) and sets up a service
#      that starts the app at power-on (/etc/systemd/system/cockpitcast.service); it also turns off the text
#      login on the screen (tty1) so it doesn't draw over the display,
#   4. starts it and checks that it keeps running.
# Run it again to update; the options of the last run are kept, so give only the ones to change.
# --uninstall removes it all again. Tests: installer/test-install-pi.sh.
set -euo pipefail

main() {
  local repo=Ryccoo/cockpit-cast
  local screen="" host="" name="" version="" from="" uninstall=0 keep_console=0

  say() { printf '\033[1m%s\033[0m\n' "$*"; }
  fail() { printf '\033[31mError:\033[0m %s\n' "$*" >&2; exit 1; }

  usage() {
    cat <<EOF
Usage: install-pi.sh --screen <id> [options]

  --screen <id>     the screen this Pi shows: its number in the host's Screens tab (e.g. 3)
  --host <address>  the sim PC's address, if the Pi doesn't find it by itself (--host "" drops it)
  --name <name>     the name the host lists this Pi under (--name "" drops it)
  --version <x.y.z> install that release instead of the latest
  --from <file>     install from a downloaded CockpitCast-Client-flutterpi-*.tar.gz instead
  --keep-console    leave the text login on the screen (tty1) on
  --hide-console    turn it off again (the default)
  --uninstall       stop and remove the app, its service and ~/cockpitcast

Run again, it keeps the options of the last run: give only the ones to change.
EOF
  }

  # Options of the last run first (kept in the service file), then the ones given now.
  local unit=${COCKPITCAST_UNIT:-/etc/systemd/system/cockpitcast.service} # COCKPITCAST_UNIT: for the tests
  local saved="" was_installed=0
  if [ -r "$unit" ]; then
    was_installed=1
    saved=$(sed -n 's/^# install-pi.sh options: //p' "$unit")
    # Set up by an older version of this script: only the app's arguments are there.
    [ -n "$saved" ] || saved=$(sed -n 's/^Environment="COCKPITCAST_ARGS=\(.*\)"$/\1/p' "$unit")
  fi

  value() { # value <option> <count of the words left> <next word>
    [ "$2" -ge 2 ] || { usage >&2; fail "$1 needs a value."; }
    case "$3" in -*) usage >&2; fail "$1 needs a value, not '$3'." ;; esac
    case "$3" in *[[:space:]\"\'\\%]*) fail "$1 can't contain spaces, quotes, backslashes or %: '$3'" ;; esac
  }
  parse() { # parse <now|saved> <words...>: the saved ones only set what the service needs
    local src=$1; shift
    while [ $# -gt 0 ]; do
      case "$1" in
        --screen) value "$1" $# "${2-}"; screen=$2; shift 2 ;;
        --host) value "$1" $# "${2-}"; host=$2; shift 2 ;;
        --name) value "$1" $# "${2-}"; name=$2; shift 2 ;;
        --keep-console) keep_console=1; shift ;;
        --hide-console) keep_console=0; shift ;;
        --version|--from|--uninstall|-h|--help|*)
          [ "$src" = now ] || { shift; continue; }
          case "$1" in
            --version) value "$1" $# "${2-}"; version=${2#v}; shift 2 ;;
            --from) value "$1" $# "${2-}"; from=$2; shift 2 ;;
            --uninstall) uninstall=1; shift ;;
            -h|--help) usage; exit 0 ;;
            *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
          esac ;;
      esac
    done
  }
  local -a words=()
  [ -n "$saved" ] && read -r -a words <<<"$saved"
  parse saved ${words[@]+"${words[@]}"}
  parse now "$@"

  [ "$(uname -s)" = Linux ] || fail "this is for Raspberry Pi OS (Linux)."
  [ "$(id -u)" -ne 0 ] || fail "run it as the user the app should run as, not as root (it asks sudo itself)."
  command -v sudo >/dev/null || fail "sudo is missing."
  command -v systemctl >/dev/null || fail "systemd is missing."

  local user dir
  user=$(id -un)
  dir="$HOME/cockpitcast"

  if [ "$uninstall" = 1 ]; then
    say "Removing CockpitCast"
    sudo systemctl disable --now cockpitcast 2>/dev/null || true # not installed: nothing to stop
    sudo rm -f "$unit"
    sudo systemctl daemon-reload
    sudo systemctl enable getty@tty1 2>/dev/null || true # turns the text login back on
    rm -rf "$dir" "$dir.old"
    say "Done. The text login on the screen is back after a restart (or: sudo systemctl start getty@tty1)."
    return 0
  fi

  [ -n "$screen" ] || { usage >&2; fail "--screen is needed: the number of the screen in the host's Screens tab."; }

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
    fail "a desktop is running. This build draws straight to the screen and needs it free: use Raspberry Pi
       OS Lite, or the desktop build (CockpitCast-Client-linux-arm64.tar.gz) instead."
  fi

  # Typed on the Pi's own keyboard: that login is on tty1, so turning tty1's login off now would end this
  # shell halfway. Then everything is set up for the next start instead, and the Pi is restarted by hand.
  local on_tty1=0
  if [ "$keep_console" = 0 ] && [ "$(ps -o tty= -p $$ 2>/dev/null | tr -d ' ')" = tty1 ]; then on_tty1=1; fi

  say "1/4 Installing the libraries (a few minutes on a Pi 2)"
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
    ca-certificates curl libegl1 libgles2 libgbm1 libdrm2 libinput10 libxkbcommon0 libudev1 \
    gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-libav >/dev/null

  # Next to ~/cockpitcast (not in /tmp, often another file system) so swapping the copies is a rename.
  CC_TMP=$(mktemp -d "$HOME/.cockpitcast-setup.XXXXXX")
  trap 'rm -rf "${CC_TMP:-}"' EXIT
  local tmp=$CC_TMP file="CockpitCast-Client-flutterpi-$arch.tar.gz"
  if [ -n "$from" ]; then
    say "2/4 Unpacking $from"
    [ -f "$from" ] || fail "no file $from"
    cp "$from" "$tmp/$file"
  else
    local base
    if [ -n "$version" ]; then base="https://github.com/$repo/releases/download/v$version"
    else base="https://github.com/$repo/releases/latest/download"; fi
    say "2/4 Downloading $file (${version:-latest release})"
    curl -fsSL --retry 3 -o "$tmp/$file" "$base/$file" ||
      fail "download failed: $base/$file (releases from before the Pi build don't have it)"
    curl -fsSL --retry 3 -o "$tmp/SHA256SUMS.txt" "$base/SHA256SUMS.txt" ||
      fail "couldn't download the checksum list ($base/SHA256SUMS.txt); try again."
    local sum
    sum=$(awk -v f="$file" '{ n = $2; sub(/^\*/, "", n) } n == f { print $1; exit }' "$tmp/SHA256SUMS.txt")
    [ -n "$sum" ] || fail "the checksum list has no entry for $file."
    [ "$(sha256sum "$tmp/$file" | cut -d' ' -f1)" = "$sum" ] || fail "the download's checksum doesn't match; try again."
  fi
  mkdir "$tmp/new"
  tar -xzf "$tmp/$file" -C "$tmp/new" 2>/dev/null || fail "the file is not a CockpitCast download."
  [ -f "$tmp/new/cockpitcast/flutter-pi" ] || fail "the file is not a flutter-pi CockpitCast download."
  # 32 or 64-bit: byte 5 of the program (its ELF class) is 1 or 2. Matters for --from, where any file can come.
  local class want=1
  class=$(od -An -tu1 -j4 -N1 "$tmp/new/cockpitcast/flutter-pi" | tr -d ' ')
  [ "$arch" = arm64 ] && want=2
  if [ "$class" != "$want" ]; then
    fail "that build is for a $([ "$class" = 2 ] && echo 64 || echo 32)-bit OS; this one needs CockpitCast-Client-flutterpi-$arch.tar.gz."
  fi

  say "3/4 Setting up the service"
  sudo systemctl stop cockpitcast 2>/dev/null || true # first install: nothing to stop
  if [ ! -e "$dir" ] && [ -e "$dir.old" ]; then mv "$dir.old" "$dir"; fi # a copy an earlier run left aside
  rm -rf "$dir.old"
  if [ -e "$dir" ]; then mv "$dir" "$dir.old"; fi
  if ! mv "$tmp/new/cockpitcast" "$dir"; then
    if [ -e "$dir.old" ]; then mv "$dir.old" "$dir"; fi
    if [ "$was_installed" = 1 ]; then sudo systemctl start cockpitcast 2>/dev/null || true; fi
    fail "couldn't put the new copy in $dir; the old one is still there."
  fi
  rm -rf "$dir.old"

  local args="--screen $screen" options
  [ -n "$host" ] && args="$args --host $host"
  [ -n "$name" ] && args="$args --name $name"
  options=$args
  [ "$keep_console" = 1 ] && options="$options --keep-console"
  sudo tee "$unit" >/dev/null <<EOF
# install-pi.sh options: $options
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
  if [ "$keep_console" = 1 ]; then
    sudo systemctl enable --now getty@tty1 2>/dev/null || true
  elif [ "$on_tty1" = 1 ]; then
    sudo systemctl disable getty@tty1 2>/dev/null || true # off from the next start, not now (see above)
  else
    sudo systemctl disable --now getty@tty1 2>/dev/null || true # already off: fine
  fi
  sudo systemctl enable cockpitcast >/dev/null 2>&1

  if [ "$on_tty1" = 1 ]; then
    say "4/4 Done. Restart the Pi to start it (sudo reboot); then it shows screen $screen at every power-on."
  else
    say "4/4 Starting"
    sudo systemctl restart cockpitcast
    # A crashing app is restarted every 3 s and can look active at any moment: also check it wasn't restarted.
    local before after
    before=$(systemctl show -p NRestarts --value cockpitcast 2>/dev/null || echo 0)
    sleep 8
    after=$(systemctl show -p NRestarts --value cockpitcast 2>/dev/null || echo 0)
    if systemctl is-active --quiet cockpitcast && [ "$before" = "$after" ]; then
      say "Done: CockpitCast runs and starts at power-on, showing screen $screen."
    else
      echo "The app didn't keep running. The end of its log:" >&2
      sudo journalctl -u cockpitcast -n 20 --no-pager >&2 || true
      exit 1
    fi
  fi
  cat <<EOF

  Log:          journalctl -u cockpitcast -f   (and ~/.local/share/cockpitcast/logs)
  Change:       run this again with the options to change (the others are kept)
  Update:       run this again (it installs the latest release)
  Remove:       run this again with --uninstall
EOF
}

main "$@"
