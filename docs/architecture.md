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

Ideas (not code) come from Revenge, Valenced, Kettu and Bunny (see
`docs/CREDITS.md` for each license): the script-loader hook, the "hijack an
existing native module method" bridge, blocking Sentry and analytics, finding
modules by source path, adding the settings entry, and scoping plugin patches. **No code is copied from them.**
LSPatch (GPL-3.0) is used as a library only by the manager, which is therefore GPL-3.0-or-later.

## Names

- Product: **Fushicho**. Target package: `com.discord` (also accept `com.discord.beta`/`com.discord.alpha` if they exist).
- Android package / namespace for the loader: `dev.fushicho.loader`; manager: `dev.fushicho.manager`.
- JS global: `globalThis.fushicho`.
- Data folder inside Discord: `<Discord dataDir>/files/fushicho/` (called `home` below).

## 1. Load order (loader → core)

The loader hooks React Native's script loading in Discord.

- **Bridgeless (first choice):** the native methods
  `ReactInstance.loadJSBundleFromFile(String, String)` and
  `loadJSBundleFromAssets(AssetManager, String)` in `com.facebook.react.runtime`. Every bundle
  load goes through them, and JNI registration fixes their names, so app shrinking can't rename
  them. Scripts run with the original `loadJSBundleFromFile(path, path)`.
- **Fallback:** if those can't be hooked, `loadScriptFromAssets(AssetManager, String, boolean)` and
  `loadScriptFromFile(String, String, boolean)` on `ReactInstance$loadJSBundle$1` and
  `ReactInstance$1` (anonymous classes, which a shrunk Discord build may rename).
- **Legacy architecture:** the same two methods on `com.facebook.react.bridge.CatalystInstanceImpl`.

In a *before* hook, once per React instance, it runs these scripts, then lets Discord's bundle load:

1. `home/native.js` – generated payload (section 2)
2. `home/fushicho.js` – the core, extracted from the loader APK asset `assets/fushicho.js`
   (or `home/dev/fushicho.js` if `config.devCore` is true, for local testing)
3. every `home/plugins/*.js`, sorted by file name

In safe mode (`config.safeMode` true, reason `"user"`; crash-loop safe mode, or an unreadable `config.json`, from section 5) the
loader runs `native.js` and the **packaged** core (never the dev core) and skips step 3. The core then keeps plugins and JS tweaks
off, so the user can still open the Fushicho settings and switch safe mode off. Native tweaks still apply in user safe mode;
a crash-loop start skips them (section 7, start guard).

## 2. Native payload (`home/native.js`)

```js
globalThis.__fushicho_native = {
  loaderVersion: "0.1.0",
  config: { ...contents of home/config.json... },
  discord: { versionName: "x", versionCode: 123 },
  paths: { home: "/data/user/0/com.discord/files/fushicho", plugins: ".../plugins" },
  safeModeReason: null | "user" | "crash-loop" | "config-unreadable",
  bridge: { version: 1 },
  nativeTweaks: {                       // one entry per native tweak (section 7)
    blockCrashReporting: { state: "partial", found: ["SentryInitProvider.onCreate"],
                           missing: ["CrashReporting.isDisabled"], note: "..." | null },
    blockAttribution:    { state: "active", found: ["AppsFlyerLib.getInstance"], missing: [], note: null }
  }
};
```

`nativeTweaks` is keyed by tweak id (don't rely on key order). Every entry has exactly
`state`, `found`, `missing` and `note`:
- `state`: `"active"` (everything expected was hooked), `"partial"` (something was hooked,
  something expected is missing), `"not found"` (nothing to hook in this Discord), `"off"`
  (switched off in `config.tweaks`; empty lists, `note` null) or `"error"` (the tweak failed or
  was skipped for this start; `note` says why).
- `found` / `missing`: target labels such as `"AppsFlyerLib.start ×3"` (×n = n overloads).
- `note`: one line for the user, or null.

The states describe the process that wrote `native.js`: a switch changed since then applies after
a restart. A tweak that hooks more later (AppsFlyer, when Discord first uses it) shows it the next
time `native.js` is written.

## 3. Config (`home/config.json`)

Created with defaults by the loader if missing. Unknown keys are kept.
If the file exists but can't be read (an I/O error), the loader uses the defaults for that
boot, starts it in safe mode (reason `"config-unreadable"`, section 5) and never writes the
file: `config.set` (and `fs.write`/`fs.delete` of `config.json`) answer with an error until
the loader has read the file again.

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
| `config.set` | `config object` | true (writes config.json atomically); an error while config.json can't be read (section 3) |
| `boot.ok` | – | true (resets the crash-loop counter, see 5) |
| `app.restart` | – | true (restarts Discord's process) |
| `app.info` | – | `{ versionName, versionCode, safeMode, safeModeReason }` |
| `log.write` | `text` | true (adds the core's log lines to `logs/loader.log`, each as `core | <line>`; at most 64 000 characters per call) |

## 5. Crash-loop protection

The loader increments `home/boot-count` each time it injects. The core calls
`boot.ok` about 10 seconds after Discord finished booting, which resets the counter.
If two starts in a row ended without `boot.ok`, the third start runs in safe mode
for that one boot and the counter resets. The loader signals this only through the
payload's `safeModeReason: "crash-loop"`: the payload's `config` is `config.json`
as it is (it does not force `config.safeMode`), and `config.json` is not changed,
so the start after it is normal again. The core treats a non-null `safeModeReason`
as safe mode, shows a toast and keeps plugins and JS tweaks off.

Reasons in `safeModeReason`:

- `"user"`: `config.safeMode` is true. Turned off from Discord with `app.setSafeMode(false)`.
- `"crash-loop"`: as above, for one boot. The user can still turn it off for that boot.
- `"config-unreadable"`: `config.json` exists but could not be read (section 3). The payload's
  `config` is the defaults (the stored one, which may have safe mode on or plugins disabled, is
  unknown), so plugins must not run on it. The loader refuses `config.set` for that boot, and the
  core does not write the config at all (changes stay in memory, `app.setSafeMode` changes
  nothing, safe mode can't be turned off) and its toast says that the config file couldn't be
  read and to restart Discord. Like `"user"` it resets the crash-loop counter; the next start
  that can read the file is normal.

Closing Discord within about 10 seconds also counts as a start without `boot.ok`.
Starts are not counted when the bridge or the core isn't present, because no `boot.ok`
could arrive then.

## 6. Core public API (`globalThis.fushicho`)

```ts
fushicho.version: string
fushicho.ready: boolean
fushicho.onReady(fn)
fushicho.log: { debug, info, warn, error }
fushicho.metro: { filters: { byProps, byName, byStoreName }, find, findAll, findByProps, findByName, findByStoreName, waitFor(filter, cb) => cancel, findByPath(path), waitForPath(path, cb) => cancel, moduleCount, pathCount }
fushicho.patcher: { before(obj, name, fn(args) => args?), after(obj, name, fn(args, result) => result?), instead(obj, name, fn(args, original)) } // each returns unpatch()
fushicho.plugins: { register(def), start(id), stop(id), setEnabled(id, bool), list() }
fushicho.tweaks: { list(), setEnabled(id, bool) }
fushicho.storage: { get(key), set(key, value) } // per plugin under config.plugins.settings, persisted via the bridge
fushicho.bridge: { call(method, ...args) => Promise }
fushicho.ui: { toast(text), openSettings(page?) }
// scoped plugin api only:
api.settings: { define(page) => problems[], get(key), set(key, value), open(subPage?) }
```

Plugin definition:

```js
fushicho.plugins.register({
  id: "hello", name: "Hello", description: "…", version: "1.0.0", authors: ["you"],
  start(api) { /* api = scoped fushicho: patches/waits made through it are undone on stop */ },
  stop() {}
});
```

Clarifications (v1, as implemented):

- `metro.moduleCount` is a number getter. Extra metro helpers: `findModule`, `onEach`.
- `waitFor` calls back at most once, synchronously if the module is already loaded; it also
  tests an ES module's `default` export; filters that throw count as "no match"; `cancel()` is idempotent.
- An `instead` hook gets `(args, original)`; call `original(args)` with an array. `unpatch()` is idempotent.
- Plugin definition: `id` and `start` are required; `name`, `description`, `version`, `authors`, `stop`,
  `settings` (a declarative settings page, see plugins.md "Settings pages") optional.
  A duplicate id is ignored (the first copy wins). A plugin registered after boot starts at once if enabled.
- A throwing `start` is logged, its scope is undone, and `plugins.list()` shows `running: false` and `error`.
  A throwing hook is logged and skipped.
- Scoped plugin `api`: `id`, `log`, `metro`, `patcher`, `storage` (per plugin), `onStop(fn)`, `onReady(fn)`,
  read-only `version`/`ready`, and the shared `plugins`, `tweaks`, `bridge`, `ui` and `app` objects.
  Plugins therefore get the raw bridge (it can read and write any file under `home` and restart Discord).
- Plugins are **not sandboxed**: they run in Discord's JS engine with the same access as Discord's own
  code, including the user's login token. Scoping only tracks what to undo on stop.
- Extra global API: `plugins.count`, `storage.remove/keys/flush`, `bridge.available`, `ui.openSettings(page?)`
  (page: `"plugins"`, `"tweaks"`, `"logs"`, `"about"`, `"plugin:<id>"` or `"plugin:<id>:<sub/page>"`),
  `app { safeMode, safeModeReason, setSafeMode(bool), restart(), info() }`; `app.info()` is a function
  that returns the loader and Discord versions and Fushicho's paths. Global `fushicho.storage`
  uses the `_shared` namespace.
- Logs: `[Fushicho]` / `[Fushicho:<pluginId>]` prefix, logcat tag `ReactNativeJS` (JS) and `Fushicho` (loader). Also written to `home/logs/`: `loader.log` (+ `loader.previous.log`, 512 KB cap, no debug lines), `core.log` (last 400 core lines, rewritten 2 s after new lines while the bridge is up) and `crash-*.txt` (uncaught Java exceptions, newest 5).
- Plugins and the core are written to ES2016 (Hermes); the core build checks this.
- Hermes note: a later script's top-level `var` replaces a global accessor without calling its setter,
  so the core traps `__d`/`__r` rather than relying on `__METRO_GLOBAL_PREFIX__` being observed.
- Bridge details: paths reject backslashes and control characters; `fs.list` of a missing folder is `[]`;
  `fs.delete` is recursive and never follows symlinks; 16 MiB limit on `fs.read`/`fs.write`;
  a corrupted config.json is kept as `config.json.corrupt` and defaults are used.
- Settings UI (`core/src/ui/`): `kit.ts` looks Discord's design components (TableRow, TableRowGroup,
  TableSwitchRow, TableRadioGroup, Stack, Text, TextInput), colour tokens, NavigationNative and the
  asset registry up once and falls back to plain React Native views with its own palette for anything
  missing; `screens.ts` draws the main, Plugins, plugin, Tweaks, Logs and About pages; `pages.ts`
  checks and draws plugin settings pages. Pages after the first are pushed on Discord's navigation
  stack as a second route (`FUSHICHO_SETTINGS_PAGE`, registered with `parent` set to the main route
  and `unsearchable`); without navigation, or when Discord's navigator doesn't list that route,
  they stack inside the screen with a Back row and the hardware back button. Each page is drawn inside an error boundary. Every lookup and fallback is
  logged ("settings ui: ...").
- Risk: a top-level throw in an injected script reaches React Native's error handler before
  Discord's own exists and may close the app; crash-loop protection covers repeated failures.

Discord finished booting = the first zero-delay timer after the first global `__r(...)` call
(Metro's boot calls), see `core`.

Ready fallback: if the global `__r` call is never seen (for example a Discord build that uses a
Metro global prefix on Hermes, see the Hermes note above), the core probes for Metro's globals
from timers. The probe starts when timers exist: either they already do when the core runs
(bridgeless React Native), a script assigns `setTimeout` (the core watches it with an accessor),
or the answer to a `bridge.info` call the core makes at start arrives. That last path is the one
old-architecture React Native needs: its `polyfillGlobal` installs `setTimeout` with
`Object.defineProperty`, which replaces the accessor without calling its setter, while a bridge
answer comes from native in a later task, after the bundle's synchronous code. If that call fails
because the bridge's native module can't be built yet (old architecture, before the bundle sets
`__fbGenNativeModule`), it is made once more after that assignment. Starting the probe twice is
harmless.

Degraded ready: if the probe still can't find Metro after about 15 seconds, the core logs a
warning and still marks Discord as booted and sends `boot.ok`, so this doesn't trigger crash-loop
safe mode. Plugins start, but module finders find nothing (and `waitFor` doesn't call back) until
modules appear.

## 7. Tweaks

Native (loader, Kotlin) – applied at process start, also in safe mode (a change needs a restart).
Discord's own Java methods have been renamed (R8) since about 352, so native tweaks hook library
classes that keep their public names (Sentry, AppsFlyer, Adjust) and report what they found in
`nativeTweaks` (section 2). Each hook is wrapped: a failing callback is logged and the original
method runs. A blocked call returns a safe value for its return type (nothing for `void`,
`false`/0 for primitives, the object itself for builder-style calls); a method with no safe value
is not blocked.
- `blockCrashReporting` (default on): Sentry crash reporting off.
  - `com.discord.crash_reporting.CrashReporting.isDisabled()` returns true (older Discord). Its
    `init` is never blocked (Discord asserts that it ran). On renamed builds this target is
    missing and the state is `partial`; the class's method signatures are logged once
    (`CrashReporting methods (n): ...`) so a later version can pick a target by type.
  - `io.sentry.android.core.SentryInitProvider.onCreate()` returns true without starting Sentry.
  - Every static `io.sentry.android.core.SentryAndroid.init(...)` and `io.sentry.Sentry.init(...)`
    overload returns without starting Sentry, so Sentry's static API stays a no-op.
  - Probe only: logs whether React Native's Sentry module (`io.sentry.react.RNSentryModule`) exists.
- `blockAttribution` (default on): install-attribution SDKs never start or send.
  - AppsFlyer: `AppsFlyerLib.getInstance()` is hooked; the first object it returns has the
    `start`, `init`, `logEvent`, `logSession`, `logLocation`, `logAdRevenue`,
    `sendPushNotificationData`, `updateServerUninstallToken` and `sendAdRevenue` methods of its
    (obfuscated) class blocked. Deep-link calls are left alone.
  - Adjust: the static `com.adjust.sdk.Adjust.onCreate`, `initSdk`, `trackEvent`, `onResume`,
    `onPause` and similar calls are blocked.
  - `not found` when Discord ships neither.

The core shows each native tweak as a row in Settings with no JS effect, reading its state from
`nativeTweaks`; the switch is stored in `config.json` like any tweak.

Start guard: `home/native-pending` counts starts that applied native tweaks but never reached
Discord's bundle; it goes back to 0 when `native.js` is written. After 2 such starts in a row, or
when this start will be a crash-loop safe-mode start (section 5), native tweaks are skipped for
that start and each enabled one reports `error` ("skipped for this start: ..."), so a tweak that
breaks Discord's start can still be switched off from Discord.

Log lines (`loader.log`): one `Tweak <id>: <state> (<found>; missing: <missing>) - <note>` per
tweak (again if it hooks more later) and one summary per start,
`native tweaks: blockCrashReporting=partial blockAttribution=active`.

JS (core) – applied when the core loads/boots, each can be switched off:
- `noTrack` (default on): drop analytics requests (`/api/v*/science`, `/api/v*/metrics`, `/api/v*/track`) locally.
- `startNotice` (default on): a toast "Fushicho <version> loaded." once Discord is ready.
- others are added in `core/src/tweaks/` with an id, a default and apply/undo functions.

Speed gains are modest: a mod can't rewrite Discord. Tweaks remove background work
(tracking, crash reporting).
