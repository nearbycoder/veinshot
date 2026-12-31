#!/bin/sh
# Installs the Blood toolchain named in workspace.blood into ~/.blood, the way https://blood-lang.org
# says to, with every downloaded byte checked against a hash written here. To move to another version,
# change workspace.blood and the version, commit and checksums below.
set -eu

version=0.0.28
# tools/install/install.sh at the commit tagged v0.0.28
commit=c3b7430d145ebedb7248e0b92a86780d14c8c211
installer=29e42b571c5a519500dd65a94a285d20ade25f9a953f78c935f139309b526251
case "$(uname -sm)" in
  "Linux x86_64") host=linux-x86_64 archive=6722f48ec0407017595c0539682077132385607710f1657e3766884a6483365b ;;
  "Linux aarch64") host=linux-arm64 archive=657610f36a2c0b04148a651f2f1308f58ef304e11f2991a4b7e0ad2207db1bce ;;
  "Darwin arm64") host=macos-arm64 archive=67037f4b13d6e8eacfd9f320dac2a02f9f6fe393263bed06d02ba281db2d9ee1 ;;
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
