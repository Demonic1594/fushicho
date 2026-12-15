# Fushicho Manager

Installer for phones without root. It rebuilds the installed Discord with
[LSPatch](https://github.com/JingMatrix/LSPatch): the Fushicho loader is embedded
as an Xposed module in integrated mode, and the result is signed with a key that
the manager creates on the phone. It is then installed through Android's
`PackageInstaller`. User guide: [`docs/install.md`](../../docs/install.md).

**License: GPL-3.0-or-later** ([`LICENSE`](LICENSE)), because the manager links
LSPatch, which is GPL-3.0. The rest of Fushicho keeps its own license.

## How it is put together

| Part | Where |
|---|---|
| LSPatch | The pinned release jar from [`lspatch.properties`](lspatch.properties) (version, URL, SHA-256). The build downloads it from GitHub, checks the hash and links its classes. Its `assets/lspatch/**` (loader dex, native libs, keystores) are copied into the APK's assets, where LSPatch looks them up with `getResourceAsStream`. |
| Loader | `:loader:assemble<Variant>` runs first, and its APK is packed as the asset `fushicho-loader.apk`. |
| Pure logic | `src/main/java/dev/fushicho/manager/core/`: APK set planning, zip inspection, versions, storage estimate, checksums, install planning and the signing key. No Android UI; unit-tested. |
| Android glue | `DiscordInfo`, `Patcher` (LSPatch call), `PatchJob`, `PackageOps` (install/uninstall sessions), `MainActivity` (framework views, no AndroidX). |

The signing key is kept in `noBackupFilesDir/keys/` and `allowBackup` is off,
so it never leaves the phone. Losing it (uninstalling the manager or clearing its
data) means the patched Discord has to be uninstalled before the next install.

## Build and test

```sh
cd android
./gradlew :manager:assembleDebug          # needs the Android SDK; downloads LSPatch from github.com
./gradlew :manager:testDebugUnitTest      # unit tests through AGP
./gradlew -p manager/compile-check test   # same tests without the Android SDK
```

`compile-check/` compiles the non-UI sources (and the Android glue) against
`org.robolectric:android-all` from Maven Central, with warnings as errors, and
runs the unit tests. It is for machines without the Android SDK.

The desktop scripts in [`scripts/`](../../scripts) use the same LSPatch pin, and
their tests check that the pin matches `lspatch.properties`.

## Updating LSPatch

1. Pick a release from <https://github.com/JingMatrix/LSPatch/releases>.
2. Download its `lspatch-*-release.jar`, compute its SHA-256 and update
   `lspatch.properties`, `scripts/patch-discord.sh` and `scripts/patch-discord.ps1`.
3. Re-read `Patcher.kt` against the new `PatchSpec`/`ApkPatcher` API (it is not
   stable between releases) and run all tests. `ExternalConstantsTest` fails if the
   LSPatch asset paths that the manager relies on have moved.
