<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
  <img alt="Fushicho (不死鳥), a lightweight client mod for Discord on Android" src="docs/assets/banner-light.svg" width="720">
</picture>

<p>
  <img alt="Platform: Android" src="https://img.shields.io/badge/platform-Android%209%2B-3DDC84?logo=android&logoColor=white">
  <img alt="Status: alpha" src="https://img.shields.io/badge/status-alpha-orange">
  <img alt="License: to be decided" src="https://img.shields.io/badge/license-TBD-lightgrey">
</p>

**A lightweight client mod for the official Discord Android app: small speed tweaks, a plugin API, and a safe mode that keeps Discord usable.**

[Install](docs/install.md) · [Plugins](plugins/library/README.md) · [Themes](docs/themes.md) · [Write a plugin](docs/plugins.md) · [Architecture](docs/architecture.md) · [Changelog](CHANGELOG.md)

</div>

> [!WARNING]
> Fushicho is **alpha**. It has been installed on a phone with Discord 357.17
> on Android 17, where its core runs inside Discord; beyond that, **little has
> been confirmed on real devices yet**. Expect things to break, keep a way to
> reinstall the stock Discord app, and read the [disclaimer](#disclaimer)
> before you use it.

> [!IMPORTANT]
> Discord is replacing its React Native app with **Phoenix**, a rewrite that
> does not use React Native. Since 10 December 2026 it has been rolling out as
> an early-access option, switched on per device, to Nitro members (not Nitro
> Basic) and a small share of other users (Discord's
> [support article](https://support.discord.com/hc/en-us/articles/45653406599575-How-to-Try-Discord-Phoenix-with-Nitro-Early-Access)).
> Fushicho only runs in the React Native app. Discord's current app holds both,
> and Fushicho's **Keep Discord on React Native** tweak (on by default) sets
> Discord's launch choice back to React Native before Discord reads it, so
> Fushicho keeps working on phones that were switched to Phoenix, by you or by
> Discord's servers. That is how the code of Discord 357.17 works; it is not
> yet tested on a phone with Phoenix. `loader.log` has a `phoenix:` line that
> says what Discord's setting held. Once Discord stops shipping the React
> Native app, Fushicho stops working.

## Why

The official Discord app is a React Native app that does a fair amount of
background work, such as analytics and crash reporting, and offers no way to
add your own features. Fushicho (不死鳥, "phoenix") hooks into the app you
already have instead of shipping a rebuilt client: it turns that background
work off, lets you load small JavaScript plugins, and falls back to a safe mode
when something goes wrong.

Speed gains are modest. A mod cannot rewrite Discord; it can only remove work
Discord would otherwise do.

## Features

- **Privacy tweaks.** Drops Discord's analytics, metrics and telemetry on the
  phone (`/api/v*/science`, `/metrics`, `/track`, `/beaker`, and the events and
  metrics behind them), turns off Sentry in Discord's JavaScript and its crash
  reporting in the Android layer, and stops install-tracking SDKs (AppsFlyer,
  Adjust) from starting.
- **Stability tweaks.** A tweak guard turns off any Fushicho tweak that keeps
  throwing errors, for that start. Discord's crash screen and modules that fail
  to load are written to the log, and an optional Try again button on Discord's
  crash screen can save a restart.
- **Less background work.** Optional quiet start-up skips promotions, Quests,
  shop marketing and "What's new" requests. Start-up timings in the log show
  how long Discord took to start and how much of that was Fushicho. Expect less
  background work, not a visibly faster Discord.
- **Every tweak reports what it found.** Each tweak has its own switch and
  shows whether it is active, partly active or not found in your Discord
  version, on the Tweaks page and in one `tweaks:` line in the log. Discord's
  internals on a given version are only confirmed once that line comes back
  from a phone.
- **Plugin loader and API.** Plain JavaScript files with a small, documented
  API: find Discord's modules (including ones that load late), patch functions
  with `before`/`after`/`instead`, store settings. Everything a plugin patches
  is undone when it stops.
- **Plugin library.** Over 100 plugins written for Fushicho after ones from Vencord,
  Aliucord, Bluecord and Unbound, sorted by the client they come from. A dozen
  essentials are built in and off until you turn them on; the rest you browse
  in Settings > Fushicho > Plugins > Plugin library and get one at a time.
  Each was run inside the real code of Discord 357.17 on a PC; not all of them
  were tried on a phone yet.
  See the [list](plugins/library/README.md).
- **Themes.** Fushicho reads the colour themes made for Vendetta, Bunny, Revenge, Kettu
  and Unbound: paste a link in Settings > Fushicho > Themes, look at it, use it.
  Themes written for Discord's older colour names are translated, so they reach most
  of today's Discord. Or pick one from the list, or make your own from three colours.
  Fonts and icon packs can be changed too. Not yet confirmed on a phone. See
  [Themes, fonts and icons](docs/themes.md).
- **Vendetta plugins.** Plugins made for Vendetta, Bunny, Revenge and Kettu
  can be added in Settings > Fushicho > Plugins, from their URL or from a public
  list you can search there. Fushicho shows
  what you are installing first, updates them only when you tap Update, and
  runs them through its own implementation of the Vendetta plugin API. Only
  tested with Fushicho's own test plugins so far, not with published plugins on
  a phone. See [Vendetta plugins](docs/plugins.md#vendetta-plugins).
- **Safe mode and crash-loop protection.** If Discord fails to finish starting
  twice in a row, the third start is in safe mode: plugins and JS tweaks stay
  off for that start, and the settings page stays reachable. You can also turn
  safe mode on yourself in Discord's **Settings > Fushicho**, or, when that page
  doesn't show, with the **Fushicho safe mode** shortcut on Discord's icon or a
  two-finger hold right after opening Discord. See [Safe mode](docs/install.md#safe-mode).
- **Updates itself.** New versions of the part that runs inside Discord arrive by
  themselves, signed, and are used from the next start on. If one doesn't start,
  the one in the app takes over again. See [Updating](docs/install.md#updating).
- **Root and non-root install.** With root, enable the loader as an Xposed
  module in LSPosed (or its fork Vector). Without root, the manager app patches
  Discord with LSPatch.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/how-it-works-dark.svg">
  <img alt="Diagram: the loader runs inside Discord's process, injects the native payload, the core and the plugins into the Hermes engine before Discord's bundle, and the core talks back to the loader through a bridge" src="docs/assets/how-it-works-light.svg" width="100%">
</picture>

1. The **loader** (Kotlin, Xposed API) runs inside Discord's process and hooks
   React Native's script loading. It also applies native tweaks.
2. Before Discord's JavaScript bundle runs, the loader injects a small
   **native payload** (config, paths, versions), the **core**, and every
   **plugin** file, in that order.
3. The **core** watches Discord's modules as they load, provides the patcher
   and plugin API, applies the JavaScript tweaks, and starts plugins once
   Discord has booted.
4. A **bridge** lets the core read and write files in Fushicho's folder and
   report a good boot, by reusing an existing React Native native module that
   the loader hooks.

Details and the contracts between the parts: [`docs/architecture.md`](docs/architecture.md).

## Install

Full guide: **[`docs/install.md`](docs/install.md)**. Requires Android 9 or newer.

| | Root | No root |
|---|---|---|
| You need | Magisk or KernelSU with LSPosed (or its fork Vector) | The Fushicho manager app |
| What happens | Install the loader APK and enable it for Discord in LSPosed | The manager rebuilds the Discord APK with LSPatch and the loader inside it |
| Discord app | Stays the one you have | Replaced by the patched copy, which is signed with a different key |

Development builds of `fushicho-loader.apk` and `fushicho-manager.apk` (with
`SHA256SUMS`) are on the repository's Releases page under **Development build**
(tag `dev`), rebuilt on every push to `main`.

Read the install guide first: replacing a signed app means uninstalling the
original, which signs you out.

## Writing plugins

```js
(function () {
  if (typeof fushicho === "undefined") return;
  fushicho.plugins.register({
    id: "silent-typing", name: "Silent typing", version: "0.1.0", authors: ["you"],
    description: "Stops sending the typing indicator.",
    start: function (api) {
      api.metro.waitFor(api.metro.filters.byProps("startTyping", "stopTyping"), function (typing) {
        if (typeof typing.startTyping !== "function") return; // renamed in this Discord version
        api.patcher.instead(typing, "startTyping", function () {}); // never send "typing"
      });
    },
    stop: function () {}, // patches made through `api` are undone automatically
  });
})();
```

> [!CAUTION]
> Plugins are not sandboxed. A plugin runs inside Discord with full access to
> your account, including your login token. Only install plugins you have read.

Drop the file into `files/fushicho/plugins/` in Discord's data folder and
restart Discord. Guide and API reference: [`docs/plugins.md`](docs/plugins.md).
Samples (silent typing, silent calls, link cleaning) and how to install them:
[`plugins/`](plugins/).

## Screenshots

No screenshots yet. They will be added once more of it has been tested on a
real phone.

## Building from source

Needs Node.js 22 and JDK 21 (the pinned LSPatch jar needs Java 21) with the
Android SDK. Build the core first: the loader packages `core/dist/fushicho.js`
into its APK and the build stops with a message if it is missing.

```sh
# 1. Core (JavaScript that runs inside Discord)
cd core && npm ci && npm run build && npm test

# 2. Android apps (loader module and manager)
cd ../android && ./gradlew :loader:assembleDebug :manager:assembleDebug

# Sample plugin tests (optional, no dependencies)
cd ../plugins && npm test
```

The APKs end up in `android/loader/build/outputs/apk/debug/` and
`android/manager/build/outputs/apk/debug/`.

## Project layout

```
core/       JavaScript/TypeScript that runs in Discord's engine before Discord's bundle
plugins/    sample plugins (plain JS) and their tests
  library/  the plugin library, one folder per original client
android/
  loader/   Xposed module (Kotlin): injects core and plugins, native tweaks, bridge
  manager/  installer app for phones without root (uses LSPatch)
scripts/    desktop scripts that patch Discord with LSPatch (no root)
docs/       install guide, plugin guide, plugin library, architecture, images
.github/    CI: builds and tests everything, publishes the dev prerelease
```

## Credits

Fushicho borrows ideas, not code, from Revenge, Bunny, Kettu, Vendetta, Vencord,
Aliucord, Bluecord and Unbound, and
uses LSPatch as a library in the manager. See [`docs/CREDITS.md`](docs/CREDITS.md).

## Disclaimer

Fushicho is an independent project. It is **not affiliated with, endorsed by
or supported by Discord Inc.** "Discord" is a trademark of Discord Inc. and is
used here only to say which app Fushicho modifies.

Client modifications are against [Discord's Terms of Service](https://discord.com/terms).
Using Fushicho can get your account **suspended or banned**. You use it at your
own risk, and the authors accept no liability for what happens to your account,
device or data.

## License

Not decided yet. Until a license is added, all rights are reserved by the
authors. The manager app is licensed under GPL-3.0-or-later because it includes LSPatch
(see [`android/manager/LICENSE`](android/manager/LICENSE)).
