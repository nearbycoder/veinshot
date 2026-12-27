#!/bin/sh
# Installs the Blood toolchain named in workspace.blood into ~/.blood, the way https://blood-lang.org
# says to, with every downloaded byte checked against a hash written here. To move to another version,
# change workspace.blood and the four values below.
set -eu

version=0.0.24
# tools/install/install.sh at the commit tagged v0.0.24
commit=41b020de0f8213cccfbd1d538d937ca0eb4b9c1a
installer=274a4dcb8b763c0f565110f77aa764f26b1d46dd071cbed569ecf195ede8adb3
case "$(uname -sm)" in
  "Linux x86_64") host=linux-x86_64 archive=e17a873659d8efbc8b772a50fdfda5d4caa34918f03d69b7bbc519028aceda94 ;;
  "Linux aarch64") host=linux-arm64 archive=668b100fa33ad18a6ecd06977bf758c0c24eccdcdf2ea8f813d37d83c7f483d9 ;;
  "Darwin arm64") host=macos-arm64 archive=092cfc0b1a1b47b59e237d0ccf419a0c39ccc57e2f88b348fea947490574fac7 ;;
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
