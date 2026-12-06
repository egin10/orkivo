#!/usr/bin/env python3
"""Sets the Orkivo version everywhere and turns the CHANGELOG's Unreleased section into that release.

    python3 scripts/bump_version.py 0.1.0          # bump files, date the changelog section
    python3 scripts/bump_version.py --notes 0.1.0  # print that version's changelog section (used by CI)

Run from any folder; it edits files only, never commits or tags.
"""
import datetime
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SEMVER = re.compile(r"^\d+\.\d+\.\d+$")
CHANGELOG = ROOT / "CHANGELOG.md"


def set_json_version(path, version, count=1):
    """Replaces the first `count` "version" fields in place, keeping the file's formatting."""
    text = path.read_text()
    new, done = re.subn(r'"version": "[^"]+"', f'"version": "{version}"', text, count=count)
    if done != count:
        sys.exit(f"expected {count} version field(s) in {path}")
    path.write_text(new)


def set_cargo_version(path, version):
    text = path.read_text()
    new, count = re.subn(r'(?m)^version = "[^"]+"', f'version = "{version}"', text, count=1)
    if count != 1:
        sys.exit(f"no package version in {path}")
    path.write_text(new)


def notes(version):
    """Body of the `## [version]` section."""
    text = CHANGELOG.read_text()
    match = re.search(rf"(?ms)^## \[{re.escape(version)}\][^\n]*\n(.*?)(?=^## \[|\Z)", text)
    if not match or not match.group(1).strip():
        sys.exit(f"CHANGELOG.md has no notes for {version}")
    return match.group(1).strip()


def date_changelog(version):
    text = CHANGELOG.read_text()
    if f"## [{version}]" in text:
        sys.exit(f"CHANGELOG.md already has a {version} section")
    match = re.search(r"(?ms)^## \[Unreleased\]\n(.*?)(?=^## \[|\Z)", text)
    if not match or not match.group(1).strip():
        sys.exit("CHANGELOG.md: add notes under ## [Unreleased] first")
    today = datetime.date.today().isoformat()
    text = text.replace("## [Unreleased]\n", f"## [Unreleased]\n\n## [{version}] - {today}\n", 1)
    CHANGELOG.write_text(text)


def main(args):
    if len(args) == 2 and args[0] == "--notes":
        print(notes(args[1]))
        return
    if len(args) != 1 or not SEMVER.match(args[0]):
        sys.exit(__doc__)
    version = args[0]
    date_changelog(version)
    app = ROOT / "apps" / "desktop"
    set_json_version(app / "package.json", version)
    # The lockfile repeats the app version for the root package.
    set_json_version(app / "package-lock.json", version, count=2)
    set_json_version(app / "src-tauri" / "tauri.conf.json", version)
    set_cargo_version(ROOT / "crates" / "orkivo-core" / "Cargo.toml", version)
    set_cargo_version(app / "src-tauri" / "Cargo.toml", version)
    # Refresh only the workspace entries in Cargo.lock.
    subprocess.run(["cargo", "update", "--workspace", "--offline"], cwd=ROOT, check=True)
    print(f"Version set to {version}. Review the diff, commit 'Release v{version}', then tag v{version}.")


if __name__ == "__main__":
    main(sys.argv[1:])
