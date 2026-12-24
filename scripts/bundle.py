"""Package the tested static tree without platform or checkout metadata."""
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "dist"
OUT = ROOT / "reports" / "site"


def bundle():
    for name in ("index.html", "play/index.html", "veinshot.wasm", "sw.js", "LICENSE"):
        if not (SITE / name).is_file():
            raise FileNotFoundError(f"Missing {name}. Run npm run build first.")
    OUT.mkdir(exist_ok=True, parents=True)
    archive = OUT / "veinshot-web.zip"
    files = {}
    for path in sorted(SITE.rglob("*")):
        if path.is_symlink():
            raise ValueError(f"Refusing to include symlink {path}")
        if path.is_file():
            files[path.relative_to(SITE).as_posix()] = path

    # Most bytes are already compressed. Store verbatim for identical results
    # across zlib versions. ZipInfo uses a fixed DOS epoch by default.
    with ZipFile(archive, "w") as output:
        for name, path in files.items():
            info = ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            output.writestr(info, path.read_bytes())
    with ZipFile(archive) as check:
        if check.namelist() != list(files):
            raise ValueError("Unexpected archive paths")
        for name, path in files.items():
            if check.read(name) != path.read_bytes():
                raise ValueError(f"Archive mismatch for {name}")
    manifest = f"{sha256(archive.read_bytes()).hexdigest()}  {archive.name}\n"
    (OUT / "SHA256SUMS").write_bytes(manifest.encode("ascii"))
    print(f"Verified {len(files)} files in {archive.relative_to(ROOT)}")
    print(manifest, end="")


if __name__ == "__main__":
    bundle()
