# Fushicho – Android

Gradle root for the Android side of Fushicho. See [`docs/architecture.md`](../docs/architecture.md)
for the contract between the parts.

| Module | What it is |
|---|---|
| `xposed-api/` | Compile-only stubs of the Xposed API 82 classes the loader uses. Never packaged: LSPosed / LSPatch provide the real classes at runtime. |
| `loader/` | The Xposed module (`dev.fushicho.loader`). Injects the core and plugins into Discord, installs the bridge and native tweaks. |
| `manager/` | Installer app for phones without root (see its own README). |
| `compile-check/` | Standalone JVM build: compiles the loader without the Android SDK and runs its unit tests. |

## Building the APKs

Requirements: JDK 21 (the pinned LSPatch jar that the manager links needs Java 21), the Android SDK with `platforms;android-35`
(`sdk.dir` in `android/local.properties` or `ANDROID_HOME`), Node.js 22 for the core.

```sh
# 1. Build the core; the loader packages core/dist/fushicho.js (and the same core as
#    Hermes bytecode, fushicho.<version>.hbc) as assets
cd core && npm ci && npm run build && cd ..

# 2. Tests and debug APKs
cd android
./gradlew :loader:testDebugUnitTest :loader:assembleDebug :manager:assembleDebug
```

If step 1 was skipped, the loader build stops with
`The Fushicho core is not built: …/core/dist/fushicho.js is missing or empty`.

APKs end up in `loader/build/outputs/apk/debug/` and `manager/build/outputs/apk/debug/`.
GitHub Actions (`.github/workflows/build.yml`) runs the same build and tests on every push. On pushes
to `main` it also publishes non-debuggable builds, `fushicho-loader.apk` and `fushicho-manager.apk`
with `SHA256SUMS`, to the "Development build" prerelease (tag `dev`) on the Releases page. They are
signed with Fushicho's fixed key when the `FUSHICHO_SIGNING_PASSWORD` repository secret is set
(the keystore itself is kept in a draft release named `signing-key`), and otherwise with a
throwaway debug key (see [`docs/install.md`](../docs/install.md#updating)). Local and pull-request
builds always use the debug key.

## Compile check without the Android SDK

`compile-check/` compiles the loader's Kotlin sources and the Xposed stubs against Robolectric's
`android-all` jar (the full Android 15 / API 35 framework, from Maven Central) and runs the loader
unit tests twice: once against Android's own `org.json` (from `android-all`) and once against the
`org.json` jar that the AGP unit tests use. Kotlin warnings are errors.

```sh
cd android
./gradlew -p compile-check build          # or: gradle -p compile-check build
```

The first run downloads about 185 MB (`android-all`). It checks that the code compiles and that
the pure logic works; it does not check AGP build scripts, resources or the manifest (CI does).

## What the loader does

Everything lives in Discord's data folder, `files/fushicho/` (`home`):

| File | Written by | Purpose |
|---|---|---|
| `config.json` | loader, bridge | Settings (contract §3). A corrupted file is kept as `config.json.corrupt` and replaced by defaults. |
| `native.js` | loader | Payload set as `globalThis.__fushicho_native` before anything else runs (contract §2). |
| `fushicho.js` | loader | The core, copied out of the loader APK when its size differs, or its CRC when it is about to run. |
| `fushicho.hbc` | loader | The core as Hermes bytecode, used instead when it fits Discord's bytecode version (contract §1). |
| `fast-core` | loader | How the last tries with `fushicho.hbc` went; after two failures the plain core is used. |
| `dev/fushicho.js` | you | Used instead of the packaged core when `config.devCore` is `true`. |
| `plugins/*.js` | you / core | Plugins, run in file-name order (code-point order, hidden files skipped). |
| `logs/` | loader, core | `loader.log` and the one before it, `core.log`, and the newest five `crash-*.txt`. |
| `boot-count` | loader, bridge | Crash-loop counter (contract §5). |
| `boot-start` | loader | The process that made the last count (`<pid> <ms>`, plus ` x<n>` for n counts), so the next start can ask Android whether it crashed (Android 11+, contract §5). |
| `native-pending` | loader | Native tweaks' start guard: starts that died before Discord's bundle loaded (contract §7). |
| `native-start` | loader | The process that made that count (`<pid> <ms>`), so the next start can ask Android whether it crashed (Android 11+, contract §7). |

Order of work in Discord's main process (other processes are ignored):

1. Read `config.json`, apply native tweaks (`pinReactNative` first, then `blockCrashReporting`,
   `blockAttribution`, `fastCore`) and log
   `native tweaks: <id>=<state> ...`; the states go into `native.js` as `nativeTweaks`.
2. Hook `FileReaderModule.readAsDataURL` for the bridge (contract §4).
3. Hook React Native's script loading. Before Discord's bundle loads into a React instance (once
   per instance), run `native.js`, the core and the plugins with the same `loadSynchronously` flag.
   `native.js` says which bundle is loading (`discord.bundle`, its file's size and date or the OTA
   commit), and `loader.log` gets a `bundle:` line.
4. Hook Discord's first screen for recovery: the safe-mode shortcut, the two-finger hold and the
   safe-mode notice (contract §5).

Every hook is wrapped: a failure is logged and Discord carries on as if Fushicho were not there.
If no core is available, plugins are skipped too (they need `globalThis.fushicho`).

### Safe mode

In safe mode the loader runs `native.js` and the **packaged** core (never `dev/fushicho.js`) and
no plugins; the core keeps JS tweaks off, so the user can turn safe mode off in Discord's
**Settings > Fushicho**. Native tweaks still apply, except on a crash-loop start (they are
skipped for that start, and after 2 starts in a row that stopped before Discord's bundle loaded).

- `config.safeMode: true` (reason `"user"`): every start until the user turns it off.
- Crash loop (reason `"crash-loop"`): the counter goes up on every injection and back to 0 on
  `boot.ok`. When it would reach 3 (two boots in a row ended without `boot.ok`), that third boot
  runs in safe mode and the counter resets. The payload only carries `safeModeReason`; it does not
  force `config.safeMode`, and `config.json` is not changed, so the boot after it is normal again.
  Closing Discord within ~10 s of opening it only counts on Android 10 and older, which can't say
  how the last start ended. Starts are not counted when the bridge or the core isn't present.

### Logs

```sh
adb logcat -s Fushicho
```

Info, warnings and errors also go to the LSPosed / LSPatch log.

## Verified here vs. on a device

Checked locally: the Kotlin code compiles against the API 35 framework; the Xposed stubs' member
descriptors match rovo89/XposedBridge (API 82) and LSPosed's legacy API; the pure logic is unit
tested (paths, config, crash-loop counter, payload, script order, bridge methods, core extraction).

Only a real device can confirm: that Discord's current build still has the hooked React Native
classes and methods, that the bridge round-trip works through TurboModules, that
`CrashReporting.isDisabled()` exists and the tweak is harmless, that `app.restart` relaunches
Discord cleanly (Android 14 and later: the launcher activity is requested and the process ended in
the same main-thread step; see docs/architecture.md, "Reload and restart"), and that `app.reload`
finds React Native's `ReactHost.reload`.
