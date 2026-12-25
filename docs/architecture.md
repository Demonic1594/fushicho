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
   (or `home/dev/fushicho.js` if `config.devCore` is true, for local testing). When the APK also
   has the core as bytecode for the version Discord runs, `home/fushicho.hbc` runs instead (below).
   Both files come from a newer signed core when one was downloaded (section 9)
3. every `home/plugins/*.js`, sorted by file name

The core file is built minified without renaming (`core/scripts/build-options.mjs`): only
whitespace and comments go, so every function keeps its name in Hermes stack traces and in
`fn.name`. esbuild's syntax minifier and identifier renaming are left out on purpose (the first
drops names of function expressions, the second turns stack traces into one-letter names, and
`keepNames` would add about 1100 helper calls at run time). `node core/bench/startup.mjs`
(`HERMES=<hermes CLI>` for Hermes) builds the three variants and times loading each with a fake
environment. Hermes 0.12 CLI on a PC, median of 31 runs, core only:

| | bytes | gzip | node | Hermes (eager) | Hermes `-lazy` |
|---|---|---|---|---|---|
| as written | 469 072 | 110 461 | 12 ms | 291 ms | 45 ms |
| minified, names kept (shipped) | 328 301 | 95 051 | 12 ms | 290 ms | 45 ms |
| fully minified, `keepNames` | 270 099 | 91 340 | 13 ms | 318 ms | 49 ms |

The file is 30% smaller (less to extract and read on each start), but parse and compile time
doesn't change measurably: Hermes' cost is compiling the code, not reading its text.

**Precompiled core** (native tweak `fastCore`, default on). So the build also compiles that file to
Hermes bytecode, `core/dist/fushicho.<version>.hbc` (`core/scripts/bytecode.mjs`, with the pinned
`hermes-compiler` package; now version 98), and the loader APK carries it as an asset. Loading and
running the core's top level through `evaluateJavaScript` in Hermes V1 (`hermes-v250829098.0.19`,
bytecode 98) on a PC takes 56 ms from source and 1.1 ms from bytecode (median of 25 runs each). On a
phone it is not measured yet; the `startupTimings` tweak shows the difference. Inlining is off (`-fno-inline`), so stack traces keep every function's
name, and they still say `fushicho.js:line:column`.

Bytecode runs only on the exact version it was made for, so the loader never guesses:

- It reads the version from the first 12 bytes of the bundle Discord is loading (magic
  `C6 1F BC 03 C1 03 19 1F`, then the version as a little-endian u32) and takes
  `assets/fushicho.<version>.hbc`. No such asset, or a bundle that isn't bytecode: the plain core.
- It extracts it to `home/fushicho.hbc` and checks that file's header too. Any error: the plain core.
- `home/fast-core` notes the try (`<core id> <failures> <1 while trying>`) before the core runs;
  the core's first bridge call clears it (`bridge.info` or its first log lines, as soon as the
  bridge can be reached, seconds before `boot.ok`), so closing Discord early isn't a failure. After a try that never got that far the next start runs the plain core,
  and after 2 in a row every start does, until Fushicho or Discord's bytecode version changes or
  the tweak is switched off and on. Without the bridge no call can arrive, so the plain core runs. A crash after that first call counts for the boot guard
  (section 5), whose safe mode runs the plain core.
- Safe mode and the dev core always run plain JavaScript.
- When React Native can't load `home/fushicho.hbc`, the plain core runs in the same start. When no
  core could be loaded, the plugins are skipped.

In safe mode (`config.safeMode` true, reason `"user"`; crash-loop safe mode, or an unreadable `config.json`, from section 5) the
loader runs `native.js` and the **packaged** core (never the dev core) and skips step 3. The core then keeps plugins and JS tweaks
off, so the user can still open the Fushicho settings and switch safe mode off. Native tweaks still apply in user safe mode;
a crash-loop start skips them (section 7, start guard).

## 2. Native payload (`home/native.js`)

```js
globalThis.__fushicho_native = {
  loaderVersion: "0.1.0+e14ee25", // published builds: with the commit they were made from
  config: { ...contents of home/config.json... },
  discord: { versionName: "x", versionCode: 123,
             bundle: { key: "file:41234567:1765000000000", source: "file", path: "/data/.../index.android.bundle",
                       size: 41234567, modified: 1765000000000, commit: null } | null },
  paths: { home: "/data/user/0/com.discord/files/fushicho", plugins: ".../plugins" },
  safeModeReason: null | "user" | "crash-loop" | "config-unreadable",
  bridge: { version: 1 },
  nativeTweaks: {                       // one entry per native tweak (section 7)
    pinReactNative:      { state: "active", found: ["launch_client=legacy"], missing: [], note: "..." },
    blockCrashReporting: { state: "partial", found: ["SentryInitProvider.onCreate"],
                           missing: ["CrashReporting.isDisabled"], note: "..." | null },
    blockAttribution:    { state: "active", found: ["AppsFlyerLib.getInstance"], missing: [], note: null },
    fastCore:            { state: "active", found: ["bytecode 98"], missing: [], note: null }
  },
  startedAt: 1765000000123,             // System.currentTimeMillis() when the loader started in this process
  syscolors: {                          // Android 12+ only; left out otherwise
    neutral1: ["#ffffff", "#fcfcfc", ...13 entries], neutral2: [...], accent1: [...], accent2: [...], accent3: [...]
  },
  nativeTheme: "512 colours",           // only while a theme is on (section 8); left out otherwise
  nativeFonts: { key: "lexend+fira-code", note: "Lexend for text (…)" }, // only while a font is on (section 8)
  lastStartCrashed: true                // only when Android says the start before crashed (section 5)
};
globalThis.__fushicho_theme = "...";    // only while a theme is on: the text of home/themes/active.json
```

`nativeTweaks` is keyed by tweak id (don't rely on key order). Every entry has exactly
`state`, `found`, `missing` and `note`:
- `state`: `"active"` (everything expected was hooked), `"partial"` (something was hooked,
  something expected is missing), `"not found"` (nothing to hook in this Discord), `"off"`
  (switched off in `config.tweaks`; empty lists, `note` null) or `"error"` (the tweak failed or
  was skipped for this start; `note` says why).
- `found` / `missing`: target labels such as `"AppsFlyerLib.start ×3"` (×n = n overloads).
- `note`: one line for the user, or null.

`discord.bundle` says which JavaScript bundle Discord is loading into this React instance, since
Discord can update its JavaScript over the air (OTA) without a new APK version. The loader records
what React Native was asked to load (`source` `"file"` with its `path`, or `"assets"` with the
asset URL, such as `assets://index.android.bundle`, for the APK's own bundle), the file's `size`
in bytes and `modified` time in ms (null for assets), and the OTA `commit` when it can read it
(Discord's `com.discord.bundle_updater.BundleUpdater.getExistingOtaCommit()`, hooked when the
updater is created; Discord 357 is shrunk with R8, so this is probably renamed there and the commit
is null; unverified). `key` is `ota:<commit>`, else `file:<size>:<modified>`, else
`apk:<asset name>`, or null when nothing identifies it (logic in `logic/BundleIdentity.kt`). The
whole object is null when the loader didn't see the load. `loader.log` has one line per injection,
`bundle: file /data/.../index.android.bundle, 41234567 bytes, modified 1765000000000, OTA commit
unknown (no com.discord.bundle_updater.BundleUpdater in this Discord); key file:41234567:1765000000000`.
The core reads only `key` (`NativePayload.discord.bundleKey`), for the Vendetta finder cache
(section 6). Idea from Valenced, which keys its caches on the version code plus the OTA commit.

`startedAt` is the time the loader started in Discord's process, in the same milliseconds as
JavaScript's `Date.now()` (`startupTimings` measures from it; null or missing means unknown).

`syscolors` holds Android's Material You palettes (the framework colours
`android:color/system_<palette>_<tone>`, API 31+): exactly the keys `neutral1`, `neutral2`,
`accent1`, `accent2`, `accent3`, each a list of 13 lowercase `"#rrggbb"` strings for the tones
0, 10, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000 (alpha dropped). Vendetta-format
theme plugins read this shape. The loader reads them once per process, from the app's resources
(which carry the wallpaper overlay), the first time `native.js` is written; a wallpaper change shows
after Discord restarts. Before Android 12, or when any colour can't be read, the field is left out
and `loader.log` has one `System colours:` line saying why (on success it logs the accent1 500 tone).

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
  "plugins": { "disabled": [], "enabled": [], "settings": { "<pluginId>": {} } },
  "themes": { "on": "<key>", "list": [{ "key": "<key>", "name": "Harbor", "source": "https://…" }] },
  "updates": { "auto": true }
}
```

`updates.auto` false stops the loader from asking for newer cores by itself (section 9); missing
means on.

`themes` is there once a theme was added (section 8). `on` is the key of the theme that shows,
`""` for Discord's own look; `source` is `""` for a theme that was pasted.

A tweak missing from `tweaks` uses its own default.

The core writes the whole object back 300 ms after the last change, at most 2 s after the first
one, and at once when Discord goes to the background (its timers stop there). Storing a text,
number or switch that is there already writes nothing.

`plugins.disabled` names the installed plugins that are off: a plugin file is on unless it is
listed. `plugins.enabled` names the plugins built into the core that are on: those are off unless
listed. A config without `enabled` (from before it existed) has none on.

`plugins.turnOffAll: true` is written by the loader's recovery dialog (section 5, "Native
recovery"). The core then turns off every plugin that registers in that session (late ones
too) and removes the key when a start that loaded plugins reaches starting them; a safe-mode
start leaves it for the next normal start.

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
| `fs.write` | `path, text` | true (creates parent folders, atomic write; on the disk before the answer, except `logs/`, `vendetta/start-guard.json` and `vendetta/metro-cache.json`, which only have to outlive Discord's process) |
| `fs.delete` | `path` | true/false |
| `fs.exists` | `path` | boolean |
| `fs.list` | `dir` | array of names |
| `config.get` | – | config object |
| `config.set` | `config object` | true (writes config.json atomically); an error while config.json can't be read (section 3) |
| `boot.ok` | – | true (resets the crash-loop counter, see 5) |
| `app.restart` | – or `{ ifCannotReopen: "fail" \| "close" }` | `"reopening"` or `"closing"` (ends Discord's process; see "Reload and restart" below). Without arguments (older cores) it behaves like `"close"`. With `"fail"`, an error when Discord can't reopen by itself, and Discord keeps running |
| `app.reload` | – | how React Native's reload was started (Discord's JavaScript runs again in the same process; an error when React Native's reload isn't found) |
| `app.info` | – | `{ versionName, versionCode, safeMode, safeModeReason }` |
| `update.state` | – | what the loader knows about newer cores (section 9): `{ supported, note, builtIn, running, ready, checking, checkedAt, newApp, appBuild, error }`; a core is `{ version, build, source: "built-in" \| "update" }` |
| `update.check` | – | the same, after starting a check in the background |
| `fonts.download` | `url, path, sha256?` | `{ size, sha256, min, max }` of the font saved as `fonts/…`; answered once it is there |
| `update.useBuiltIn` | – | the same, after removing the downloaded core; its build is not taken again |
| `log.write` | `text` | true (adds the core's log lines to `logs/loader.log`, each as `core | <line>`; at most 64 000 characters per call) |

### Reload and restart

Two levels, chosen by what changed:

- **Reload** (plugin installs, updates and switches, Vendetta plugins, JavaScript tweaks): Discord's
  JavaScript runs again in the same process and the app stays open. The core first calls Discord's
  own `BundleUpdaterManager.reload()` (what Discord's updater and the Vendetta family use), then the
  loader's `app.reload`, which calls `ReactHost.reload(reason)` on the bridgeless host (found through
  `Application.getReactHost()`, or in the fields of the React instance the injector saw last) on the
  main thread, or `ReactInstanceManager.recreateReactContextInBackground()` on older React Native.
  Either way React Native makes a new React instance; the script injector's hooks see it load
  Discord's bundle and inject again (once per instance), so `native.js` is written again, plugins
  are listed again and the boot guard counts it like a start (the core's `boot.ok` resets it).
- **Restart** (native tweaks): the loader asks Android for Discord's launcher activity in a new
  task (`FLAG_ACTIVITY_NEW_TASK | FLAG_ACTIVITY_CLEAR_TASK`) and ends the process in the same
  main-thread step, before the old activity has paused. Android still holds the new activity, which
  never ran in the dead process, and starts a fresh process for it. Ending the process later (the
  old loader waited 300 ms) lets the new activity start inside the dying process, and Discord just
  closes. Android only lets an app start an activity while it is in the foreground (background
  activity launch rules, stricter from Android 14), and a separate restart process can't be added
  to a patched Discord, so the loader relaunches only when Discord's importance is visible or
  better (a call's foreground service alone doesn't count). Otherwise `ifCannotReopen` decides: `"fail"` leaves Discord running (the core then
  reloads, for JavaScript-only changes, with a toast saying so), `"close"` ends the process after
  1.5 s and the core's toast asks the user to open Discord again. Each step is logged with the
  prefix `Restart:`; the reload's with `Reload:` (loader) and `reload:` (core).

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

Starts are not counted when the bridge or the core isn't present, because no `boot.ok`
could arrive then.

How the last counted start ended (Android 11 and newer). When the loader counts a start it also
writes `home/boot-start` (`<pid> <ms>`, then ` x<n>` when this
process made n of the counts: a reload before `boot.ok` counts too). The next process, the first time it reads the count
(at its start, or when Discord's bundle loads if Android can't be asked that early), asks Android
how that process ended (`ActivityManager.getHistoricalProcessExitReasons` for that pid, this app's
own processes only) and removes the file:

- a crash (`REASON_CRASH`, `REASON_CRASH_NATIVE`, `REASON_ANR`, `REASON_INITIALIZATION_FAILURE`, a
  crash signal such as SIGSEGV or SIGABRT, or `System.exit` with a status other than 0): it
  counts, as before;
- anything else (the user closed Discord, Android stopped it in the background, it was updated):
  what it counted is taken off again, so closing Discord before it finishes starting never
  leads to crash-loop safe mode;
- no answer (Android 10 or older, no record for that pid, `REASON_UNKNOWN`, a record older than
  the start, or the call failed): it counts, as before.

One `boot guard:` line in `loader.log` says what Android answered, for example `boot guard: the
last start (pid 1234) didn't confirm it booted; it ended with: user requested, not a crash, so it
doesn't count (1 -> 0)`. Pure logic in `logic/SafeModePolicy.kt` (`isCrash`, `lastStart`,
`settle`), the Android part in `io/ExitReasons.kt`. Trade-off: a start that hangs on a blank
screen and is then swiped away no longer counts; a hang that Android reports as an ANR still
does. Idea from Valenced's recovery tweak (section in `docs/CREDITS.md`).

### Which plugin was it (`core/src/finder.ts`)

- **New ones, by themselves.** When a start has worked for 10 seconds, the core keeps the ids and
  versions of the plugins that ran (`plugins.settings._finder.good`, written only when they change).
  At the first normal start after a crash-loop one, plugins that aren't in that list are turned off
  before any plugin starts, with a note on their page. Plugins that worked before stay on.
- **The search, by hand** (Settings > Fushicho > Plugins). Discord starts without plugins, then with
  the first half of them, and so on; after each start the user says whether the problem is still
  there. What runs is always the first *n* of one list, so the search ends with two starts that
  differ in one plugin: with it the problem was there, without it it wasn't. That also holds when two
  plugins only fail together. `n` plugins take `1 + log2(n)` starts, 8 for 112.
- The user's own switches don't change during a search: a plugin that shouldn't run is held back
  (`held` in `plugins.list()`). When the state is lost, everything is as before.
- A start that crashes answers the question by itself. The loader puts `lastStartCrashed: true` into
  the payload when Android confirms it; without that (Android 10 and older) a crash-loop start
  counts.

Idea from Unbound's plugin bisect (section in `docs/CREDITS.md`).

### Native recovery (`loader/.../Recovery.kt`)

Recovery that works when the core or Discord's JavaScript is broken. All of it is native and
uses the safe mode above; every step logs one `Recovery:` line in `loader.log`.

- **Launcher shortcut.** On Discord's first screen the loader publishes a dynamic shortcut
  "Fushicho safe mode" (id `fushicho-safe-mode`, icon drawn in code) with
  `ShortcutManager.pushDynamicShortcut`. Discord fills every slot (15 on a Samsung phone) with
  recent chats; the push makes room as Discord's own do: Android drops the lowest-ranked one.
  Before Android 11 there is no push, only `addDynamicShortcuts`, which needs a free slot. Its
  intent targets Discord's launcher activity with the action `dev.fushicho.action.SAFE_MODE`.
  The launcher activity's `onCreate` (hooked on `Activity`) and `onNewIntent` see that action,
  replace it with `MAIN` so Discord sees an ordinary launch, and set `config.safeMode`. A screen
  that Android creates again (from saved state, or from the recent apps) gets its old intent once
  more; that is not a new request. If this
  process already injected Fushicho without safe mode, or in crash-loop safe mode (whose core
  holds a copy of the config without the flag and would write it back), Discord reloads (React
  Native's reload, or a restart when that isn't found); otherwise the start that is loading
  reads the flag. An
  injection that read the config just before the flag was written reloads once
  (`RecoveryLogic.SafeModeRequests`). When it can't be added, the log says so and the
  two-finger hold remains.
- **Two-finger hold.** For `HOLD_WINDOW_MS` (5 s) after Discord's first screen opens, the most
  derived `dispatchTouchEvent` of that activity is hooked. Two fingers held for 3 s (a hint at
  1.5 s; lifting a finger or a third finger cancels) open a native dialog: Reload, Start in
  safe mode, Turn off all plugins (`plugins.turnOffAll`, then a reload), Cancel. The hook is
  removed when the window closes and no hold runs. There is no shake gesture: React Native's
  DevSupport is stripped from Discord's release builds.
- **Safe-mode notice.** Each injection in safe mode shows a native dialog on Discord's screen
  with the reason and a button: "Leave safe mode" (for `"user"` it clears `config.safeMode`;
  for `"crash-loop"` the next start is normal anyway) or "Try again" for
  `"config-unreadable"`. Both reload Discord.

## 6. Core public API (`globalThis.fushicho`)

```ts
fushicho.version: string
fushicho.ready: boolean
fushicho.onReady(fn)
fushicho.log: { debug, info, warn, error }
fushicho.metro: { filters: { byProps, byName, byStoreName }, find, findAll, findByProps, findByName, findByStoreName, waitFor(filter, cb) => cancel, findByPath(path), waitForPath(path, cb) => cancel, moduleCount, pathCount }
fushicho.patcher: { before(obj, name, fn(args) => args?), after(obj, name, fn(args, result) => result?), instead(obj, name, fn(args, original)) } // each returns unpatch()
fushicho.plugins: { register(def), start(id), stop(id), setEnabled(id, bool), list() }
fushicho.tweaks: { list(), setEnabled(id, bool), setOption(id, key, bool) } // list(): state, found, missing… (section 7)
fushicho.storage: { get(key), set(key, value) } // per plugin under config.plugins.settings, persisted via the bridge
fushicho.bridge: { call(method, ...args) => Promise }
fushicho.ui: { toast(text), openSettings(page?) }
// scoped plugin api only:
api.settings: { define(page) => problems[], get(key), set(key, value), open(subPage?) }
api.discord: { … } // Discord's common parts; plugins.md "api.discord", core/src/discord.ts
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
- Hook lists are copy-on-write: adding or removing a hook replaces the method's list, so a call that
  is running keeps its own (a hook added during a call runs from the next call on; a hook removed
  during a call is not called again in it; no other hook is skipped or called twice).
- Speed of plugins (`core/src/speed.ts`): the patcher times a sample of the calls of functions plugins patched:
  a plugin's first 20 calls of a function, then one in 101 from a random start, which counts for all of them.
  An `instead` hook's time leaves out the original. `plugins.speed(id)` gives `{ what, calls, ms, worst }` per
  function since the plugin started; `plugins.list()` has it in words (`speed`), shown on the plugin's page, in the
  Plugins list when it is slow (1 ms or more per call, or 1% of all time), and as numbers in Share diagnostics.
  Timers, event listeners and `start` aren't measured. Cost of a patched call on the Hermes 0.12 CLI on a PC:
  293 -> 325 ns (after hook), 385 -> 427 ns (instead hook).
- A scope keeps what its owner set up in an insertion-ordered Set (each undo runs once and removes
  itself; `dispose()` goes newest first). A patch on an object that isn't a module's exports (or
  default export) is held through a `WeakRef`, so the scope doesn't keep short-lived objects alive;
  module exports are held directly. Without `WeakRef` every patch is held directly; loader.log says
  which at start.
- Plugin definition: `id` and `start` are required; `name`, `description`, `version`, `authors`, `stop`,
  `settings` (a declarative settings page, see plugins.md "Settings pages") and `origin` (the plugin
  of another client it is modelled on) optional.
  A duplicate id is ignored (the first copy wins). A plugin registered after boot starts at once if enabled.
- A throwing `start` is logged, its scope is undone, and `plugins.list()` shows `running: false` and `error`.
  A throwing hook is logged and skipped; the same failure again is logged at its 10th, 100th, 1000th… time.
- Scoped plugin `api`: `id`, `log`, `metro`, `patcher`, `storage` (per plugin), `onStop(fn)`, `onReady(fn)`,
  read-only `version`/`ready`, and the shared `plugins`, `tweaks`, `bridge`, `ui` and `app` objects.
  Plugins therefore get the raw bridge (it can read and write any file under `home` and restart Discord).
- Plugins are **not sandboxed**: they run in Discord's JS engine with the same access as Discord's own
  code, including the user's login token. Scoping only tracks what to undo on stop.
- Extra global API: `plugins.count`, `storage.remove/keys/flush`, `bridge.available`, `ui.openSettings(page?)`
  (page: `"plugins"`, `"tweaks"`, `"tweak:<id>"`, `"logs"`, `"about"`, `"plugin:<id>"` or `"plugin:<id>:<sub/page>"`),
  `app { safeMode, safeModeReason, setSafeMode(bool), reload(), restart(), info() }` (`reload()` keeps
  Discord open, `restart()` ends its process; see "Reload and restart"); `app.info()` is a function
  that returns the loader and Discord versions and Fushicho's paths. Global `fushicho.storage`
  uses the `_shared` namespace.
- Logs: `[Fushicho]` / `[Fushicho:<pluginId>]` prefix, logcat tag `ReactNativeJS` (JS) and `Fushicho` (loader). Also written to `home/logs/`: `loader.log` (several starts, each with its date; over 128 KB the next start moves it to `loader.previous.log`; 512 KB cap, no debug lines), `core.log` (last 400 core lines, rewritten 2 s after new lines while the bridge is up) and `crash-*.txt` (uncaught Java exceptions, newest 5). JavaScript crashes that `crashLog` sees are also kept in `home/crashes.json` (the newest 20, read once Discord is ready and written only after that read; when the read fails, not just finds no file, that start's crashes stay in memory and the file is left as it is), shown on Settings › Fushicho › Logs › Crashes (`crashes.ts`).
- Share diagnostics (Settings › Fushicho › Logs, `core/src/diagnostics.ts`): versions (from `vendetta.debug.getDebugInfo()`: React, React Native, Hermes and its bytecode version, Android and SDK; no device model), safe mode, the bridge state, module counts, the tweak summary and each tweak's state and status, every plugin with its version, kind, state and the Discord parts it still waits for or misses, the Discord check (below), the last 150 lines of `loader.log` (read through the bridge) and of the core's log, at most 60 000 characters (the oldest log lines go first). The whole text goes through `core/src/redact.ts` first: links keep scheme, host and path but lose user info, query and fragment, and a path segment that looks like a secret (30+ characters with upper and lower case and digits, also with punctuation after it) becomes `<secret>`, and so does a webhook token after `webhooks/<id>/` without a scheme; Discord tokens (`<base64 id>.<6–7>.<25+>`, `mfa.…`, with `Bearer`/`Bot`) become `<token>`, any other `Bearer <16+ characters>` `Bearer <redacted>`; values of `token`, `password`, `authorization`, `secret`, `api_key`, `cookie` and similar keys, also with words in front (`authToken`, `my_bot_token`), become `<redacted>` (a quoted value whole, also in JSON inside a string; a list or object whole; a `Cookie` header to the end of its line or string; a value without quotes up to the first space, comma, `;` or `&`); email addresses `<email>`; numbers of 16 to 21 digits `<id>`. Share uses React Native's `Share`, Copy (or Share without it) the clipboard module (`setString`). The plain Share loader/core log rows are not scrubbed.
- Discord check (Settings › Fushicho › Logs › Discord check, `core/src/parts.ts`, `fushicho.app.discordCheck()`): looks for each Discord part in `PARTS` (what `api.discord` and the library's plugins use) among the modules Discord has loaded: `found`, `changed` (there, but without a function plugins call) or `not seen` (not loaded; many parts load when a screen first opens). It loads nothing itself and runs only when its page is opened or diagnostics are shared: at most about 0.15 s with 7,000 modules and nothing found, in Hermes on a computer. Each scope also notes which named waits (`byProps`, `byName`, `byStoreName`, paths) were answered; `plugins.list()` has them as `parts: { found, waiting, missing }`, and a plugin's page shows them.
- Plugins and the core are written to ES2016 (Hermes); the core build checks this.
- Hermes note: a later script's top-level `var` replaces a global accessor without calling its setter,
  so the core traps `__d`/`__r` rather than relying on `__METRO_GLOBAL_PREFIX__` being observed.
- Bridge details: paths reject backslashes and control characters; `fs.list` of a missing folder is `[]`;
  `fs.delete` is recursive and never follows symlinks; 16 MiB limit on `fs.read`/`fs.write`;
  a corrupted config.json is kept as `config.json.corrupt` and defaults are used.
- Settings UI (`core/src/ui/`): `kit.ts` looks Discord's design components (TableRow, TableRowGroup,
  TableSwitchRow, TableRadioGroup, Stack, Text, TextInput), colour tokens, NavigationNative and the
  asset registry up once and falls back to plain React Native views with its own palette for anything
  missing; `screens.ts` draws the main, Plugins, plugin, Tweaks, Logs, Crashes and About pages; `pages.ts`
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

### Plugin library (`core/src/library/`, `plugins/library/`)

User view and how to add a plugin: [plugin-library.md](plugin-library.md).

- **Files.** `plugins/library/<client>/<name>.js` registers the plugin `<client>-<name>`.
  `core/scripts/library.mjs` runs each file with nothing but a `register` function, checks its
  definition and syntax, and writes `index.json` (`format: 1`; per plugin `id, name, description,
  client, original, by, differs, version, api, size, sha256`) and the README. A test fails when either
  is out of step with the files.
- **Built in.** The build puts the files named in `builtin.json` into the core as functions, through
  the module `fushicho:builtins`. `builtins.ts` registers them from their facts; the function runs when
  the plugin first starts or its settings page is needed. They count as installed only while on. A
  plugin file with the same id takes the built-in one's place.
- **Browsing.** `library/index.ts` fetches `index.json` from `LIBRARY_URL` (this repository's `main`
  on raw.githubusercontent.com) when a library page opens, and keeps it for the session. The list is
  untrusted: every field is checked and cut, unknown clients and malformed ids are left out, and a
  plugin's address is made from its id, never read from the list.
- **Get.** Downloads one file (256 KiB cap), compares size and SHA-256 with the list, writes
  `plugins/lib-<id>.js` through the bridge and records version and hash under the storage namespace of
  the library. Nothing downloaded is evaluated in the running session; the file runs from the next
  reload. The hash guards against damaged or mismatched downloads, not against a changed repository.
- **`api`.** An entry whose `api` is above the core's `LIBRARY_API` is shown, but can't be got.

**Updates.** 100 seconds after the start, and then every 12 hours, the core reads the list again and
updates what came from the library, one file at a time (switch on the library page; nothing is asked
for while no plugin came from there, in safe mode, or during a search for a bad plugin). The file from
before is copied to `library/before/<id>.js`, and the plugin's page offers to go back to it. The
version the user left that way (`left`) doesn't come by itself again; a newer one does. Vendetta
plugins never update by themselves: other people write them, and the preview shows what changed.

### Vendetta compatibility (`core/src/compat/`)

Runs plugins in the Vendetta format (also used by Bunny, Revenge and Kettu); user guide in
[plugins.md](plugins.md#vendetta-plugins).

- **Install-time conversion.** `install.ts` normalises the URL (https only, named host, no user,
  query or fragment, no `.`/`..` segments; `manifest.json` or `index.js` at the end is dropped),
  fetches `manifest.json` (64 KiB cap), checks it (`name`, `description`, `authors[{name,id}]`,
  relative `main`, optional 64-hex `hash`, `version`, `vendetta.icon`; up to 20 other text, number and
  yes/no fields are kept for the plugin to read), fetches the code (2 MiB cap),
  checks the hash against its UTF-8 bytes (own SHA-256, `sha256.ts`) and compiles, without running,
  `return <code>` as a function body. The result is written through the bridge as
  `plugins/vd-<slug>.js`: the `// @name/@version/@description/@id` header the manager reads, the
  source URL and hash in comments, and an IIFE calling
  `fushicho.vendetta.define(meta, function (vendetta, setTimeout, setInterval, clearTimeout, clearInterval) { return <code> })`
  (`FACTORY_PARAMS`; files written before the timer parameters take only `vendetta`). `meta` (JSON) holds
  `id` (`vd.<slug>`), `slug`, `source`, `hash`, `size`, `manifest`, `installedAt`. There is no
  separate index: the files in `plugins/` are the list. Nothing is fetched at start-up.
- **Updates.** `checkUpdate(id)` downloads again and keeps the result in memory when the hash
  differs; `update(id, expectedHash?)` writes only that checked result, only when called (the
  settings page calls it after a confirmation, with the hash it showed, so a newer check with other
  code is refused). `install(candidate)` downloads again and writes only when the hash equals the
  candidate's. Installs and updates apply after a reload (the settings pages offer Reload Discord).
- **Compile check.** `compileCheck` compiles `return <code>` with `Function(...FACTORY_PARAMS, …)`. It
  also probes once whether this engine parses a body on its own, as the language requires (V8
  does; Discord's Hermes is unverified): a body that closes the function early must not compile. When the engine has no runtime
  compiler or fails the probe, the candidate carries a warning instead (unverified on Discord 357).
- **Running.** `define` registers an ordinary plugin with `kind: "vendetta"`. On start it waits
  for the finder cache and the plugin's storage file, sets `React`, `ReactNative` and `vendetta`
  globals if they are free, calls the factory with a per-plugin `vendetta` object, takes
  `ret.default ?? ret`, calls `onLoad` and defines the plugin's settings page from its `settings`
  component. Patches and commands go through the plugin's scoped patcher, so stopping undoes them;
  stop calls `onUnload` and saves storage. A storage file that couldn't be read (not one that is
  missing) starts empty and is never written over until a later start reads it. A new start saves and
  closes the storage of the one before, so code left over from that one can't write old settings.
- **Containment** (`guard.ts`, `startGuard.ts`, `patcher.ts`). Each start gets a `PluginRun`.
  While the plugin's own code runs (top level, `onLoad`, `onUnload`, its patch callbacks, timers,
  Flux handlers, command `execute`, a confirmation alert's buttons) it is the module-level "current" run; inside an `instead`
  callback the call to Discord's function suspends it. The patcher adapter catches a callback's
  throw: `before` returns a copy of the arguments taken before it ran, `after` returns undefined,
  `instead` returns the original's result if it was called, else calls it; an error that came out of
  the original is rethrown, a thenable is ignored. Failures are logged on the first per patch and
  counted. A patch callback's failure passes its holder (`PatchRef`) to the guard: `FAILURE_LIMIT`
  (5) failures of one patch within `FAILURE_WINDOW_MS` (60 s, `metro.clock()`) unpatch that patch
  alone (listed in `health().undone`). The run is marked dead (callbacks pass through at once) and,
  from a timer, the plugin turned off with `plugins.setEnabled(id, false)` and `setError` when
  `FAILED_PATCH_LIMIT` (3) patches were undone, when that many distinct patches fail with
  `FAILURE_LIMIT` failures or more within the window, or when other callbacks (timers, Flux
  handlers, commands) fail `FAILURE_LIMIT` times within the window. Flux: the guard patches the real dispatcher's
  `subscribe`/`unsubscribe` (before-hooks; the plugin's handler is swapped for a containing wrapper,
  which `unsubscribe` maps back) and `addInterceptor` (after-hook), owner `vendetta guard`, never
  undone. The dispatcher is looked up only among started modules (Fushicho's own finder, never
  forcing); when it isn't there yet, a `metro.waitFor` installs the hooks once Discord (or a
  plugin's finder) starts it. A call counts for the current run unless a module factory is running
  (`MetroDefined.busy()`). Timers: the per-run `setTimeout`/`setInterval`/`clear*` passed as the
  wrapper's extra parameters, tracked in sets, callbacks contained; once the run is dead they start
  nothing and return 0. Globals: own data properties
  of the global object are snapshotted before the factory and compared after `onLoad`'s
  synchronous part; replaced values are restored at stop if unchanged since, unless the module
  count changed meanwhile (a module may have set them). All of it runs from an `onStop` callback
  registered first, so it runs last when the scope is disposed (stop or failed start), and logs
  the stop line. Plugins' code runs one at a time through a promise chain (`turn`): the start
  guard writes `{ pending: { id: { name, phase: "running", at } }, strikes, off }` to
  `vendetta/start-guard.json` and waits for the write (at most 2 s) before the factory runs;
  phase becomes `after` when `onLoad` settled or after `ONLOAD_LIMIT_MS` (15 s), and the entry
  is removed `AFTER_MS` (8 s) later or when the plugin stops or fails. At the next start
  (`load()`, before any plugin's code) leftover entries are judged: `running` ones, or a single
  `after` one, are blamed; several `after` ones each get a strike and are blamed at 2. A blamed
  plugin's start rejects, it is turned off, and `off[id]` keeps the note shown on its page (set
  through `setError` for disabled plugins at ready) until it begins again. Health: `RunHealth`
  per run (`fushicho.vendetta.health(id)`), a start line, a stop line and `compat.report()`
  logged just before `boot.ok`.
- **Finders** (`eager.ts`): over the module ids Metro defined (`metro.ts` records them and keeps
  Metro's `require`), sorted by id; an uninitialised module is required with React Native's global
  error handler muted; one whose factory didn't return (it threw, or production Metro's guarded
  require swallowed the error) is skipped for the session and never required again. Forcing happens
  only while `canForce()`: a Vendetta plugin is starting or running and the
  `forceModuleLoading` switch (config `plugins.settings._vendetta`, default on) is on. Otherwise
  finders see only initialised modules and write nothing to the cache. Filters test the default
  export first when the module is an ES module. Results of keyed filters (`byProps`, `byName`, …;
  key = kind + JSON of the arguments, read-only on the filter) are cached in
  `vendetta/metro-cache.json` as `{ v: 2, discord, bundle, modules, keys: { key: {id} | {none: moduleCount} | {ids, count} } }`;
  `discord` is the version name and code, `bundle` the loader's key for Discord's JavaScript
  bundle (`discord.bundle.key`, section 2; left out when unknown) and `modules` the module count
  when the cache was started, so another Discord version, format or bundle (an over-the-air
  update, or the same version with another module count) replaces the file. When the loader sends
  a bundle key, a file with another key or none (written by an older Fushicho) is replaced; when it
  sends none, the file is used as it is and keeps its key. A file without `modules` (older) is read and rewritten with it. Each entry
  is checked when the file is read: a damaged one is dropped on its own, a file that isn't JSON
  is replaced. A cached id is used only if Metro defined it and the filter still matches it;
  otherwise the walk runs again and the entry is corrected. A `none` entry answers a miss with
  no walk while the module count is unchanged. Above 1500 entries a save keeps only those used
  this start. Filters without a key (`find(fn)` with the plugin's own function) can't be cached:
  two closures with the same source can match different modules, so they always walk. Beyond the
  failed-module list one module is never forced: the second build of React's renderer next to the one
  Discord loaded (`passOverTwin`; it would take over touch events). `earlyLoad.ts` contains two more side
  effects of loading early: moment's language files don't change the language of times
  (`defineLocale`, only while a finder loads), and a native view registered twice keeps its first entry
  instead of failing the second module. Catch-all exports (React Native's bridgeless NativeModules proxy, which
  claims every property) are skipped like in Fushicho's own finders.
- **Vendetta finders: speed.** Ids are sorted once per module count (not at all when Metro
  defined them in order). For each position `eager.ts` keeps what a filter sees there: the ES
  default (checked as usable) then the module, worked out once per exports object; a walk over
  initialised modules is one `exportsOf` lookup (to notice a replaced exports object) plus the
  filter calls per module. `byProps` with one prop has no loop. `modules[id]`, `id in modules`
  and `Object.keys(modules)` use a text-to-id table built once per module count. The cache file
  is written once the finders were quiet for a tick (500 ms; at most 10 s of steady finds) and
  only when its text changed; a warm start that found everything in the cache writes nothing.
  Finding several pending filters in one pass was considered: the finders are synchronous, so
  only lazy finders could be batched, and the plugins scanned use none. `stats()` gives
  `finds`, `walks`, `cacheHits`, `cacheMisses`, `initialised`, `failed`, `unforced`, `tested`
  (modules a filter was tried on), `ms` and `initMs` (time in finders, and the part spent
  initialising modules). Each plugin's start line says `finders: N finds, H from the cache,
  W full searches, I modules initialised, T ms`, and one `vendetta finders this start: …` line
  follows once the finds stop (a later line only for a burst that walked or initialised
  modules, three at most). Benchmark: `node core/bench/run.mjs [--compare <rev>]` on a
  synthetic 5000-module table shaped like Discord's (plain objects, ES modules, functions,
  stores, null-prototype and catch-all proxies, throwing modules); `HERMES=<hermes CLI>` runs it
  on Hermes too. Synthetic numbers, Hermes 0.12 CLI on a PC, not the phone:

  | | before | after |
  |---|---|---|
  | full walk, 5000 initialised modules | 3.3 ms | 1.9 ms |
  | 122 finds, first start (no cache; 1155 modules initialised) | 289 ms | 149 ms |
  | same finds again in one session | 8 ms | 3.8 ms |
  | warm start, 120 named finds from the cache (no walk either way) | 7 ms | 4 ms |
  | 500 reads of `vendetta.metro.modules[id]` | 1384 ms | 9 ms |

- **Plugin storage** (`storage.ts`): a deep proxy over the plain data; a nested object's proxy is
  made once (WeakMap) and handed out again without rebuilding its path. Every set and delete is
  reported to the emitter (`SET`/`DEL` with the path), also one that changes nothing, as plugins
  expect, but a set of the same primitive (`Object.is`) or a delete of a missing key doesn't
  schedule a save. A save waits until changes stop for 400 ms, at most 2 s from the first
  unsaved change; when the last save took long (`backend.set` time, mostly `JSON.stringify` of a
  big storage) the waits grow to 10x and 50x that time (10 s cap), so saving stays around 2% of
  the JS thread. From the first Vendetta plugin start on, compat/index.ts listens to React Native's
  `AppState`: on `background` or `inactive` every plugin storage's pending save and the module cache
  are written at once (Discord may be closed from the background), also for storages plugins made with
  `createStorage`, and before Reload Discord on the Vendetta pages. A failed save stays due for the next
  of these or the next change. A file backend remembers the text it read or wrote and skips a write of the
  same text, unless the file was written by another backend or deleted since. Synthetic 1.8 MB storage on the Hermes 0.12 CLI: a set every 100 ms for 10 s wrote
  25 times (363 ms of saving) before and 5 times (84 ms) after; 20 sets of an unchanged value
  wrote 20 times before and never after.
- **SHA-256** (`sha256.ts`): the string's UTF-8 bytes go straight into the block's words (four
  ASCII characters at a time), with the schedule and state in reused `Int32Array`s and the
  rotations inline. 1 MB bundle on the Hermes 0.12 CLI: 455 ms before, 223 ms after; checked
  against `node:crypto` in the tests.
- **Text styles and fonts** (`typography.ts`): a module a plugin's finder returns with a
  `TextStyleSheet` or `Fonts` object is handed over as a view (the same view each time; reads of
  other properties, writes and patches go to Discord's module, which is never changed). A missing
  variant such as `text-xs/semibold` resolves to the same size with the closest weight (heavier on a
  tie), or, with no variant of that size, to `{ fontSize, lineHeight, fontFamily }` from the size
  name and the font of the entry with the closest weight; a missing font such as `PRIMARY_SEMIBOLD`
  to the same family's closest weight, else the first font. The real keys (first 40) are logged once
  per sheet and each substitution once (`vendetta: TextStyleSheet has no "…"; using "…"`).
  `common.constants` gets the same view.
- **Rows drawn again** (`core/src/discord.ts`, `watchPatches`): every plugin's `api.patcher` reports patches on
  what draws rows (`generate` of a class named `RowManager`, any `updateRows`, a function named
  `createMessageContent`). The first one, and the plugin's stop, redraw the open chat after 150 ms; later ones and
  changes to a Vendetta plugin's storage do so at most every 2 s (`compat/index.ts` `storageChanged` leaves out
  changes made while the plugin's own callbacks run, except commands and alert buttons). While there are such
  patches (or `onRow` plugins), an innermost `instead` hook on Flux `dispatch` asks for the row of every
  `MESSAGE_UPDATE`; when no chat looked at its rows within 150 ms, the message gets a new object and the store
  tells the chat. 50 messages in the Hermes 0.12 CLI with a stand-in for Discord's row builder: 0.5 ms for a
  change that draws nothing (0.05 ms of it from the hooks), 0.9 ms for a whole redraw (46 KB of JSON), about
  1 µs for any other event.
- **Links** (`links.ts`, `common.url`): Discord's link handler is looked up as props
  `openURL`+`openDeeplink`, then `openDeeplink`, `openDeepLink`, `handleDeepLink`,
  `handleDeeplink`, `handleSupportedURL` alone, then a module at a `modules/` path naming linking
  or deep links; the match is logged, or once the keys of the modules at such paths when none
  matched. A handler with other names gets `openURL`/`openDeeplink` added. Without one, Fushicho's
  fallback opens `discord.com`, `discordapp.com`, `ptb.` and `canary.`
  `/channels/<guild|@me>/<channel>[/<message>]` links inside Discord: `transitionToGuild(guild,
  channel, message)` first for a server link, `transitionTo(path)` first for a DM link, then
  `jumpToMessage({ channelId, messageId, flash })` (the one used is logged once); every other link,
  and a Discord link when none of them is found, goes to React Native's `Linking.openURL`.
  When Discord's handler is found, plugins get a view of it (a Proxy over an empty object, so a
  frozen module breaks no Proxy rule): reading `openURL`/`openDeeplink` gives a router over the
  function Discord's module holds there (Discord links inside Discord first, then that function). A
  patch written through the view lands on Discord's module and reads back as itself; its original is
  the router over the function it replaced, and writing a router back (unpatch) restores Discord's
  function, so a plugin patch never calls itself again (the same scheme as the toast view).
- **`bunny`** (`bunny.ts`): a getter on the global, set at the first Vendetta plugin start unless one is there. It gives
  the running plugin's own object (`currentRun()`), built from that plugin's `vendetta` when first read, so patches made
  through it are the plugin's; outside any plugin's code it gives one built from the shared `vendetta`. Finding by file
  path is an ordinary (cached) find whose filter compares a module with the exports `metro.ts` has for that path.
- **Commands** (`commands.ts`): what `execute` returns is sent with Discord's `sendMessage` only
  when it has text `content` (or embeds), with `tts`, `invalidEmojis` and
  `validNonShortcutEmojis` filled in; a message Discord already made (what `sendBotMessage` returns
  for a private Clyde-style reply, with an `id` and an `author`) is not sent again.
- **Shared parts** (`shared.ts`): `settings` and `loader.config` are storage proxies with
  Vendetta's defaults that live only in memory (first write logged once). `plugins.plugins` and
  `themes.themes` are read-only maps (`makeReadOnlyMap`): reads come from a snapshot function, the
  storage emitter key (`Symbol.for("vendetta.storage.emitter")`) gives an emitter that sends `SET`/
  `DEL` from the plugin lifecycle (start, the run's stop, uninstall) when the entry's `enabled` changed or
  it was uninstalled, writes are ignored with one warning.
  `installLoaderGlobals` sets `__vendetta_loader` (identity and `features`), `__vendetta_theme`
  (`null`) and, when `globalThis.__fushicho_native.syscolors` holds five valid rows of 13 hex
  colours (`neutral1`, `neutral2`, `accent1`..`accent3`), `__vendetta_syscolors` with
  `features.syscolors.prop` naming it. Each is set only if the name is free, and only when a Vendetta
  plugin starts. `getDebugInfo` reads every field defensively (`HermesInternal`, `Platform`).
- **Renamed finders** (`fallbacks.ts`): `findByProps` for the old action sheet names
  (`ActionSheetTitleHeader`, `ActionSheetCloseButton`, `ActionSheetContentContainer`) returns a
  cached view of Discord's module with `ActionSheetRow`/`BottomSheetTitleHeader`, adding the old
  names (close button and content container are Fushicho's own when Discord has none);
  `KeyboardAwareScrollView` prefers the module that also has `listenToKeyboardEvents`. `findByName("create")`
  without a second argument prefers a default export of that name (the store library plugins mean).
  `findInReactTree` (`utils.ts`) gives a search for a list that starts with a `ButtonRow`, when it finds
  nothing, the first list of `ActionSheetRow`s: the message menu on 357.17 has no `ButtonRow`. Not for a tree in
  which the plugin already found an `ActionSheetRowGroup`.
- **Stores** (`eager.ts`): `filters.byStoreName(name)` needs `getName()` (no parameters) to give the
  name and `_dispatchToken` to be present (the Flux store shape). `eager.findStore(name)`, behind
  `findByStoreName`, `findByStoreNameLazy` and `common.ThemeStore`, falls back to `getName()` alone
  (cache key `storeByName:`) and logs one warning per name when no module has the store shape.
- **common** (`common.ts`, `toasts.ts`): `i18n` is Discord's legacy module with `Messages` and a
  `getLocale` function when found, else a stand-in whose `Messages.KEY` reads Discord's intl messages (`intl.string(t[hash])`,
  hash from the module with `runtimeHashMessageKey`), cached per key, falling back to the key.
  `toasts` is a view of Discord's toast module whose `open` takes both forms: `open.length` tells
  which one Discord has (`(key, { text, icon })` versus `({ key, content, source })`) and the other
  is converted, an asset id becoming an icon component. The view is a Proxy over an empty
  object (a frozen module breaks no invariant). Reading `open` gives a converter for whatever
  `module.open` holds now; a function written through the view (a plugin's patch) goes to
  Discord's module and reads back as itself, and a converter written back (unpatch) puts the
  function behind it back, so a patch chain never calls itself.
- **Assets** (`ui.ts`, `eager.ts` `loadAsset`): names are read from React Native's asset registry
  by id (`getAssetByID(1..)`) and, once the registry is found, from a wrapper around its
  `registerAsset` that records each asset as it is registered. A name not there yet goes to
  `eager.loadAsset`: `metro.ts` keeps, per module, the dependency of modules whose dependency map has
  exactly one entry; those whose one dependency is already loaded and exports `registerAsset` are
  asset modules, and only they are loaded, in define order, until the name is registered (a
  dependency Discord hasn't loaded is never loaded to check it). The result is cached as
  `asset:<name>` (`{ id }`, or `{ none: moduleCount }` once a registry was seen); a cached id is
  loaded alone and checked again.
  Forced loading follows the finders' rule. Names not found are logged in one line per start
  (8 s after the last new one) and not searched again that start.
- **Pages plugins open** (`pages.ts`): `navigation.push("VendettaCustomPage", { title, render, ... })`.
  `compat.routes` lists that route; `ui/settings.ts` adds it to `SETTING_RENDERER_CONFIG` like
  `FUSHICHO_SETTINGS_PAGE` (`parent` Fushicho's route, `unsearchable`, in no section). Its screen
  renders `params.render` in the kit's `Boundary` (and `React.Suspense` when present) and calls
  `navigation.setOptions` with the params minus `render` and `noErrorBoundary`. Fallback: a
  Vendetta plugin's settings component is wrapped in a host that provides a React context;
  `metro.common.NavigationNative` is a copy of Discord's module whose `useNavigation` returns, inside
  such a host, an object made with `Object.create(navigation)` whose `push`/`navigate` open the page
  in the host (a stack, with a Back row and the hardware back button) when Settings didn't register
  the route or the navigator's `getState().routeNames` lacks it. Settings logs the route as added,
  or (30 s after start) that it isn't; the compat layer logs the first page opened in a host.
- **ui** (`ui.ts`, `components.ts`, `alerts.ts`, `colors.ts`): components are looked up lazily and
  cached on first hit; Discord's design parts by name from the barrel with `TableRow` and
  `TableRowGroup`, then by props. A real `Forms` module is wrapped so members it lacks come from
  Fushicho's own drawn rows. Alerts use the legacy module (props `openLazy`+`close`, `show`), else
  `openAlert`/`dismissAlert` with `AlertModal` and `AlertActionButton`, else React Native's
  `Alert`. `semanticColors`/`rawColors` are views of Discord's colour tokens (or
  `constants.ThemeColorMap`/`Colors`) where an old token name maps to a list of current candidates.
- **Surface test.** `core/test/fixtures/vendetta/api-paths.json` lists the API paths real plugins
  read (from a static scan of plugin sources); `core/test/vendetta-surface.test.mjs` checks every
  one resolves, with a short commented allowlist for members the fake environment lacks.
- **Files** (home-relative): `plugins/vd-<slug>.js`, `vendetta/storage/<slug>.json` (plugin storage),
  `vendetta/metro-cache.json`, `vendetta/start-guard.json` (crash-loop notes), `vendetta/mmkv/<name>.json`
  and `vendetta/files/<name>` (storage backends; a store named after a plugin's URL is that plugin's
  storage file). Uninstall closes the plugin's storage (a pending save
  is dropped), stops it, deletes the plugin file, its storage file and its `.corrupt` copy, nothing
  else, and drops the plugin from the start guard's notes.
- **boot.ok** waits (`afterStarts`, at most 20 s more) for Vendetta plugins still starting, so a
  crash during their start counts towards crash-loop safe mode. In safe mode the loader doesn't
  load `plugins/`, so no Vendetta file runs.
- **API.** `fushicho.vendetta`: `define`, `check(url)`, `install(url)`, `list()`, `checkUpdate(id)`,
  `update(id, expectedHash?)`, `uninstall(id)`, `shared` (a `vendetta` object for the console; patches
  through it are never undone; its finders force modules only while a Vendetta plugin runs),
  `stats()`, `forceLoading` and `setForceLoading(on)`. The same install calls are on `fushicho.plugins` as `installVendetta`,
  `checkVendetta`, `listVendetta`, `checkVendettaUpdate`, `updateVendetta`, `uninstallVendetta`.
  `plugins.list()` entries carry `kind`. A checked candidate carries `uses` (`compat/uses.ts`): plain
  lines from a text search of the code (never run) for the login token (`getToken`,
  `AuthenticationStore`, `UserAuthTokenStore`), network calls (`fetch(`, `safeFetch`,
  `XMLHttpRequest`, `WebSocket`), links to plain IP addresses and named web hosts (up to 8 of each;
  what stands before an `@` in a link is a user name, not the host; `localhost` counts as an address), native modules (`NativeModules`,
  `TurboModuleRegistry`, `__turboModuleProxy`, `nativeModuleProxy`, the file manager modules,
  Fushicho's bridge), `eval` / `new Function(` / `Function(` (also taken without a call, as minified code
  does; `fetch` too) and the global `fushicho`; the last line says it was a text search and
  can't show a plugin is safe. The add page shows it under "What the code uses", and the questions
  before an update list it for the new code (`VdUpdate.uses`).
- **Settings.** `ui/screens.ts` takes `extensions` (pages `compat:<name>`, extra groups on the
  Plugins page and on a plugin's page); `compat/screens.ts` provides the add page
  (`compat:vendetta-add`), the Vendetta rows and "Check all for updates" (four plugins at a time).
  `compat/browse.ts` is "Browse plugins" (`compat:vendetta-browse`): it reads the public list when the
  page opens (at most 1 MiB and 2000 entries, kept for the session), runs every entry's link through
  `normalizeSource` and hands a tapped one to the add page, so there is one way to install. Extension failures are drawn as an error line.

## 7. Tweaks

Each tweak has an id, a default and its own switch, `config.tweaks[id]` (a sub-switch is
`config.tweaks["<id>.<key>"]`). Speed gains are modest: a mod can't rewrite Discord, so these
tweaks mean **less background work** (fewer requests, timers and objects), not a visibly faster
app. `startupTimings` exists so this is measured, not claimed.

Native (loader, Kotlin) – applied at process start, also in safe mode (a change needs a restart).
Discord's own Java methods have been renamed (R8) since about 352, so native tweaks hook library
classes that keep their public names (Sentry, AppsFlyer, Adjust) and report what they found in
`nativeTweaks` (section 2). Each hook is wrapped: a failing callback is logged and the original
method runs. A blocked call returns a safe value for its return type (nothing for `void`,
`false`/0 for primitives, the object itself for builder-style calls); a method with no safe value
is not blocked.
- `pinReactNative` (default on, applied first): keeps Discord on its React Native app instead of
  Phoenix, its native rewrite, which Fushicho can't run in. Discord's app holds both and picks one
  at launch from `<dataDir>/shared_prefs/discord_fat_client.xml`. Names (idea from Unbound's
  loader, 2026-12), checked in the code of Discord 357.17: Phoenix starts, for the app and for a
  push, only when the string `launch_client` is `phoenix`; `legacy`, anything else and no entry
  at all mean React Native. The int `unhealthy_phoenix_launches` counts Phoenix starts that didn't
  stay up (three switch it off). When Discord's servers move an account to Phoenix (the
  `2026-11-phoenix-rollout` experiment's `forcedClient`), the running React Native app writes
  `launch_client`, `rollout_client`, `rollout_owner_id` and `rollout_version` for the *next*
  start and doesn't restart by itself, so the tweak undoes that too. Not yet seen on a phone.
  The loader's start runs before Discord's Application is created, so before Discord reads the
  file. Pure logic in `logic/LaunchClientPrefs.kt`, file work in `tweaks/PinReactNative.kt`:
  - No file (no `.xml` and no `.xml.bak`): one with only `launch_client` = `legacy` is written,
    `active`. Discord's own default is React Native today, but need not stay so.
  - The file already holds exactly one string `launch_client` = `legacy` and no marker: nothing
    is written, `active`.
  - Otherwise every `launch_client` and `unhealthy_phoenix_launches` entry is removed and one
    `<string name="launch_client">legacy</string>` is added as the map's first entry. Every other
    entry (such as `last_launch_client` or `rollout_client`) keeps its bytes. The new text is written to a staged file
    in the same folder and renamed over the file, `active`.
  - Android restores `discord_fat_client.xml.bak` over the file when it reads preferences (a
    backup means the last save was cut short), so a backup's text is what counts: the pinned text
    is written to the file and the backup removed (`partial` if it can't be removed).
  - A file without a `<map>` is left alone (`not found`, missing `launch_client`); a failed write
    is an `error`.
  - One line in `loader.log`, for example `phoenix: discord_fat_client.xml held
    launch_client=phoenix, unhealthy_phoenix_launches=2; set launch_client=legacy and removed
    unhealthy_phoenix_launches`, or `...held launch_client=legacy; already on React Native,
    nothing to do`. `rollout_client=phoenix` in it means Discord's servers moved this account to
    Phoenix. It ends with `unexpected contents, not like Discord 357.17's: ...` when
    `launch_client` or the marker holds a value or type other than these.
  - Switched off, Discord's choice is left as it is, so Phoenix can start.
- `blockCrashReporting` (default on): Sentry crash reporting off.
  - `com.discord.crash_reporting.CrashReporting.isDisabled()` returns true (older Discord). Its
    `init` is never blocked (Discord asserts that it ran).
  - On renamed builds the class's method signatures are logged once
    (`CrashReporting methods (n): ...`) and its senders are picked by signature
    (`logic/CrashReportingTargets.kt`) and return without running: every `void` method with a
    `Throwable` parameter, the instance `void (String, Map, String, <crash_reporting type>, boolean)`,
    the static `void (CrashReporting, String, Map, String, int)`, and `addBreadcrumbBatchBinary`
    and `libdiscoreAddBreadcrumb` by name. Never blocked: methods taking a `Context` or an
    `io.sentry.*` type (Sentry's start), `libdiscoreEmitRustPanic` and anything returning a value
    (each skip is logged). Found lists them by signature (`CrashReporting.c(Throwable, boolean)`);
    the state is `partial` only when neither `isDisabled` nor a `Throwable` sender was hooked
    (missing: `CrashReporting report senders`).
  - `io.sentry.android.core.SentryInitProvider.onCreate()` returns true without starting Sentry.
  - Every static `io.sentry.android.core.SentryAndroid.init(...)` and `io.sentry.Sentry.init(...)`
    overload returns without starting Sentry, so Sentry's static API stays a no-op.
  - Probe only: logs whether React Native's Sentry module (`io.sentry.react.RNSentryModule`) exists;
    it is left alone, since `sentryOff` skips Discord's `initSentry`, which would start it.
- `blockAttribution` (default on): install-attribution SDKs never start or send.
  - AppsFlyer: `AppsFlyerLib.getInstance()` is hooked; the first object it returns has the
    `start`, `init`, `logEvent`, `logSession`, `logLocation`, `logAdRevenue`,
    `sendPushNotificationData`, `updateServerUninstallToken` and `sendAdRevenue` methods of its
    (obfuscated) class blocked. Deep-link calls are left alone.
  - Adjust: the static `com.adjust.sdk.Adjust.onCreate`, `initSdk`, `trackEvent`, `onResume`,
    `onPause` and similar calls are blocked.
  - `not found` when Discord ships neither.
- `fastCore` (default on): runs Fushicho's core as Hermes bytecode (section 1). Hooks nothing.
  `not found` with a note when the plain core ran instead, which the Tweaks page shows as
  "Not in use: <why>".

The core shows each native tweak as a row in Settings with no JS effect, reading its state from
`nativeTweaks`; the switch is stored in `config.json` like any tweak.

Start guard: `home/native-pending` counts starts that applied native tweaks and then stopped
before Discord's bundle loaded. A start clears it when `native.js` is written, or once its process
has kept running for 20 s (Discord's process also starts in the background, for a push
notification or a sync job, without loading its bundle; those starts don't count). Android freezes
such a process after about 10 s and may stop it frozen, so `home/native-start` (`<pid> <ms>`) names
the process that counted, and on Android 11+ the next one takes that count off again when Android says
it didn't crash (the rule of section 5). After 2 counted
starts in a row, or when this start will be a crash-loop safe-mode start (section 5), native
tweaks are skipped for that start and each enabled one reports `error` ("skipped for this start:
..."), so a tweak that breaks Discord's start can still be switched off from Discord.

Log lines (`loader.log`): one `Tweak <id>: <state> (<found>; missing: <missing>) - <note>` per
tweak (again if it hooks more later) and one summary per start,
`native tweaks: blockCrashReporting=partial blockAttribution=active fastCore=active`.


JS (core) – applied when the core loads, each can be switched off live:

| id | Default | What it does | Targets (how they are found) |
|---|---|---|---|
| `noTrack` | on | Answers analytics requests (`/api/v*/science`, `/metrics`, `/metrics/v2`, `/track`, `/beaker`) locally with 204; drops TRACK actions in Discord's analytics handler and calls their `resolve`, so code that awaits one doesn't hang; no-ops the metrics collector's `increment`/`distribution` and stops its flush timer (it stays stopped until a restart); no-ops `trackNetworkAction`. | `xhr` (required: React Native's `XMLHttpRequest` class by shape, then the global), `analyticsHandler` (`AnalyticsActionHandlers.handleTrack`), `metrics` (an object with `increment`, `distribution` and `_metrics` or `_intervalId`), `networkActions` (optional, `trackNetworkAction`) |
| `sentryOff` | on | Sentry off in Discord's JavaScript: `initSentry` does nothing (so the JS and native SDKs don't start), the root component isn't wrapped in Sentry's React Profiler, breadcrumbs, tags and user do nothing, navigation spans aren't recorded, `submitLiveCrashReport` does nothing. Switched on after start it is `partial` (Sentry already started); switched off after a start where it was on, it is `restartNeeded` (Sentry stays off until a restart). | `initSentry` (prop, then path `modules/errors/native/SentryInitUtils.tsx`), `sentryUtils` (props `profiledRootComponent` + `addBreadcrumb`, then path `utils/SentryUtils.native.tsx`; a module at that path with another shape counts as missing and its keys (up to 20, with their `typeof`) are logged once, unless it or its default export has Sentry helpers by their usual names (`addBreadcrumb`, `captureException`, `captureMessage`, `captureEvent`, `setTag(s)`, `setUser`, `setExtra(s)`, `setContext`), which then do nothing), `navigation` (`getReactNavigationIntegration`), `liveCrashReport` (optional) |
| `tweakGuard` | on | A tweak whose hooks, module callbacks or guarded callbacks throw 3 times within 60 s is turned off for this start (its scope undoes every patch), reported as `disabledByGuard`, logged (`tweak <id> turned off after 3 errors: …`) and toasted once. `config.tweaks` is not changed: the next start tries again, and switching it on by hand retries at once. A plugin's hook errors are only counted (`plugins.list()[i].hookErrors`, shown in its row). | none |
| `crashLog` | on | Log only: when Discord's crash screen holds an error, logs its message, stack (15 lines), component stack (30 lines) and Discord's version once per error; logs Discord modules whose factory throws during init (at most 10 per start). The crash-screen line also names the plugin file when a stack frame is in `home/plugins/`, and the number of a "Minified React error #N" with where its text is (react.dev/errors/N); the crash goes to the Crashes page. Never swallows anything. | `ErrorBoundary` (a class named `ErrorBoundary` with `prototype.render`, every match), `moduleErrors` (Fushicho's module wrapper) |
| `badValues` | on | While at least one plugin runs: a number as an image's `uri` is passed to Discord's image view as text, and NaN, infinite numbers and impossible colours (not a whole 32-bit number, or a malformed `#` colour) are left out of each finished chat row, after every plugin's own patches on it. Discord's native code can close the app on those. Each kind of value is logged once with its place in the row. A message sent without the fourth argument (`options`) gets an empty one: Discord 357 reads it at once, and older plugins and commands leave it out. | `fastImage` (`components_native/common/FastImage.tsx`: the function inside its memo or forwardRef), `rowManager` (`RowManager.prototype.generate`), `sendMessage` (`sendMessage` next to `receiveMessage`) |
| `crashRecover` | **off** | Fushicho's small screen in place of Discord's crash screen: Try again (closes action sheets and modals when `hideActionSheet`/`popAll` are found, then clears the error so the app remounts), Restart Discord, Show Discord's screen. A second crash within 1 s shows Discord's own screen. If Fushicho's screen can't be built, Discord's is shown. | `ErrorBoundary` (required, as above), `components` (React and React Native's `View`, `Text`, `Pressable`) |
| `rejections` | on | Log only: turns on Hermes' promise rejection tracker (`HermesInternal.enablePromiseRejectionTracker`, `allRejections`) when the core loads, before Discord's bundle; React Native turns it on only in development builds. Each unhandled rejection is logged once with its stack (`unhandled promise rejection in plugin <name> (<file>): …` when a frame is in a `plugins/<file>.js` file; `vd-<slug>.js` is named by its Vendetta plugin). The same rejection again (same source and first line) gets a short line at 2, 10, 100… times. A source with 20 rejections within 10 s is logged once as flooding and only counted after that. A rejection reported and then handled gets one line. When another tracker replaces this one later (Discord's Sentry would, unless `sentryOff` stopped it) it is `partial`, said once, and left alone (also when the tweak is switched off and on again: it then reports `not found` instead of replacing that tracker); switched off, Hermes' hooks go back to what they were. The status shows the counts. | `rejection tracker` (required; `not found` with the reason when `HermesInternal` or its tracker is missing, or `hasPromise()` is false) |
| `startupTimings` | on | Log only: one line per start, `startupTimings: loader +0 ms, core +… ms, bundle +… ms, main ran +… ms, ready +… ms, CONNECTION_OPEN +… ms; Fushicho module work … ms over … modules (… filter calls)`. The loader time comes from the payload's `startedAt` when present. Logged at the first `CONNECTION_OPEN`, else 30 s after ready. Adds a mark "Fushicho core loaded" to Discord's `AppStartPerformance` when found. | `moduleTimings` (Fushicho's module wrapper), `dispatcher` (an object with `dispatch`, `subscribe`, `unsubscribe` and `register`/`_actionHandlers`), `AppStartPerformance` (optional, props `mark` + `markAndLog`) |
| `quietStartup` | **off** | GET requests for promotions, Quests (`quests/@me`, `quests/decision`), shop marketing (`users/@me/collectibles-marketing`), account-linking campaigns, the Orbs balance and the changelog (`cdn.discordapp.com/changelogs/…`) fail locally as a network error, as if offline. Exact paths, GET only, Discord's hosts only: messages, sign-in, the gateway, voice and media are never touched. Each group is a sub-switch on the tweak's page. Those sections may show as empty. | `xhr` (required) |
| `startNotice` | on | A toast "Fushicho <version> loaded." once Discord is ready, with what Fushicho can see. | none |

New tweaks go in `core/src/tweaks/` with an id, a default, their targets and apply/undo functions.

### Tweak report

Every tweak has a state:

| State | Meaning | Tweaks page text |
|---|---|---|
| `off` | switch off, or safe mode (JS tweaks) | "Off" |
| `waiting` | on; some targets not loaded yet | "Waiting for Discord…" |
| `active` | on; every target found | "Active" |
| `partial` | on; some targets missing, or only part can work now | "Partly active: 2 of 3 (missing: metrics)" |
| `notFound` | on; no required target found 30 s after ready | "Not found in Discord 357.17: this tweak does nothing here" |
| `error` | on; `apply` threw | "Error: …" |
| `disabledByGuard` | turned off for this start by tweakGuard | "Turned off after errors (tries again next start)" |
| `restartNeeded` | switched since Discord started (native tweaks; `sentryOff` switched off) | "Applies after a restart" |
| `unknown` | native tweak the loader didn't report on | "State unknown: the loader didn't report it" |

- A tweak declares its targets (`required`, plain, or `optional`: a missing optional target is
  listed but doesn't make the tweak partial). Its `TweakContext` has `found(name, detail?)`,
  `missing(name, why?)`, `partly(note)`, `waitForTarget(name, finders, cb)` (several finders,
  the first match wins and is logged as how the target was found), `option(key)`, `guard(fn)` and
  `atStart`. A target that was found but could not be patched counts as missing.
- 30 s after Discord is ready (or after a later switch-on) targets not found count as missing,
  and the tweak logs `tweak <id>: <state> (found …; missing …) on Discord <version>`. A target that
  loads later flips it back ("found … after all").
- One summary line per start, 30 s after ready, in `core.log` and `loader.log`:
  `tweaks: noTrack=active sentryOff=partial tweakGuard=active … blockCrashReporting=partial blockAttribution=active fastCore=active`.
- `fushicho.tweaks.list()` returns, per tweak: `id`, `name`, `description`, `default`, `enabled`,
  `active`, `status` (a counter line), `error`, `group`, `native`, `state`, `stateText`, `found`,
  `missing`, `note`, `options`. `fushicho.tweaks.setOption(id, key, on)` sets a sub-switch.
- The Tweaks page groups tweaks (Privacy, Stability, Speed, Other), shows each one's state line
  under its description, and opens a page per tweak (`tweak:<id>`) with its report and sub-switches.

Native tweak reports: the loader adds `nativeTweaks` to the payload (section 2), an object keyed by
tweak id: `{ "state": "active" | "partial" | "not found" | "off" | "error", "found": string[],
"missing": string[], "note": string | null }`. The core validates it (unknown states, non-arrays
and bad ids are dropped; names and notes are capped) and shows those states. A missing field or a
missing id means `unknown`; a switch changed since the start means `restartNeeded`. An optional
`startedAt` (`Date.now()` when the loader started in Discord's process) feeds `startupTimings`.

## 8. Themes

Settings > Fushicho > Themes; for users: [themes.md](themes.md). `core/src/themes/colors.ts` reads a
theme and works out its colours, `index.ts` stores and applies them, `screens.ts` draws the pages.
`NativeTheme.kt` and `logic/ThemeColors.kt` are the loader's side.

**Work once, use often.** A theme is turned into colours when it is picked, from the colour table of
the Discord that runs. A start only reads the result. Files in `home/themes/`:

| File | Holds |
|---|---|
| `<key>.json` | A kept theme as `colors.ts` read it. The key is a short name plus 6 digits of a hash of its link (or of its text), so the same link replaces the theme from before. |
| `active.json` | `{ v: 1, key, build, colors: [hex…], names: { TOKEN: [i, i, i, i] }, raw: { NAME: hex } }`. Each colour is in it once. A name has its place in `colors` for the looks dark, darker, midnight and light, or -1 for Discord's own. |
| `native.json` | `{ v: 1, key, names: { resource: hex }, raw: { dark: { resource: hex }, … } }`, by the names of Android's resources: `border_subtle_dark` for a see-through colour, `neutral_86` for a solid one, which the four looks can use for different things. |

`build` is Discord's version plus `BUILDER` in `index.ts`. When it isn't the one that runs, the start
still uses the file, and the theme is built again afterwards for the next one. Raise `BUILDER` when
`colors.ts` makes other colours of the same theme. A missing or broken file is built again too; the
Themes page then asks for a restart. `config.json` is written after both files, and when anything
fails the files from before are put back.

**Discord's JavaScript.** Its colours are one table: `SemanticColor` (a name to a raw colour and an
opacity per look) and `RawColor`. The core writes the theme into that table as soon as the module
exists and before anything has read it (`metro.waitFor`), so nothing is wrapped and reading a colour
costs what it did. That is too early for the bridge, whose answers come later, so the loader hands
over `active.json` as `__fushicho_theme`. The core checks the colours again (only `#rrggbb` and
`#rrggbbaa`) and looks only Discord's own names up in the file. New raw colours get names that start
with `FUSHICHO_` and aren't enumerable, so lists of Discord's raw colours stay as they were.
`gradient` is removed from the names a theme colours: Nitro's gradients would show in some places
only. It is all or nothing: a table that has another shape or can't be written is put back as it was.

**Android's side** draws the chat among other things, and reads its colours from resources. The loader
hooks `Resources.getColor(int, Theme)` and `Resources.getColorStateList(int, Theme)`, which every
native colour goes through, and `com.discord.theme.ThemeModule.updateTheme(String)` for the look
Discord shows. An id's name is looked up once per look. Colours read through a `TypedArray` are left
alone: that is a hot path in Android, with little to gain. Nothing is hooked until a theme is on.

**When it stays off.** In safe mode neither side gets the theme. After starts that died before
Discord's bundle loaded, the loader doesn't hook, like the other native tweaks (section 5).
Diagnostics have one line, `Theme: Harbor (harbor-0153c3), 286 of 454 colours; Android: 512 colours`.

### Themes made on the phone (`core/src/themes/make.ts`)

Three colours become a theme file in the old Vendetta format, which then goes the way of any other
theme: `colors.ts` fills in the rest. The three colours are kept as `made` in the theme's entry in
`config.json`, so that the page can open them again.

### Lists of themes, fonts and icon packs (`looks/`, `core/src/looks/list.ts`)

`looks/index.json` and `looks/icons/<pack>.json` in this repository are read from `main` when a page
needs them. They hold links, sizes and fingerprints of what other people publish, never the thing
itself. `node core/scripts/looks.mjs` makes them from `looks/sources.json`, which is written by hand:
it asks for every file, reads every theme with the app's own code and stops at anything that can't be
used. Fonts and icon packs are pinned to a commit. Themes follow their authors.

### Fonts (`core/src/looks/fonts.ts`, `loader/.../CustomFonts.kt`)

React Native draws text with typefaces that Android makes from Discord's files, such as
`fonts/ggsans-Medium.ttf`. Discord's own classes in between have other names in every version, so the
loader hooks where Android makes them: `Typeface.createFromAsset` and, from Android 10,
`Font.Builder(AssetManager, String)`. `logic/FontPlan.kt` says which file takes the place of which:
the closest weight, upright or italic, or a variable font set to the weight asked for. When a file
can't be read, Discord's own font is used.

- The core downloads through the bridge (`fonts.download`), because its own `fetch` can't write
  binary files: https only, at most 24 MB, checked for being a font and against the SHA-256.
- `fonts/active.json` says what is on: `{ "v": 1, "key": "lexend+", "text": { "id", "name", "source",
  "faces": [{ "file": "fonts/lexend/all.ttf", "min": 100, "max": 900 }] }, "code": null }`. The loader
  reads it once per start. `key` comes back in `nativeFonts`: when it differs from the file's, the page
  asks for a restart.
- Not in safe mode, and not after starts that died early (section 5).

### Icon packs (`core/src/looks/icons.ts`)

React Native asks a list of functions where a picture is (`addCustomSourceTransformer`). Fushicho's
answers with the pack's link when the pack has a picture of that folder and name, and with nothing
otherwise. The pack's list is kept in `looks/icons.json`, so a start asks the internet for nothing.
Answers are remembered per picture: Discord asks each time it draws one.

## 9. Core updates

Most changes to Fushicho are in the core, one script. The loader can take a newer one from GitHub, so
that a fix doesn't need a new app and patching Discord again. The loader does this and not the core:
a broken core must not be able to keep itself in place.

**What is published.** `scripts/build-core-update.sh` makes two files, and CI puts them on the `dev`
release after the APKs:

| File | Holds |
|---|---|
| `fushicho-core.json` | `{ "format": 1, "build": 1798189894, "version": "0.1.0+dc48112", "needsLoader": 1, "appBuild": 1798100000 }`. About 100 bytes, so asking costs little. Not signed, so it only tells whether the zip is worth downloading. |
| `fushicho-core.zip` | The same `core.json`, `assets/fushicho.js` and `assets/fushicho.98.hbc` (the names they have in the loader's APK), signed like a JAR with Fushicho's fixed key. |

- `build` is the time of the commit it was built from, in seconds. The APKs carry it too
  (`FUSHICHO_BUILD`), so a loader knows whether a core is newer than its own. A core that is older
  or the same is never taken: nobody can hand out an old one with a known fault.
- `needsLoader` is `fushicho.needsLoader` in `core/package.json`. Raise it together with
  `LoaderInfo.CONTRACT` when the core can't work with older loaders any more. Prefer a core that
  copes with older ones: they answer `unknown method` to what they don't have.
- `appBuild` is the time of the last commit that changed what is in the APKs besides the core. A
  phone whose app is older is told that there is a new app; the core can't bring that.

**What the loader does** (`io/CoreUpdates.kt`, decisions in `logic/CoreUpdatePlan.kt`).

1. 30 seconds after Discord's start it reads `fushicho-core.json`, on its own thread, at most every
   6 hours. Reload or "Check now" asks at once. HTTPS only, also after GitHub's redirect.
2. For a newer build it downloads the zip (at most 16 MB) and checks it (`io/SignedZip.kt`): every
   entry is signed, by the certificate whose SHA-256 was built into this loader, and the signed
   `core.json` says the build is newer. Anything else is deleted. No other certificate counts,
   whoever issued it.
3. It keeps it in `home/update/core.zip`. The next start, or a reload, runs that core instead of the
   one in the APK. Each start checks the signature again, because other code in Discord's process can
   write there.

**When it doesn't work.** `home/update/state` notes the try before the core runs. The core's first
bridge call and `boot.ok` clear it. A start that never got there, or that Android calls a crash
(section 5), counts against the update: the next start uses the core in the APK, the one after
tries again, and after the second failure the update is deleted and that build isn't taken again
(`home/update/skip`). Safe mode always runs the core in the APK. "Go back to the built-in core" in
Settings > Fushicho > Updates does the same by hand.

**Builds without it.** Only builds with the fixed key and a build number can update: the published
ones. Others say so on the Updates page. `config.devCore` still wins over an update.

**What GitHub sees.** A request for a public file, with the User-Agent `Fushicho`. Nothing about the
account, the phone or the plugins is sent.

Settings and messages are in `core/src/updates.ts`. The diagnostics have one line, `Updates: runs the
update core 0.1.0+dc48112`.
