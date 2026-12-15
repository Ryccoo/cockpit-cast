#!/usr/bin/env bash
# Builds the flutter-pi runner (the program that shows the app on the screen) for the Pi download,
# cross-compiled the way flutter-pi's own release build does it. Run it as root in a Debian bookworm
# container (bookworm's libraries are the oldest the Pi OS versions we support have):
#
#   docker run --rm -v "$PWD:/w" -w /w debian:bookworm bash client/tool/build-flutterpi-runner.sh armv7 dist-runner
#
# Writes <out>/flutter-pi. client/tool/build-flutterpi.sh puts it into the download when
# FLUTTERPI_RUNNER points at it.
#
# Why not the runner that comes with flutterpi_tool: the video player there always syncs its sink, so a
# live stream drops frames whenever the decoder is slower than 20 ms (about 45 ms on a Pi 2), and
# CockpitCast's pipeline needs `appsink sync=false`. The change is offered upstream
# (https://github.com/ardera/flutter-pi/pull/547); until it is in a flutter-pi release, this builds the
# commit below from a fork that has it. Once it is upstream, build upstream's commit instead.
set -euo pipefail

FLUTTERPI_REPO=https://github.com/Ryccoo/flutter-pi.git
FLUTTERPI_COMMIT=2fdaa01120d5779ea090a975fcd3e9d32676702e # upstream edda7f9 + the sink sync change

arch=${1:-}
case "$arch" in
  armv7) target=arm-linux-gnueabihf; debarch=armhf ;;
  arm64) target=aarch64-linux-gnu; debarch=arm64 ;;
  *) echo "usage: $0 armv7|arm64 [out-dir]" >&2; exit 2 ;;
esac
out=$(mkdir -p "${2:-dist-runner}" && cd "${2:-dist-runner}" && pwd)

export DEBIAN_FRONTEND=noninteractive
dpkg --add-architecture "$debarch"
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
  ca-certificates git cmake ninja-build clang lld pkg-config "gcc-$target" "g++-$target" \
  "libdrm-dev:$debarch" "libgbm-dev:$debarch" "libsystemd-dev:$debarch" "libinput-dev:$debarch" "libudev-dev:$debarch" \
  "libxkbcommon-dev:$debarch" "libgstreamer-plugins-base1.0-dev:$debarch" \
  "libgl1-mesa-dev:$debarch" "libgles2-mesa-dev:$debarch" "libegl1-mesa-dev:$debarch" >/dev/null

src=$(mktemp -d)
git -C "$src" init -q
git -C "$src" fetch -q --depth 1 "$FLUTTERPI_REPO" "$FLUTTERPI_COMMIT"
git -C "$src" checkout -q FETCH_HEAD
git -C "$src" submodule update -q --init --depth 1 third_party/Unity 2>/dev/null || true

PKG_CONFIG_PATH="/usr/lib/$target/pkgconfig:/usr/share/pkgconfig" PKG_CONFIG_LIBDIR="/usr/lib/$target" PKG_CONFIG_SYSROOT_DIR='' \
cmake -S "$src" -B "$src/build" -GNinja \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_SYSTEM_NAME=Linux \
  -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ \
  -DCMAKE_C_COMPILER_TARGET="$target" -DCMAKE_CXX_COMPILER_TARGET="$target" \
  -DCMAKE_EXE_LINKER_FLAGS="-fuse-ld=lld" \
  -DBUILD_GSTREAMER_VIDEO_PLAYER_PLUGIN=ON -DBUILD_GSTREAMER_AUDIO_PLAYER_PLUGIN=OFF \
  -DENABLE_OPENGL=ON -DENABLE_VULKAN=OFF -DBUILD_SENTRY_PLUGIN=OFF -DENABLE_TESTS=OFF \
  -DCMAKE_INSTALL_PREFIX="$src/dist" >/dev/null
cmake --build "$src/build" --target install >/dev/null

cp "$src/dist/bin/flutter-pi" "$out/flutter-pi"
chmod 755 "$out/flutter-pi"
echo "built $out/flutter-pi ($FLUTTERPI_COMMIT, $target)"
