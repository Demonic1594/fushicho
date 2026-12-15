# Changelog

All notable changes to Fushicho are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project aims to follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - Unreleased

First alpha. Not yet tested on a real device.

### Added

- Loader (Xposed module, Kotlin) that hooks React Native's script loading in
  the Discord Android app and injects the native payload, the core and the
  plugins before Discord's bundle.
- Bridge (version 1) from the core to the loader, built on an existing React
  Native native module: files in Fushicho's folder, config, boot check,
  restart, app info.
- Crash-loop protection: three failed starts in a row turn on safe mode.
- Native tweak `blockCrashReporting`: turns off Discord's Sentry crash
  reporting.
- Core (JavaScript, runs in Hermes): Metro module finder with lazy `waitFor`,
  patcher (`before`/`after`/`instead`), plugin registry with per-plugin
  scoping, storage, logging and toasts.
- JavaScript tweak `noTrack`: drops Discord analytics requests locally.
- Manager app for phones without root, which patches Discord with LSPatch.
- Sample plugins: `hello`, `template`, `silent-typing`, `silent-call` and
  `clean-links`, with Node tests against a fake of the plugin API.
- Documentation: README, install guide, plugin guide, architecture contract,
  credits.

[Unreleased]: #unreleased
[0.1.0]: #010---unreleased
