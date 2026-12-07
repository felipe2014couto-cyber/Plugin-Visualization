#!/usr/bin/env python3
"""Stamp and verify a complete plugin build before local installation."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import subprocess
import sys
from pathlib import Path


APP_ID = "pims-vision-app"
PANEL_ID = "pims-display-preview-panel"
STAMP_NAME = ".pims-vision-build.json"


def fail(message: str) -> None:
    raise SystemExit(message)


def source_digest(root: Path) -> str:
    command = [
        "git",
        "-c",
        f"safe.directory={root}",
        "-C",
        str(root),
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "-z",
    ]
    try:
        output = subprocess.check_output(command)
    except (OSError, subprocess.CalledProcessError) as exc:
        fail(f"Cannot enumerate build inputs with Git: {exc}")
    digest = hashlib.sha256()
    for raw_path in sorted(set(output.split(b"\0")) - {b""}):
        path = root / os.fsdecode(raw_path)
        if not path.exists() and not path.is_symlink():
            continue
        digest.update(raw_path + b"\0")
        if path.is_symlink():
            digest.update(b"symlink\0" + os.fsencode(os.readlink(path)))
        elif path.is_file():
            digest.update(b"file\0" + path.read_bytes())
        else:
            continue
        digest.update(b"\0")
    return digest.hexdigest()


def git_value(root: Path, *args: str) -> str:
    command = ["git", "-c", f"safe.directory={root}", "-C", str(root), *args]
    try:
        return subprocess.check_output(command, text=True).strip()
    except (OSError, subprocess.CalledProcessError) as exc:
        fail(f"Cannot inspect Git state: {exc}")


def artifact_paths(root: Path, mode: str = "local") -> list[Path]:
    dist = root / "dist"
    worker_bundles = sorted(dist.glob("pims-vision3d-worker.*.js"))
    wasm_bundles = sorted(dist.glob("*.wasm"))
    if not worker_bundles:
        fail("Build must contain an isolated 3D programming Worker bundle.")
    if len(wasm_bundles) != 1:
        fail("Build must contain exactly one QuickJS WebAssembly binary.")
    goos = {"Linux": "linux", "Darwin": "darwin", "Windows": "windows"}.get(platform.system())
    goarch = {
        "x86_64": "amd64",
        "amd64": "amd64",
        "aarch64": "arm64",
        "arm64": "arm64",
        "armv7l": "arm",
        "armv6l": "arm",
        "i386": "386",
        "i686": "386",
    }.get(platform.machine().lower())
    if goos is None or goarch is None:
        fail(f"Unsupported build host: {platform.system()} {platform.machine()}")
    backend = dist / f"gpx_pims_vision_app_{goos}_{goarch}"
    if goos == "windows":
        backend = backend.with_suffix(backend.suffix + ".exe")
    if mode == "full":
        backends = [
            dist / "gpx_pims_vision_app_linux_amd64",
            dist / "gpx_pims_vision_app_linux_arm",
            dist / "gpx_pims_vision_app_linux_arm64",
            dist / "gpx_pims_vision_app_windows_amd64.exe",
            dist / "gpx_pims_vision_app_darwin_amd64",
            dist / "gpx_pims_vision_app_darwin_arm64",
        ]
    elif goos == "darwin":
        backends = [
            dist / "gpx_pims_vision_app_darwin_amd64",
            dist / "gpx_pims_vision_app_darwin_arm64",
        ]
    else:
        backends = [backend]
    return [
        *sorted(dist.glob("*.js")),
        dist / "plugin.json",
        wasm_bundles[0],
        dist / PANEL_ID / "module.js",
        dist / PANEL_ID / "plugin.json",
        *backends,
    ]


def manifest(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        fail(f"Invalid or missing plugin manifest {path}: {exc}")


def validate_manifests(root: Path) -> None:
    dist = root / "dist"
    app = manifest(dist / "plugin.json")
    panel = manifest(dist / PANEL_ID / "plugin.json")
    try:
        package = json.loads((root / "package.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        fail(f"Invalid package.json: {exc}")
    if app.get("id") != APP_ID or panel.get("id") != PANEL_ID:
        fail("Build output plugin IDs do not match the expected app and public panel.")
    if app.get("info", {}).get("version") != package.get("version"):
        fail("App plugin manifest version does not match package.json.")
    source_panel = manifest(root / PANEL_ID / "plugin.json")
    if panel.get("info", {}).get("version") != source_panel.get("info", {}).get("version"):
        fail("Public panel manifest version does not match its source manifest.")


def verify(root: Path) -> dict:
    dist = root / "dist"
    stamp_path = dist / STAMP_NAME
    try:
        stamp = json.loads(stamp_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        fail(f"No valid build stamp; run scripts/dev/build-plugin.sh: {exc}")

    validate_manifests(root)
    if not (dist / "module.js").is_file() or not (dist / PANEL_ID / "module.js").is_file():
        fail("App and public panel bundles must both exist.")

    mode = stamp.get("mode")
    if mode not in ("local", "full"):
        fail("Build stamp has an invalid mode.")
    paths = artifact_paths(root, mode)
    checksums: dict[str, str] = {}
    for path in paths:
        if not path.is_file() or path.stat().st_size == 0:
            fail(f"Required build artifact is missing or empty: {path.relative_to(root)}")
        if path.name.startswith("gpx_pims_vision_app_") and not os.access(path, os.X_OK):
            fail(f"Backend artifact is not executable: {path.relative_to(root)}")
        checksums[str(path.relative_to(dist))] = hashlib.sha256(path.read_bytes()).hexdigest()

    if stamp.get("source_digest") != source_digest(root):
        fail("Source files changed after this build; rebuild before installing.")
    if git_value(root, "branch", "--show-current") != "visao3D":
        fail("Local installation is restricted to branch visao3D.")
    if stamp.get("commit") != git_value(root, "rev-parse", "HEAD"):
        fail("Git HEAD changed after this build; rebuild before installing.")
    if stamp.get("artifacts") != checksums:
        fail("Build artifact checksums do not match the validated build stamp.")
    return stamp


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("stamp", "verify"))
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--mode", choices=("local", "full"))
    args = parser.parse_args()
    root = args.root.resolve()

    if args.action == "stamp":
        if args.mode is None:
            fail("--mode is required when stamping a build.")
        paths = artifact_paths(root, args.mode)
        for path in paths:
            if not path.is_file() or path.stat().st_size == 0:
                fail(f"Required build artifact is missing or empty: {path.relative_to(root)}")
            if path.name.startswith("gpx_pims_vision_app_") and not os.access(path, os.X_OK):
                fail(f"Backend artifact is not executable: {path.relative_to(root)}")
        payload = {
            "mode": args.mode,
            "branch": git_value(root, "branch", "--show-current"),
            "commit": git_value(root, "rev-parse", "HEAD"),
            "source_digest": source_digest(root),
            "artifacts": {
                str(path.relative_to(root / "dist")): hashlib.sha256(path.read_bytes()).hexdigest()
                for path in paths
            },
        }
        if payload["branch"] != "visao3D":
            fail("Build stamping is restricted to branch visao3D.")
        validate_manifests(root)
        stamp_path = root / "dist" / STAMP_NAME
        stamp_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        print(f"Stamped {args.mode} build: {stamp_path}")
        return

    stamp = verify(root)
    print(f"Verified {stamp.get('mode')} build artifacts and source fingerprint.")


if __name__ == "__main__":
    main()
