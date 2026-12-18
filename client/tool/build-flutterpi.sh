#!/usr/bin/env bash
# Builds the display app for flutter-pi (Raspberry Pi and similar boards running Linux with no desktop)
# and packs it as <out>/CockpitCast-Client-flutterpi-<arch>.tar.gz, a folder "cockpitcast" with the app,
# the flutter-pi runner and the Flutter engine. Run it on Linux (x64; WSL works) with Flutter
# $FLUTTERPI_FLUTTER on the PATH:
#
#   client/tool/build-flutterpi.sh armv7    # 32-bit OS: Pi 2, Pi 3/4 with a 32-bit OS
#   client/tool/build-flutterpi.sh arm64    # 64-bit OS: Pi 3/4/5
#
# FLUTTERPI_RUNNER=<path>: use that flutter-pi program instead of the one flutterpi_tool brings, built by
# client/tool/build-flutterpi-runner.sh (it lets the video play without syncing; the release does this).
#
# Why a different Flutter: the build tool flutter-pi needs (flutterpi_tool, from the flutter-pi project)
# supports Flutter up to 3.47 so far; the rest of the project is built with 3.50. Flutter 3.47 comes with
# Dart 3.13, so the build copy asks for Dart ^3.13.0 (the app needs nothing newer). When flutterpi_tool
# supports the project's Flutter, use that and drop the second version (release.yml, tests.yml).
set -euo pipefail

FLUTTERPI_FLUTTER=3.47.9
FLUTTERPI_TOOL=0.13.0

arch=${1:-}
case "$arch" in
  armv7) tool_arch=arm ;;
  arm64) tool_arch=arm64 ;;
  *) echo "usage: $0 armv7|arm64 [out-dir]" >&2; exit 2 ;;
esac

root=$(cd "$(dirname "$0")/../.." && pwd)
out=$(mkdir -p "${2:-$root/dist}" && cd "${2:-$root/dist}" && pwd)
runner=""
if [ -n "${FLUTTERPI_RUNNER:-}" ]; then
  runner=$(cd "$(dirname "$FLUTTERPI_RUNNER")" && pwd)/$(basename "$FLUTTERPI_RUNNER") # before the cd below
  [ -f "$runner" ] || { echo "FLUTTERPI_RUNNER: no file $FLUTTERPI_RUNNER" >&2; exit 1; }
fi

have=$(flutter --version --machine 2>/dev/null | sed -n 's/.*"frameworkVersion": *"\([^"]*\)".*/\1/p')
[ "$have" = "$FLUTTERPI_FLUTTER" ] || { echo "needs Flutter $FLUTTERPI_FLUTTER on the PATH, found ${have:-none}" >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
(cd "$root/client" && tar --exclude=./build --exclude=./.dart_tool --exclude=./android --exclude=./ios --exclude=./macos --exclude=./windows -cf - .) | (cd "$work" && tar -xf -)
cd "$work"
sed -i 's/^  sdk: \^3\.14\.0/  sdk: ^3.13.0/' pubspec.yaml
grep -q "^  sdk: ^3.13.0" pubspec.yaml || { echo "could not lower the Dart SDK version in pubspec.yaml" >&2; exit 1; }

flutter pub global activate flutterpi_tool "$FLUTTERPI_TOOL" >/dev/null
flutter pub get >/dev/null
# flutterpi_tool looks flutter-pi and the Flutter engine up with GitHub's API. It signs those requests with
# GITHUB_TOKEN only when an artifacts repo is named; otherwise they go unsigned, and on shared CI machines
# that hourly allowance is often used up (the build then fails). So name its default repo: same downloads.
PATH="$PATH:${PUB_CACHE:-$HOME/.pub-cache}/bin" flutterpi_tool --github-artifacts-repo=ardera/flutter-ci \
  build --arch="$tool_arch" --cpu=generic --release

bundle=$(find build/flutter-pi -mindepth 1 -maxdepth 1 -type d | head -1)
[ -x "$bundle/flutter-pi" ] && [ -f "$bundle/app.so" ] || { echo "no flutter-pi bundle in build/flutter-pi" >&2; exit 1; }
cp "$root/LICENSE" "$root/installer/THIRD-PARTY-NOTICES.txt" "$bundle/"
# flutter-pi's licence goes with its program, whichever build of it the download has.
cp "$root/client/tool/flutter-pi-LICENSE" "$bundle/LICENSE-flutter-pi"
if [ -n "$runner" ]; then
  install -m 755 "$runner" "$bundle/flutter-pi"
  echo "flutter-pi runner: $runner"
fi
name=$(basename "$bundle")
tar -czf "$out/CockpitCast-Client-flutterpi-$arch.tar.gz" -C build/flutter-pi --transform "s,^$name,cockpitcast," "$name"
echo "built $out/CockpitCast-Client-flutterpi-$arch.tar.gz"
