# Changelog

All notable changes to Fushicho are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project aims to follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

First alpha, planned as 0.1.0. Patched and installed on a phone with Discord 357.17;
not yet confirmed working inside Discord.

### Added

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

### Fixed

- Manager: coming back from Android's "install unknown apps" screen now
  continues the install by itself, and tapping **Install Fushicho** while a
  patched copy is waiting offers to install that copy instead of patching
  Discord a second time.

[Unreleased]: #unreleased
