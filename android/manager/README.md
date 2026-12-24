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
| Pure logic | `src/main/java/dev/fushicho/manager/core/`: APK set planning, zip inspection, versions, storage estimate, checksums, install planning, the signing key, the run's step list (`RunSteps`), install log format and storage (`InstallLogs`), Discord's known signers (`Signers`), whether patched files left by a run can still be installed (`ReadyApks`), saving over a picked file without losing it (`SaveTarget`), errors the user can fix (`RunFailure`), background rules (`Background`), the patch options contract (`PatchChoices`), settings keys, theme, colour and installer choice (`Settings`), colour roles, palettes and contrast checks (`ColorRoles`), the home screen's main action (`HomeHero`), the step timeline groups (`Timeline`), the log list's titles and badges (`LogList`), the icon path parser (`SvgPath`), the permission checklist (`Permissions`), plugin headers and file checks (`Plugins`), the `safeMode` edit that keeps the rest of `config.json` (`ConfigJson`), the signing key backup format (`KeyBackup`), the settings file (`SettingsBackup`), the root installer's `pm` commands (`RootCommands`) and the home cards (`HomeCards`). No Android UI; unit-tested. |
| Android glue | `DiscordInfo`, `Patcher` (LSPatch call), `PatchJob` (reports each step), `PackageOps` (install/uninstall sessions), `RunState` (process-wide state, install log recorder, signer store, pending install), `WorkService` (foreground service and notifications), `RootInstall` (`pm` through `su`, APK data on stdin), `InstalledApps` (the Discords on the phone, including the separate app), `FushichoDocs` (Discord's files through the LSPatch documents provider and a persisted SAF tree grant), `ManagerDialogs` (about, share and copy). |
| Screens | Framework views, no AndroidX. `ui/` is the design system in code: `Design` (colour roles, type scale, spacing, cards, rows, buttons, chips, switches, fields, banners, empty states), `Dialogs` (styled dialogs), `Icons` (own vector icons drawn from path data, and the phoenix mark), `Screen` (`ScreenActivity`: theme and colours from Settings, Material You colours on Android 12+ when chosen, edge-to-edge insets, top bar, bottom navigation), `TimelineView` (the run's steps) and `Layouts`. Screens: `MainActivity` (Home: next step, Discord cards, the run, result), `PatchOptionsActivity`, `PluginsActivity`, `LogsActivity` and `LogViewerActivity`, `SettingsActivity`, `PermissionsActivity` (also shown at first start), `HelpActivity`. Only `MainActivity` is exported (launcher); the others are `exported="false"`. |

### Running in the background

While patching and installing, `WorkService` runs as a foreground service of type `dataSync`
(Android's type for local file processing) so the process keeps foreground priority when the
user switches apps. The patch itself stays on `MainActivity`'s executor. The service is started
with `startService` while the manager is on screen and promotes itself with `startForeground`;
if Android refuses (`ForegroundServiceStartNotAllowedException`, or the Android 15 `dataSync`
quota of 6 hours per 24), the work carries on without it. `onTimeout` stops it on Android 15+.
On Android 13+ the notification permission is requested before a run (after two refusals the
Permissions screen opens Android's settings instead, since Android stops showing the dialog); without
it the foreground service still runs and appears in the Task Manager. If the process is killed
anyway, the patched APKs stay in no-backup storage (`Pending`) and can still be installed.

### Root installer

With Settings › Installer › Root (offered only when an `su` binary is found), installs run as
`pm install-create` / `install-write` / `install-commit` through `su -c`. The commands hold only
numbers and checked names (session id, sizes, `fushicho_<n>.apk`, the user id); each APK is
streamed to `pm install-write … -` on stdin, like `adb install`, so no file path reaches the
shell. Every command's exit code and `Success` line are checked, and a failed session is
abandoned. Package verification and the installer name are left alone.

### Install logs

`noBackupFilesDir/install-logs/install-<start millis>.log`, newest 20 kept. The patch half is
rewritten on every step change; the install half is written into the same file, also after a
process restart (the run's id is kept in SharedPreferences).

The signing key is kept in `noBackupFilesDir/keys/` and `allowBackup` is off,
so Android's backup never copies it. Losing it (uninstalling the manager or clearing its
data) means the patched Discord has to be uninstalled before the next install. Settings ›
Back up signing key writes it to a file the user picks, encrypted with a password they type
(`core/KeyBackup.kt`: versioned header `FUSHIKEY`, PBKDF2-HMAC-SHA256 with 600,000 rounds and a
random salt, AES-256-GCM with the header as associated data; the payload is the PKCS#8 key and
the certificate chain, not a keystore file). Restore writes a fresh keystore of the phone's own
type over the old one in a single rename (`SigningKey.replace`). Manager settings export and
import as JSON (`core/SettingsBackup.kt`, listed keys only, never the key).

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
