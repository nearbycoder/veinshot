"""Pin the loader contents and deterministic, mmap-friendly Android assets."""
from sys import argv
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_STORED, ZIP_DEFLATED


def extract(aar: Path):
    with ZipFile(aar) as archive:
        for entry in archive.namelist():
            if entry in ("jni/arm64-v8a/libopenxr_loader.so", "META-INF/LICENSE", "AndroidManifest.xml") \
                    or entry.startswith("prefab/modules/headers/include/openxr/"):
                archive.extract(entry, aar.parent)


def append(apk: Path, folder: Path):
    with ZipFile(apk, "a") as archive:
        files = sorted(path for path in folder.rglob("*") if path.is_file())
        assert len([f for f in files if f.suffix == ".so"]) == 3
        assert {f.relative_to(folder).as_posix() for f in files if f.suffix == ".pcm"} == {
            f"assets/pcm/{i}.pcm" for i in range(35)
        }
        for source in files:
            key = source.relative_to(folder).as_posix()
            entry = ZipInfo(key, (2026, 1, 1, 0, 0, 0))
            entry.external_attr = 0o100644 << 16
            entry.compress_type = ZIP_DEFLATED if key.endswith(".txt") else ZIP_STORED
            archive.writestr(entry, source.read_bytes())


if __name__ == "__main__":
    if argv[1] == "extract":
        extract(Path(argv[2]))
    elif argv[1] == "append":
        append(Path(argv[2]), Path(argv[3]))
    else:
        raise ValueError("Choose extract or append")
