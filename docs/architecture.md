# Fushicho architecture and contracts

Fushicho modifies the **official Discord Android app** (React Native, Hermes).
It has four parts. This file is the contract between them: change it first,
then the code.

```
fushicho/
  core/        JS/TS that runs inside Discord's JS engine, before Discord's bundle
  plugins/     sample plugins (plain JS files)
  android/     Gradle root
    loader/    Xposed module (Kotlin): injects core + plugins, native tweaks, bridge
    manager/   Installer app (Kotlin) for phones without root (embeds loader via LSPatch)
  docs/        install guide, plugin API, this file
  .github/     CI: builds core, copies it into the loader, builds APKs
```

Ideas (not code) come from Revenge (GPL-3.0) and Kettu/Bunny (OSL-3.0):
the script-loader hook, the "hijack an existing native module method" bridge,
blocking Sentry, and scoping plugin patches. **No code is copied from them.**
LSPatch (GPL-3.0) is used as a library only by the manager.

## Names

- Product: **Fushicho**. Target package: `com.discord` (also accept `com.discord.beta`/`com.discord.alpha` if they exist).
- Android package / namespace for the loader: `dev.fushicho.loader`; manager: `dev.fushicho.manager`.
- JS global: `globalThis.fushicho`.
- Data folder inside Discord: `<Discord dataDir>/files/fushicho/` (called `home` below).

## 1. Load order (loader → core)

The loader hooks React Native's script loading in Discord:
`loadScriptFromAssets(AssetManager, String, boolean)` and
`loadScriptFromFile(String, String, boolean)` on
`com.facebook.react.runtime.ReactInstance$loadJSBundle$1`,
`com.facebook.react.runtime.ReactInstance$1` (bridgeless) and
`com.facebook.react.bridge.CatalystInstanceImpl` (legacy), whichever exist.

In a *before* hook, once per React instance, it runs these with the original
`loadScriptFromFile` (same `loadSynchronously` flag), then lets Discord's bundle load:

1. `home/native.js` – generated payload (section 2)
2. `home/fushicho.js` – the core, extracted from the loader APK asset `assets/fushicho.js`
   (or `home/dev/fushicho.js` if `config.devCore` is true, for local testing)
3. every `home/plugins/*.js`, sorted by file name

If `config.safeMode` is true, steps 2 and 3 are skipped (native tweaks still apply).

## 2. Native payload (`home/native.js`)

```js
globalThis.__fushicho_native = {
  loaderVersion: "0.1.0",
  config: { ...contents of home/config.json... },
  discord: { versionName: "x", versionCode: 123 },
  paths: { home: "/data/user/0/com.discord/files/fushicho", plugins: ".../plugins" },
  safeModeReason: null | "crash-loop" | "user",
  bridge: { version: 1 }
};
```

## 3. Config (`home/config.json`)

Created with defaults by the loader if missing. Unknown keys are kept.

```json
{
  "safeMode": false,
  "devCore": false,
  "tweaks": { "<tweakId>": true },
  "plugins": { "disabled": [], "settings": { "<pluginId>": {} } }
}
```

A tweak missing from `tweaks` uses its own default.

## 4. Bridge (core → loader), version 1

JS calls an existing React Native native module method that the loader hooks:

```js
NativeModules.FileReaderModule.readAsDataURL({ fushicho: { method: "fs.read", args: ["config.json"] } })
  // -> Promise resolving to { result: <value> } or { error: "message" }
```

The loader hooks `com.facebook.react.modules.blob.FileReaderModule.readAsDataURL(ReadableMap, Promise)`;
if the map has a `fushicho` key it runs the method and resolves the promise itself
(never calls the original); otherwise it calls the original.
Values cross as JSON-compatible data (strings, numbers, booleans, null, arrays, maps).

Methods (all paths relative to `home`; reject absolute paths and `..`):

| method | args | result |
|---|---|---|
| `bridge.info` | – | `{ version: 1, loaderVersion }` |
| `fs.read` | `path` | string, or null if missing |
| `fs.write` | `path, text` | true (creates parent folders, atomic write) |
| `fs.delete` | `path` | true/false |
| `fs.exists` | `path` | boolean |
| `fs.list` | `dir` | array of names |
| `config.get` | – | config object |
| `config.set` | `config object` | true (writes config.json atomically) |
| `boot.ok` | – | true (resets the crash-loop counter, see 5) |
| `app.restart` | – | true (restarts Discord's process) |
| `app.info` | – | `{ versionName, versionCode, safeMode, safeModeReason }` |

## 5. Crash-loop protection

The loader increments `home/boot-count` each time it injects. The core calls
`boot.ok` about 10 seconds after Discord finished booting. If the counter
reaches 3 before a `boot.ok`, the loader starts in safe mode
(`safeModeReason: "crash-loop"`) and resets the counter. The core shows a toast
in that case and plugins stay off until the user turns safe mode off.

## 6. Core public API (`globalThis.fushicho`)

```ts
fushicho.version: string
fushicho.ready: boolean
fushicho.onReady(fn)
fushicho.log: { debug, info, warn, error }
fushicho.metro: { filters: { byProps, byName, byStoreName }, find, findAll, findByProps, findByName, findByStoreName, waitFor(filter, cb) => cancel, moduleCount }
fushicho.patcher: { before(obj, name, fn(args) => args?), after(obj, name, fn(args, result) => result?), instead(obj, name, fn(args, original)) } // each returns unpatch()
fushicho.plugins: { register(def), start(id), stop(id), setEnabled(id, bool), list() }
fushicho.tweaks: { list(), setEnabled(id, bool) }
fushicho.storage: { get(key), set(key, value) } // per plugin under config.plugins.settings, persisted via the bridge
fushicho.bridge: { call(method, ...args) => Promise }
fushicho.ui: { toast(text) }
```

Plugin definition:

```js
fushicho.plugins.register({
  id: "hello", name: "Hello", description: "…", version: "1.0.0", authors: ["you"],
  start(api) { /* api = scoped fushicho: patches/waits made through it are undone on stop */ },
  stop() {}
});
```

Discord finished booting = the first zero-delay timer after the first global `__r(...)` call
(Metro's boot calls), see `core`.

## 7. Tweaks

Native (loader, Kotlin) – applied at process start:
- `blockCrashReporting` (default on): Discord's Sentry crash reporting off.

JS (core) – applied when the core loads/boots, each can be switched off:
- `noTrack` (default on): drop analytics requests (`/api/v*/science`, `/api/v*/metrics`, `/api/v*/track`) locally.
- others are added in `core/src/tweaks/` with an id, a default and apply/undo functions.

Speed gains are modest: a mod can't rewrite Discord. Tweaks remove background work
(tracking, crash reporting) and heavy effects.
