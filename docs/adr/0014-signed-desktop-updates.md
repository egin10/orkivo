# ADR 0014 — Signed desktop updates

Status: Implemented for Linux AppImage builds. Signed release and native update validation pending.

## Context

Users need to see their installed Orkivo version and find the latest stable release from the desktop app. Existing beta installers are unsigned.

## Decision

Use GitHub Releases as the public release source. Read the installed version from Tauri package metadata. Compare stable release tags using SemVer and check at launch. A dismissible toast presents a newer release and offers a manual recheck. The check sends no workspace or provider data.

Use Tauri's updater for the Linux AppImage path. Enable installation only for builds containing the Orkivo public key and releases with an updater manifest. Require a signature bound to the announced version. Installation requires a user action and an idle app. The updater verifies and replaces the AppImage, then the user reopens it. Other builds open the official releases page for their package.

## Alternatives and consequences

A releases link alone cannot install an update from the app. Automatic installation could interrupt active terminal work. The selected flow needs a release signing key held by the release operator, a published manifest, and native update validation before release. See the [release build instructions](../../README.md#orkivo-updates).
