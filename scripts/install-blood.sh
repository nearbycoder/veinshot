#!/bin/sh
# Installs the Blood toolchain named in workspace.blood into ~/.blood, the way https://blood-lang.org
# says to, with every downloaded byte checked against a hash written here. To move to another version,
# change workspace.blood and the four values below.
set -eu

version=0.0.19
# tools/install/install.sh at the commit tagged v0.0.19
commit=2d107f137191b2c89b36998034017627a48fbf34
installer=2e2c0e901fda87443130bc45e69678974c581a466e645b441b3dc0d0dfe44ab8
case "$(uname -sm)" in
  "Linux x86_64") host=linux-x86_64 archive=1ed9c1a22f26a5de04901a0cd2ac4e5dc86fc74dc1151231d30cc01f88a1b9c8 ;;
  "Linux aarch64") host=linux-arm64 archive=248d179c4d42c238a05ab8508b5de2c9ee32782290532274e8056393e46d1e90 ;;
  "Darwin arm64") host=macos-arm64 archive=7cbb55dae59d7224e2d1fb1c6a204a4d360105c258f7a8a0e463637ced922128 ;;
  *) echo "Blood has no toolchain for $(uname -sm)" >&2; exit 1 ;;
esac

grep -q "toolchain: \"$version\"" "$(dirname "$0")/../workspace.blood" || {
  echo "workspace.blood asks for another version than $version, which this script installs" >&2
  exit 1
}
root=${BLOOD_HOME:-$HOME/.blood}
if [ -x "$root/toolchains/v$version/blood" ]; then
  echo "Blood $version is already here"
  exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fetch() { curl -fsSL --proto '=https' --tlsv1.2 --retry 3 --max-time 600 -o "$work/$1" "$2"; }
sum() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
check() {
  [ "$(sum "$work/$1")" = "$2" ] || { echo "$1 is not the file it should be" >&2; exit 1; }
}

name=blood-$version-$host.tar.gz
fetch install.sh "https://raw.githubusercontent.com/anomalyco/blood/$commit/tools/install/install.sh"
check install.sh "$installer"
fetch "$name" "https://github.com/anomalyco/blood/releases/download/v$version/$name"
check "$name" "$archive"
echo "$archive  $name" > "$work/SHA256SUMS.txt"
sh "$work/install.sh" --version "$version" --root "$root" --archive "$work/$name" --checksums "$work/SHA256SUMS.txt"
