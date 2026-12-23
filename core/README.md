# Fushicho core

The JavaScript half of Fushicho. The loader runs `dist/fushicho.js` inside Discord's Hermes engine **before** Discord's own bundle. The core watches Metro modules as they load, gives plugins a patcher and storage, applies tweaks such as No Track, and adds a Fushicho screen to Discord's settings.

The contract with the loader (load order, native payload, `config.json`, bridge v1, crash-loop protection, public API) is [`docs/architecture.md`](../docs/architecture.md). This folder implements the JavaScript side of it.

## Build and test

Requires Node.js 22 or newer. There are no runtime dependencies: everything bundles into one file.

```sh
npm ci              # install dev tools (esbuild, typescript, acorn, hermes-compiler)
npm run build       # writes dist/fushicho.js, checks its syntax, then compiles it to dist/fushicho.98.hbc
npm run typecheck   # tsc --noEmit
npm test            # build, then run every test in test/ against dist/
```

`npm run build` fails if the output contains syntax that Hermes may reject (see below). The `.hbc` file is the same core as
Hermes bytecode, one per bytecode version in `scripts/bytecode.mjs`; the loader runs it when Discord's bundle has that version
and `fushicho.js` otherwise. On a computer `hermes-compiler` has no build for, the step is skipped with a message.

### Optional checks with real Hermes binaries

Two tests run only when you point them at Hermes binaries:

| Variable | What it runs | Where to get it |
| --- | --- | --- |
| `HERMES_BIN` | Runs the built core, a test plugin and a fake Discord bundle in the Hermes shell, and checks boot, modules, toast, blocked analytics, patching, `boot.ok` and the settings screen | `npm pack hermes-engine-cli@0.12.0`, then `package/linux64-bin/hermes` |
| `HERMESC_BIN` | Compiles `dist/fushicho.js` to bytecode with the Hermes V1 compiler | `npm pack hermes-compiler`, then `package/hermesc/linux64-bin/hermesc` |

```sh
HERMES_BIN=/path/to/hermes HERMESC_BIN=/path/to/hermesc node --test test/build.test.mjs
```

Without these variables the five engine tests are reported as skipped.

## Hermes compatibility

- esbuild bundles `src/index.ts` to one IIFE with target `es2016`, minified without renaming anything (only whitespace and comments go; `scripts/build-options.mjs`), so names in stack traces stay readable. `node bench/startup.mjs` compares the load time of the build variants.
- `scripts/check-syntax.mjs` parses the output with acorn as ES2016 and rejects `class` and `with`. Older Hermes releases reject `class`, so the core uses function constructors instead.
- The output is checked in two real engines: the Hermes 0.12 shell runs it end to end, and the Hermes V1 compiler compiles it.
- One Hermes behaviour shapes the design: when a later script declares a top-level `var` that already exists on the global object as an accessor, Hermes replaces the accessor **without calling its setter** (V8 calls it). So the core cannot see Metro's `__METRO_GLOBAL_PREFIX__` being set. It traps `__d` and `__r` instead, which Metro assigns, and detects a non-empty prefix late (see Known limits).

## Modules

| File | What it does |
| --- | --- |
| `src/index.ts` | Entry point. Reads the native payload and config, decides safe mode, wires every module together, exposes `globalThis.fushicho`, marks ready and sends `boot.ok` about 10 s later. Any failure is logged and Discord carries on without the core. |
| `src/env.ts` | Reads `globalThis.__fushicho_native` defensively. |
| `src/logger.ts` | Tagged logging through `nativeLoggingHook`, then `console`, then `print`. Never throws, even on cyclic or hostile values. |
| `src/metro.ts` | Traps Metro's `define` and `require`, records each module's exports as it initialises, detects ready on the first global `require` call. Filters `byProps`, `byName`, `byStoreName`; `find`, `findAll`, `findModule`, `waitFor`, `onEach`, `moduleCount`. Modules that throw or export nothing useful are skipped. |
| `src/patcher.ts` | `before`, `after` and `instead` hooks. Several owners can patch one function; each unpatch removes only its own hook. Works on constructors and getter-only properties; refuses read-only ones with a clear error; never overwrites someone else's replacement. A failing hook is logged and the original still runs. |
| `src/scope.ts` | Per-plugin and per-tweak bookkeeping, so stopping a plugin undoes its patches, waits and listeners. |
| `src/bridge.ts` | Bridge v1 client over `FileReaderModule.readAsDataURL`, with clear errors for each failure mode and a 15 s timeout. |
| `src/config.ts` | Normalises `config.json`, keeps unknown keys, saves through the bridge with a 300 ms debounce. A failed save keeps changes in memory and is logged once. |
| `src/storage.ts` | Per-plugin JSON storage inside the config (`get`, `set`, `remove`, `keys`, `flush`). The global `fushicho.storage` uses the namespace `_shared`. |
| `src/plugins.ts` | Plugin registry: validates ids, starts plugins after ready unless disabled or in safe mode, isolates start and stop failures, persists enabled state. |
| `src/tweaks/index.ts` | Tweak registry: applies enabled tweaks, turns them on and off live, persists the choice. Keeps each tweak's report (found and missing targets, state), logs the `tweaks:` summary line 30 s after ready, and runs tweakGuard's error counting. |
| `src/tweaks/xhr.ts` | Shared request blocking over React Native's `XMLHttpRequest` for noTrack and quietStartup: answers a claimed request locally, as an empty 204 or as a network failure. |
| `src/tweaks/noTrack.ts` | No Track (on by default). Answers Discord analytics requests (`/api[/vN]/science`, `/metrics`, `/track`, `/beaker` on discord.com and discordapp.com) locally with HTTP 204, drops TRACK actions in Discord's analytics handler (calling their `resolve`), and no-ops the metrics collector and `trackNetworkAction`. |
| `src/tweaks/sentryOff.ts`, `badValues.ts`, `crashLog.ts`, `crashRecover.ts`, `startupTimings.ts`, `quietStartup.ts`, `tweakGuard.ts`, `native.ts` | The other tweaks; see `docs/architecture.md` section 7. |
| `src/ui/toast.ts` | Android toasts through React Native's `ToastAndroid`, with a native-module fallback; queues messages until ready. |
| `src/ui/settings.ts` | Adds a Fushicho row to Discord's settings and a screen with safe mode, tweaks, plugins and a restart button. `fushicho.ui.openSettings()` opens it, or shows a native dialog if the row could not be added. The screen sits in an error boundary. |
| `src/util.ts` | Small helpers: error text, JSON-safe cloning, timers that wait for `setTimeout` to exist. |

### Tweaks considered and rejected

- **Force reduced motion.** Discord for Android has its own Reduced Motion toggle; forcing the OS setting would override the user's choice.
- **Disable animations globally.** Breaks code that waits for animation callbacks.
- **Silence console output.** Little speed gain, and it hides errors when debugging.
- **Replace `globalThis.__SENTRY__` with a fake carrier.** Invasive and can't be undone; `sentryOff` no-ops `initSentry` instead.
- **Rely on Discord's analytics functions alone.** Their internal names change between versions, so noTrack keeps blocking by URL too and reports which of its targets it found.

## Tests

`npm test` runs about 470 tests with `node:test` against the built `dist/fushicho.js`. Each test loads the core into a fresh `vm` context with a fake native payload, an in-memory bridge, fake timers and a fake Metro bundle (`test/fixtures`, `test/helpers`). They cover, among others:

- Metro: ready detection, empty and non-empty prefixes, Metro 0.88 globals, Hermes `var` semantics, segments, modules that throw, `null` or hostile exports, lazy modules, the core loading after the bundle, and loading twice.
- Patcher: stacking, unpatch in any order, constructors, getters, read-only targets, failing hooks, third-party replacement.
- Plugins and storage: invalid ids, duplicates, async start failures, disable persistence, storage isolation.
- Bridge: every error path, including timeout and an unhooked `FileReaderModule`.
- Boot: crash-loop and config-unreadable safe mode (nothing written, safe mode stays on), `boot.ok`, missing payload, failed or refused config saves, safe mode on and off.
- Ready fallback: timers installed with `polyfillGlobal` (old-architecture React Native, `Object.defineProperty` with a getter), where the bridge answer starts the Metro probe, also in the Hermes shell.
- No Track: 26 analytics URLs that must be blocked and 30 look-alikes that must not (other hosts, ports, user info, other schemes, similar paths), plus `XMLHttpRequest` and `fetch` behaviour.
- Tweaks (`test/tweaks.test.mjs`): every tweak with its targets present and absent, the report states and the `tweaks:` summary line, native tweak reports from the payload (valid, invalid, missing, switched since start), tweakGuard turning a tweak off after 3 errors (config unchanged), plugin hook errors, and a table of message, sign-in, gateway, voice and media URLs quietStartup must never touch.
- Settings: the row, the section, the screen rendering, navigation and the dialog fallback.

## Not yet verified on a device

These rely on Discord internals that were researched from other client mods but not yet confirmed in a running Discord build:

- The settings entry: the module exporting `SETTING_RENDERER_CONFIG`, a component named `SettingsOverviewScreen` and its section layout, and navigation through `getRootNavigationRef`. If any of these differ, the core logs a warning and `openSettings()` falls back to the native dialog.
- Where `FileReaderModule` lives (TurboModule proxy, `nativeModuleProxy` or `NativeModules`); all three are tried.
- That Discord's analytics go through React Native's `XMLHttpRequest`, not native networking.
- That Discord's Hermes bundle keeps function names, which `byName` depends on.
- The tweaks' targets in Discord 357 (Sentry's JS modules, the metrics collector, `trackNetworkAction`, the `ErrorBoundary` class, the Flux dispatcher, `AppStartPerformance`). Each tweak reports what it found; the `tweaks:` line in `loader.log` says which are active, partial or not found.
- That Discord uses an empty Metro global prefix.
- Ready timing and `ToastAndroid` availability at that moment.
- The Hermes version Discord ships; tested here with the Hermes 0.12 shell and the Hermes V1 compiler only.

## Known limits

- If Discord ever uses a non-empty Metro global prefix, modules defined before the first `require` call cannot be seen on Hermes, and the global `__r` call isn't seen either. The core then probes for Metro from timers; the probe starts once timers exist (already there, assigned to `setTimeout`, or, on old-architecture React Native whose `polyfillGlobal` defines `setTimeout` without our setter running, when the answer to a `bridge.info` call made at start arrives). If the core can't find Metro at all, it logs a warning and still reports a good boot (`boot.ok`) in a degraded mode: plugins start, but module finders find nothing until modules appear.
- If the loader couldn't read `config.json` (payload `safeModeReason: "config-unreadable"`), the core runs in safe mode for that start, shows a toast saying the config file couldn't be read, never writes the config (changes stay in memory) and can't turn safe mode off until Discord restarts.
- Plugins are not sandboxed. They get the same `bridge` and `app` objects as the global API and run with Discord's full access to the account, including the login token.
- Each save rewrites the whole `config.json`. A manager app writing the same file at the same moment can lose one side's change.
