"""Package a validated Store runtime and check the ZIP against its byte inventory."""

import base64
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import stat
import sys
from zipfile import ZIP_DEFLATED, ZipFile


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def sterile_path(name):
    parts = name.rstrip("/").split("/")
    require(all(re.fullmatch(r"[A-Za-z0-9_.-]+", part) and part not in {".", ".."}
                and not part.endswith(".") for part in parts), f"Invalid release path: {name}")
    require(not re.search(
        r"(?:^|/)(?:tests?|tools|docs|node_modules|local-notes|graphify-out|\.git|\.agents|\.codex|\.env[^/]*|"
        r"agents\.md|gemini\.md|design\.md|changelog\.md)(?:/|$)|(?:^|/)ui/src(?:/|$)|"
        r"\.local\.|(?:^|/)[^/]+\.config\.[^/]+$|\.(?:map|tsx?|pem|key)(?:/|$)",
        name, re.I), f"Unexpected development file: {name}")


def check_archive(archive, provenance):
    inventory = {item["path"]: item for item in provenance["files"]}
    require(len(inventory) == len(provenance["files"]), "Duplicate inventory entry")
    store = provenance.get("profile") == "chrome-web-store"
    if store:
        require({"manifest.json", "LICENSE", "THIRD_PARTY_NOTICES.txt"} <= inventory.keys(),
                "Store inventory must include the manifest and licences")
    directories = {part.as_posix() + "/" for name in inventory for part in Path(name).parents if part != Path(".")}
    with ZipFile(archive) as check:
        seen = set()
        files = set()
        for entry in check.infolist():
            name = entry.orig_filename
            sterile_path(name)
            require(name.lower() not in seen, f"Duplicate archive entry: {name}")
            seen.add(name.lower())
            kind = stat.S_IFMT(entry.external_attr >> 16)
            if entry.is_dir():
                require(name in directories and kind in (0, stat.S_IFDIR), f"Unexpected archive directory: {name}")
                continue
            require(kind in (0, stat.S_IFREG) and name in inventory, f"Unexpected archive entry: {name}")
            item = inventory[name]
            require(entry.file_size == item["bytes"], f"Wrong archive size: {name}")
            data = check.read(entry)
            require(sha256(data) == item["sha256"], f"Wrong archive contents: {name}")
            require(not re.search(rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----", data), f"Private key in archive: {name}")
            if name == "manifest.json" and store:
                manifest = json.loads(data)
                key = base64.b64decode(manifest["key"], validate=True)
                require(manifest["manifest_version"] == 3 and manifest["version"] == provenance["manifest_version"]
                        and sha256(key) == provenance["store_public_key_sha256"], "Wrong Store manifest or public key")
            files.add(name)
        require(files == inventory.keys(), "Archive is missing runtime files")


def package(runtime, receipt):
    provenance = json.loads(receipt.read_text(encoding="utf-8"))
    require(provenance["profile"] == "chrome-web-store", "Expected the Store profile")
    version = provenance["manifest_version"]
    inventory = {item["path"]: item for item in provenance["files"]}
    require(len(inventory) == len(provenance["files"]), "Duplicate inventory entry")
    actual = {file.relative_to(runtime).as_posix() for file in runtime.rglob("*") if file.is_file()}
    require(actual == inventory.keys(), "Runtime does not match the release inventory")
    require(re.fullmatch(r"[0-9]+(?:\.[0-9]+){0,3}", version), "Invalid manifest version")

    files = {}
    for name, item in sorted(inventory.items()):
        sterile_path(name)
        file = runtime / name
        require(file.resolve() == file and not file.is_symlink() and file.is_file(), f"Expected a regular runtime file: {name}")
        data = file.read_bytes()
        require(len(data) == item["bytes"] and sha256(data) == item["sha256"], f"Changed file: {name}")
        files[name] = data

    manifest = json.loads(files["manifest.json"])
    require(manifest["manifest_version"] == 3 and manifest["version"] == version, "Wrong manifest")
    require("LICENSE" in files and "THIRD_PARTY_NOTICES.txt" in files, "Missing licences or dependency notices")
    expected = {f"_locales/{locale}/messages.json" for locale in ("en", "ru", "ja", "zh_CN", "ko", "es", "pt_BR")}
    require({name for name in files if name.startswith("_locales/")} == expected, "Expected seven locales")
    description = re.fullmatch(r"__MSG_(\w+)__", manifest["description"])
    require(description, "Expected a localized manifest description")
    for name in sorted(expected):
        messages = json.loads(files[name])
        require(isinstance(messages, dict) and all(isinstance(entry.get("message"), str)
                for entry in messages.values() if isinstance(entry, dict))
                and all(isinstance(entry, dict) for entry in messages.values()), f"Invalid locale: {name}")
        message = messages.get(description[1], {}).get("message", "")
        require(message.strip() and len(message) <= 132, f"Invalid description in {name}")

    archive = runtime.parent / f"MediaLatch-{version}-CWS.zip"
    checksum = archive.with_suffix(".zip.sha256")
    report = archive.with_suffix(".zip.inventory.json")
    require(not checksum.exists() and not report.exists(), "ZIP reports already exist")
    with archive.open("xb") as destination:
        try:
            with ZipFile(destination, "w", compression=ZIP_DEFLATED, compresslevel=9) as output:
                for name, data in files.items():
                    output.writestr(name, data)
            destination.flush()
            check_archive(archive, provenance)
        except Exception:
            destination.close()
            archive.unlink()
            raise

    digest = sha256(archive.read_bytes())
    with checksum.open("x", encoding="utf-8") as output:
        output.write(f"{digest}  {archive.name}\n")
    with report.open("x", encoding="utf-8") as output:
        json.dump({"archive": archive.name, "sha256": digest, "file_count": len(files), **provenance}, output, indent=2)
        output.write("\n")
    print(json.dumps({"archive": str(archive), "file_count": len(files), "bytes": archive.stat().st_size, "sha256": digest}))


if __name__ == "__main__":
    if sys.argv[1] == "--check":
        request = json.load(sys.stdin)
        check_archive(BytesIO(base64.b64decode(request["archive"], validate=True)), request["inventory"])
    else:
        package(Path(sys.argv[1]).resolve(), Path(sys.argv[2]))
