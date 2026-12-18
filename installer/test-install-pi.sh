#!/usr/bin/env bash
# Tests for install-pi.sh, without a Pi and without root: sudo, systemctl, apt-get, curl, dpkg, ps and sleep
# are stand-ins on PATH, HOME is a temporary folder and the service file goes there too (COCKPITCAST_UNIT).
# The stand-ins write what they were asked to do to calls.log. Run: bash installer/test-install-pi.sh
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
script="$here/install-pi.sh"
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
failed=0 passed=0 cases=0

stubs="$root/bin"
mkdir -p "$stubs"
stub() { printf '#!/usr/bin/env bash\n%s\n' "$2" >"$stubs/$1"; chmod +x "$stubs/$1"; }
stub sudo 'exec env "$@"'
stub apt-get 'echo "apt-get $*" >>"$T/calls.log"'
stub sleep ':'
stub uname '[ "${1-}" = -m ] && echo armv7l || echo Linux'
stub dpkg 'echo "${T_ARCH:-armhf}"'
stub ps 'echo "${T_TTY:-pts/0}"'
stub journalctl 'echo "(log)"'
stub curl '
out="" url=""
while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift 2 ;; -*) shift ;; *) url=$1; shift ;; esac; done
echo "curl $url" >>"$T/calls.log"
src="$T/release/${url##*/}"
[ -f "$src" ] || exit 22
cp "$src" "$out"'
stub systemctl '
echo "systemctl $*" >>"$T/calls.log"
case "$*" in
  *"is-active --quiet display-manager"*) [ -n "${T_DESKTOP:-}" ]; exit ;;
  *"is-active --quiet cockpitcast"*) [ -z "${T_DOWN:-}" ]; exit ;;
  *"show -p NRestarts"*)
    n=$(cat "$T/restarts" 2>/dev/null || echo 0)
    [ -n "${T_CRASH:-}" ] && echo $((n + 1)) >"$T/restarts"
    echo "$n" ;;
esac
exit 0'

# A release: a build whose flutter-pi starts with the ELF header of a 32-bit (class 1) or 64-bit (class 2) program.
build() { # build <out.tar.gz> <class> [marker]
  local d
  d=$(mktemp -d)
  mkdir "$d/cockpitcast"
  printf '\177ELF\00%s' "${3:-new}" >"$d/cockpitcast/flutter-pi"
  printf "\\$(printf %03o "$2")" | dd of="$d/cockpitcast/flutter-pi" bs=1 seek=4 conv=notrunc 2>/dev/null
  chmod +x "$d/cockpitcast/flutter-pi"
  tar -czf "$1" -C "$d" cockpitcast
  rm -rf "$d"
}

fresh() { # a new Pi: empty home, a release with a 32-bit build and its checksum list
  cases=$((cases + 1)); T="$root/t$cases"
  mkdir -p "$T/home" "$T/release"
  export T HOME="$T/home" COCKPITCAST_UNIT="$T/cockpitcast.service" PATH="$stubs:$PATH0"
  unset T_ARCH T_TTY T_DESKTOP T_DOWN T_CRASH
  build "$T/release/CockpitCast-Client-flutterpi-armv7.tar.gz" 1
  (cd "$T/release" && sha256sum CockpitCast-Client-flutterpi-armv7.tar.gz >SHA256SUMS.txt)
}
run() { bash "$script" "$@" >"$T/out" 2>&1; }
PATH0=$PATH

check() { # check <test name> <condition...>
  local what=$1; shift
  if "$@"; then passed=$((passed + 1)); else failed=$((failed + 1)); echo "FAIL: $what"; sed 's/^/    /' "$T/out"; fi
}
has() { grep -q -- "$2" "$1"; }
hasnt() { ! grep -q -- "$2" "$1"; }
args() { sed -n 's/^Environment="COCKPITCAST_ARGS=\(.*\)"$/\1/p' "$COCKPITCAST_UNIT"; }

# Install
fresh; run --screen 3 --host 192.168.1.54; rc=$?
check "install succeeds" [ $rc = 0 ]
check "install unpacks the app" [ -f "$HOME/cockpitcast/flutter-pi" ]
check "install writes the app's options" [ "$(args)" = "--screen 3 --host 192.168.1.54" ]
check "install turns the console off now" has "$T/calls.log" "disable --now getty@tty1"
check "install starts the app" has "$T/calls.log" "restart cockpitcast"
check "install leaves no temporary files" [ -z "$(ls -A "$HOME" | grep -v '^cockpitcast$')" ]

# Run again: the options of the last run stay, the ones given now change
run --name Pi2; rc=$?
check "rerun succeeds" [ $rc = 0 ]
check "rerun keeps screen and host" [ "$(args)" = "--screen 3 --host 192.168.1.54 --name Pi2" ]
run --host ""
check "an empty --host drops it" [ "$(args)" = "--screen 3 --name Pi2" ]
run --keep-console; run --screen 4
check "--keep-console is kept" has "$COCKPITCAST_UNIT" "options: --screen 4 --name Pi2 --keep-console"
check "--keep-console turns the console on" has "$T/calls.log" "enable --now getty@tty1"
run --hide-console
check "--hide-console turns it off again" hasnt "$COCKPITCAST_UNIT" "keep-console"

# A service file from the first version of the script (no options line)
fresh
printf '[Service]\nEnvironment="COCKPITCAST_ARGS=--screen 2 --host 10.0.0.5"\n' >"$COCKPITCAST_UNIT"
run --name Old
check "an older service file's options are kept" [ "$(args)" = "--screen 2 --host 10.0.0.5 --name Old" ]

# Wrong input: a clear error, nothing installed
fresh; run; rc=$?
check "--screen is needed" [ $rc != 0 ]
check "--screen is needed (message)" has "$T/out" "screen is needed"
run --screen; rc=$?
check "an option without a value fails" [ $rc != 0 ]
check "an option without a value says so" has "$T/out" "needs a value"
run --screen --host x; check "an option followed by another one fails" has "$T/out" "needs a value, not '--host'"
run --screen 3 --name 'a b'; check "spaces are refused" has "$T/out" "can't contain"
run --screen 3 --name 'a%b'; check "% is refused (systemd would read it)" has "$T/out" "can't contain"
run --screen 3 --bogus; rc=$?; check "an unknown option fails" [ $rc = 2 ]
check "nothing was installed" [ ! -e "$COCKPITCAST_UNIT" ]

# Downloads
fresh; rm "$T/release/SHA256SUMS.txt"; run --screen 3; rc=$?
check "a missing checksum list stops it" [ $rc != 0 ]
check "a missing checksum list says so" has "$T/out" "checksum list"
fresh; echo "0000  CockpitCast-Client-flutterpi-armv7.tar.gz" >"$T/release/SHA256SUMS.txt"; run --screen 3; rc=$?
check "a wrong checksum stops it" [ $rc != 0 ]
check "a wrong checksum says so" has "$T/out" "doesn't match"
fresh; echo "0000  other.tar.gz" >"$T/release/SHA256SUMS.txt"; run --screen 3
check "no checksum for the file stops it" has "$T/out" "no entry"
fresh; run --screen 3 --version 0.3.2; rc=$?
check "--version downloads that release" has "$T/calls.log" "releases/download/v0.3.2/"
fresh; rm "$T/release/CockpitCast-Client-flutterpi-armv7.tar.gz"; run --screen 3
check "a release without the build says so" has "$T/out" "download failed"

# --from, and the build for the other kind of OS
fresh; build "$T/b64.tar.gz" 2; run --screen 3 --from "$T/b64.tar.gz"; rc=$?
check "a 64-bit build on a 32-bit OS is refused" [ $rc != 0 ]
check "a 64-bit build on a 32-bit OS says so" has "$T/out" "64-bit OS"
fresh; export T_ARCH=arm64; build "$T/b64.tar.gz" 2; run --screen 3 --from "$T/b64.tar.gz"; rc=$?
check "--from installs a matching build" [ $rc = 0 ]
check "--from doesn't download" hasnt "$T/calls.log" "^curl "
fresh; echo junk >"$T/junk.tar.gz"; run --screen 3 --from "$T/junk.tar.gz"
check "--from refuses other files" has "$T/out" "not a CockpitCast download"

# Updating: the new copy replaces the old one; a bad download leaves the old one in place
fresh; run --screen 3; echo mine >"$HOME/cockpitcast/old-file"
run; check "an update replaces the copy" [ ! -e "$HOME/cockpitcast/old-file" ]
echo mine >"$HOME/cockpitcast/old-file"
echo "0000  CockpitCast-Client-flutterpi-armv7.tar.gz" >"$T/release/SHA256SUMS.txt"; run
check "a failed update keeps the old copy" [ -e "$HOME/cockpitcast/old-file" ]
fresh; run --screen 3; mv "$HOME/cockpitcast" "$HOME/cockpitcast.old"; run
check "a copy left aside by an interrupted run is not lost" [ -f "$HOME/cockpitcast/flutter-pi" ] && [ ! -e "$HOME/cockpitcast.old" ]

# Starting
fresh; export T_CRASH=1; run --screen 3; rc=$?
check "an app that keeps restarting is reported" [ $rc != 0 ]
check "it shows the log" has "$T/out" "(log)"
fresh; export T_DOWN=1; run --screen 3; rc=$?
check "an app that stopped is reported" [ $rc != 0 ]
fresh; export T_DESKTOP=1; run --screen 3; rc=$?
check "a running desktop stops it" [ $rc != 0 ]
check "a running desktop stops it before installing" hasnt "$T/calls.log" "apt-get"

# Typed on the Pi's own keyboard (tty1): its login is not stopped under it; set up for the next start
fresh; export T_TTY=tty1; run --screen 3; rc=$?
check "on tty1 it succeeds" [ $rc = 0 ]
check "on tty1 the console goes off at the next start, not now" has "$T/calls.log" "disable getty@tty1"
check "on tty1 the console is not stopped now" hasnt "$T/calls.log" "disable --now getty@tty1"
check "on tty1 the app is enabled" has "$T/calls.log" "enable cockpitcast"
check "on tty1 it asks for a restart" has "$T/out" "sudo reboot"

# Uninstall
fresh; run --screen 3; run --uninstall; rc=$?
check "uninstall succeeds" [ $rc = 0 ]
check "uninstall removes the app" [ ! -e "$HOME/cockpitcast" ]
check "uninstall removes the service" [ ! -e "$COCKPITCAST_UNIT" ]
check "uninstall turns the console back on" has "$T/calls.log" "enable getty@tty1"

echo "$passed passed, $failed failed"
[ "$failed" = 0 ]
