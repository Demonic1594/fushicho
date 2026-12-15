# Changelog

All notable changes to Fushicho are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project aims to follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

First alpha, planned as 0.1.0. Patched and installed on a phone with Discord 357.17
on Android 17; the core runs inside Discord (its start notice shows).

### Added

- `loader.log` now has the core's own log lines too (bridge method `log.write`),
  and the loader notes the core's first bridge call. If the core can't reach
  the loader, a toast says why, and the start notice names a broken link.
- Modules can be found by the source path Discord reports for them
  (`metro.findByPath`, `metro.waitForPath`), through Discord's own
  `fileFinishedImporting` calls. Idea from Revenge Next / Valenced.
- Block tracking also drops events in Discord's own analytics handler
  (`AnalyticsActionHandlers.handleTrack`), before any request is made, as
  Kettu and Valenced do. Its status counts dropped events and blocked requests.
- The start notice says how many Discord modules Fushicho sees, or that it
  sees none.
- Share Fushicho's logs from the phone: **Settings › Fushicho › Logs** in Discord
  shares `loader.log` or `core.log` through Android's share sheet (copies it when
  sharing isn't available), and the manager's **Share a Fushicho log from Discord…**
  shares a log file picked in the system file picker.
- Loader (Xposed module, Kotlin) that hooks React Native's script loading in
  the Discord Android app and injects the native payload, the core and the
  plugins before Discord's bundle.
- Bridge (version 1) from the core to the loader, built on an existing React
  Native native module: files in Fushicho's folder, config, boot check,
  restart, app info.
- Crash-loop protection: if Discord fails to finish starting twice in a row,
  the third start is in safe mode (that start only; `config.json` is not
  changed). User safe mode is a config setting, switchable from Discord's
  settings. A `config.json` that exists but can't be read starts that boot in
  safe mode (reason `config-unreadable`) and is never overwritten.
- Native tweak `blockCrashReporting`: turns off Discord's Sentry crash
  reporting.
- Core (JavaScript, runs in Hermes): Metro module finder with lazy `waitFor`,
  patcher (`before`/`after`/`instead`), plugin registry with per-plugin
  scoping, storage, logging and toasts.
- JavaScript tweak `noTrack`: drops Discord analytics requests locally.
- Manager app for phones without root, which patches Discord with LSPatch.
- Desktop patch scripts (`scripts/patch-discord.sh` for Linux and macOS,
  `scripts/patch-discord.ps1` for Windows) that patch Discord with the same
  pinned LSPatch release and can install it with adb.
- CI publishes `fushicho-loader.apk`, `fushicho-manager.apk` and `SHA256SUMS`
  to a "Development build" prerelease (tag `dev`) on every push to `main`.
- Sample plugins: `hello`, `template`, `silent-typing`, `silent-call` and
  `clean-links`, with Node tests against a fake of the plugin API.
- Documentation: README, install guide, plugin guide, architecture contract,
  credits.
- Fixed release key: when the repository's `FUSHICHO_SIGNING_PASSWORD` secret
  is set, CI signs the published loader and manager with one key that stays the
  same across builds (kept in a draft release, protected by that password), so
  a new manager installs over the old one and keeps its patch key. The release
  notes show the certificate's SHA-256.
- Log files you can read without a computer, in Fushicho's folder inside
  Discord's files: `logs/loader.log` (this start, with the phone, Android and
  Discord versions), `logs/loader.previous.log` (the start before),
  `logs/core.log` (the core and plugins) and `logs/crash-*.txt` (Java crashes,
  newest five kept).
- JavaScript tweak `startNotice`: a short "Fushicho <version> loaded." notice
  once Discord has started, so you can see that the core runs.
- Settings row for the native tweak `blockCrashReporting` (applies after a
  restart; native tweaks also run in safe mode).
- Loader diagnostics: logs which route Discord's analytics requests take
  (React Native networking or OkHttp), so `noTrack` can be pointed at the
  right one.

### Fixed

- Settings entry on Discord 357.17: React Native's bridgeless NativeModules
  proxy claims to have every property, so it was taken for Discord's settings
  config and refused the change. Module finders now skip such catch-all
  objects, `byProps` needs each property to have a value, and the settings
  row keeps watching until a module takes it. Found in a loader.log from the
  phone.
- Settings entry for Discord's 2026 settings screens: the row has `useTitle`
  and `parent`; the overview screen is found by its source path as well as its
  name, and the section is added to a copy of Discord's memoized list instead
  of changing it in place; Discord's `createList` is patched too, so the
  section is added wherever the overview list is built.
- Loader: on Discord 357.17 Fushicho's scripts never reached Discord (no
  `native.js` in its folder). It now hooks the bridgeless `ReactInstance`
  at its native bundle-load methods, whose names can't be changed by app
  shrinking, and uses the old hook points only as a fallback.
- Loader: a hook check at start logs whether hooking works at all in this
  process (for new Android versions).

- Manager: coming back from Android's "install unknown apps" screen now
  continues the install by itself, and tapping **Install Fushicho** while a
  patched copy is waiting offers to install that copy instead of patching
  Discord a second time.

[Unreleased]: #unreleased
