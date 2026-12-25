# Credits

Fushicho stands on the work of other Discord mods and Android tools. This page
says what came from where.

**No code was copied** from the projects below. Fushicho's authors read them to
learn how the Discord app and React Native work, then wrote their own code.
The one exception is LSPatch, which the manager uses as a library (a
dependency), under its own license.

## Ideas

| Project | License | What we learned from it |
|---|---|---|
| [Revenge](https://github.com/revenge-mod) (revenge-bundle-next, revenge-xposed) | GPL-3.0 (revenge-manager: OSL-3.0) | Running code before Discord's bundle by hooking React Native's script loading; watching Metro's module definitions to find modules, including lazy ones; giving each plugin a scoped API; a "no track" tweak for analytics and crash reporting; stopping AppsFlyer by hooking `AppsFlyerLib.getInstance` and blocking `start` on the class it returns (the implementation is obfuscated); the note that Discord's own `CrashReporting` methods lost their names to R8 around 352, so native tweaks have to target library classes. |
| [Bunny](https://github.com/pyoncord/BunnyXposed) (BunnyXposed) | OSL-3.0 | An Xposed module that loads a JavaScript mod into the React Native Discord app by hooking its script loading; passing Android's Material You palettes (system accent and neutral tones) from the Xposed side to the JavaScript side for theme plugins. Behaviour only. |
| [Kettu](https://github.com/C0C0B01/KettuXposed) (KettuXposed) | OSL-3.0 | A bridge from JavaScript to the loader that hooks an existing React Native native module (`FileReaderModule.readAsDataURL`); a separate module that turns off crash reporting; blocking deep-link attribution tracking at start. Ideas only: no code was copied. |
| [revenge-bundle](https://github.com/revenge-mod/revenge-bundle) and [Kettu](https://github.com/C0C0B01/Kettu) (the JavaScript bundles) | BSD-3-Clause | Adding the settings entry after the section that holds `ACCOUNT`, through Discord's `createList`; giving settings rows both `title` and `useTitle`; dropping analytics in Discord's own `AnalyticsActionHandlers`. For the settings pages: building screens from Discord's `TableRow`, `TableRowGroup` and `TableSwitchRow` inside a `ScrollView` and `Stack`; opening further pages by pushing a second settings route on Discord's navigation; giving `TableRow.Icon` an image `source`; resolving colour tokens through Discord's `resolveSemanticColor` with the `ThemeStore` theme. |
| [Valenced](https://github.com/Valenced/valenced) (successor of Revenge Next) | GPL-3.0 | Finding Discord modules by the source path they pass to `fileFinishedImporting`; adding the settings section to a copy of the overview screen's memoized list; a settings row's `IconComponent` that returns `TableRow.Icon`, its `useTrailing` text, and looking icons up by asset name in React Native's asset registry; telling Discord's asset modules apart by their single dependency on the asset registry, so only those are loaded to find an icon. For installing beside the official Discord: a renamed Discord's resources still carry the name `com.discord`, so `Resources.getIdentifier` lookups under the new package have to be redirected to the original one. |
| [Vencord](https://github.com/Vendicated/Vencord) (`noTrack`, `crashHandler`, `startupTimings` plugins) | GPL-3.0 | For the tweaks: calling a TRACK action's `resolve` so nothing waits on a dropped event; stopping the metrics collector's timer; recovering from a crash with a limit of two crashes in quick succession, after closing open modals; a start-up timing report. |
| [Valenced](https://github.com/Valenced/valenced) (`no-track` and `recovery` plugins) | GPL-3.0 | For the tweaks: Sentry's JavaScript targets (`initSentry`, `profiledRootComponent`, breadcrumbs, the React Navigation integration); blocking `/beaker` and `/metrics/v2`; `trackNetworkAction`; re-rendering Discord's `ErrorBoundary`; `AppStartPerformance` marks. |
| [revenge-bundle](https://github.com/revenge-mod/revenge-bundle) (`src/lib`, `src/metro`) | BSD-3-Clause | The names and shapes of the global `bunny` that newer Vendetta-format plugins use (`metro.factories`, `utils.lazy`, `api.patcher`'s `.await`, `api.react.jsx`). No code copied: Fushicho's version sits on its own finders and patcher. |
| [Plugins-List](https://github.com/Purple-EyeZ/Plugins-List) | GPL-3.0 | "Browse plugins" downloads its public list when you open that page. None of its code or data is part of Fushicho. |
| [Kettu](https://github.com/C0C0B01/Kettu) (plugin browser) | see its repository | The idea of browsing that list inside the app. No code copied. |
| [Revenge](https://github.com/revenge-mod/revenge-xposed) (revenge-xposed `NoTrackPlugin`) and [revenge-bundle](https://github.com/revenge-mod/revenge-bundle) (`patchErrorBoundary`) | GPL-3.0 / BSD-3-Clause | For the tweaks: stopping AppsFlyer from starting through `AppsFlyerLib.getInstance()` and its `start` methods; R8 notes on `CrashReporting` for Discord 352 and later; finding Discord's `ErrorBoundary` by name and reading `this.state.error`. |
| [Kettu](https://github.com/C0C0B01/Kettu) (`notrack`) | BSD-3-Clause | For the tweaks: `submitLiveCrashReport` and the metrics batch (`_metrics`); the Adjust host among tracking hosts (the idea of blocking Adjust). |
| [Unbound](https://github.com/unbound-mod/client) (Android loader) | GPL-3.0 | A dynamic launcher shortcut on Discord's own icon that turns recovery on, handled in the launcher activity's `onCreate` and `onNewIntent` (replacing the action so Discord sees a normal launch), with its icon drawn in code. Behaviour only. |
| [Valenced](https://github.com/Valenced/valenced) (`RecoveryPlugin`, `DiscordDevSupport`) | GPL-3.0 | A two-finger hold of 3 seconds, possible only in the first seconds after launch, that opens a native recovery dialog, with the touch hook removed afterwards; a native "started in recovery mode" dialog with a way out; the note that React Native's DevSupport (shake menu) is stripped from Discord's builds since 352.2. Behaviour only. |
| [Replugged](https://github.com/replugged-org/replugged) (`reactErrorDecoder`) and [Aliucord](https://github.com/Aliucord/Aliucord) (`Crashes`, failed plugins page) | MIT / OSL-3.0 | Pointing out the number of a minified React error and where its text is; a settings page listing recent crashes. Ideas only: Fushicho bundles no React error list. |
| [Revenge Next](https://github.com/revenge-mod/revenge-bundle-next) and [Valenced](https://github.com/Valenced/valenced) (`log-promise-rejections`), [Unbound](https://github.com/unbound-mod/client) (`promise-rejections`, `rejection-floods`) | GPL-3.0 | For the `rejections` tweak: Hermes drops unhandled promise rejections silently in release builds, and its own tracker (`HermesInternal.enablePromiseRejectionTracker`) can be turned on before Discord's bundle; naming the plugin from the stack; counting a plugin's rejections in a time window to report a flood once. Behaviour only: Fushicho's code and limits are its own. |
| [Unbound](https://github.com/unbound-mod/client) (`diagnostics-zip`, `redact`) and [Kettu](https://github.com/C0C0B01/Kettu) (`getDebugInfo`) | GPL-3.0 / BSD-3-Clause | For Share diagnostics: one shareable report with versions, plugin states and recent logs, scrubbed of tokens, emails, link secrets and IDs before it leaves the phone. Behaviour only: Fushicho's patterns, placeholders and report are its own. |
| [Unbound](https://github.com/unbound-mod/client) (plugin bisect, updater) | GPL-3.0 | Looking for a bad plugin by halves with a first round without plugins; a client that updates itself. Ideas only: the search order, the crash answers, the signature and the way back are Fushicho's own. |
| [Unbound](https://github.com/unbound-mod/client) (`install-uses`, `install-review`) | GPL-3.0 | For the Vendetta install preview: listing what a plugin will touch (the login token, network hosts, native code) before it is installed, worded as what was found. Behaviour only: Fushicho searches the code's text with its own checks. |
| [Vendetta](https://github.com/vendetta-mod/Vendetta) (archived) | BSD-3-Clause | The original React Native Discord mod and its plugin model, which the others grew from. |
| [Vendetta](https://github.com/vendetta-mod/Vendetta), [Bunny](https://github.com/pyoncord/Bunny), [revenge-bundle](https://github.com/revenge-mod/revenge-bundle) and [Kettu](https://github.com/C0C0B01/Kettu) (plugin API) | BSD-3-Clause | For the Vendetta compatibility layer (`core/src/compat/`): the public names and shapes of the `vendetta` object that plugins are written against (`metro` finders and `common`, `patcher`, `storage` with `useProxy`, `ui`, `utils`, `plugin`, `commands`), the plugin folder format (`manifest.json` with a code hash, the bundle wrapped as a function of `vendetta`), finders that run modules that haven't run yet with a blacklist for those that throw, and caching finder results per Discord version. Names and shapes only: Fushicho's implementation, fixtures and tests are its own, and no type files or lists were copied. |
| [revenge-bundle](https://github.com/revenge-mod/revenge-bundle), [Bunny](https://github.com/pyoncord/Bunny), [Kettu](https://github.com/C0C0B01/Kettu) and [nexpid's plugins](https://github.com/nexpid/BunnyPlugins) | BSD-3-Clause | Ideas for keeping old Vendetta plugins working on newer Discord: accepting the old toast options on Discord's `open(key, options)`; showing alerts through `openAlert` with `AlertModal` and action buttons; reading translations from Discord's intl messages by the hashed key; handing out the action sheet module under its old names and preferring the `KeyboardAwareScrollView` module with keyboard helpers; the defaults of `settings` and `loader.config`; the fields of `getDebugInfo`; the `__vendetta_loader` identity with `features` and the system-colour global that Material You themes read; plugins listening to the plugin list through the storage emitter. Opening a plugin's own page through a `VendettaCustomPage` settings route whose screen renders `params.render` and sets the header from the other params; noting which module registered an asset so later lookups load only that one. Behaviour only: Fushicho's code, colour-name table and fixtures are its own. |
| [Unbound](https://github.com/unbound-mod/client) (client, Android loader) | GPL-3.0 | Keeping Discord's app on React Native while Phoenix rolls out: the `discord_fat_client.xml` preferences file, its `launch_client` choice (`legacy` or `phoenix`) and its `unhealthy_phoenix_launches` marker, set before Discord reads them and written through a staged file. Ideas only: Fushicho's code and tests are its own. |
| [Valenced](https://github.com/Valenced/valenced) (`RecoveryCompanion` tweak) | GPL-3.0 | Asking Android how the previous process ended (`ApplicationExitInfo`, Android 11+) so that a start the user closed doesn't count toward crash-loop protection. Ideas only: Fushicho's rules (by pid and time, crash signals, taking one start off the count) and code are its own. |
| [Valenced](https://github.com/Valenced/valenced) (`DiscordBundleUpdater`, `DiscordVersionRetriever`, `Caches`) | GPL-3.0 | Knowing about Discord's over-the-air JavaScript updates: reading the OTA commit from Discord's bundle updater (`getExistingOtaCommit` on the unshrunk `BundleUpdater`) when it is created, and keying module caches on the Discord version plus that commit. Ideas only: Fushicho's fallback to the bundle file's size and date, its key and code are its own. |
| [Vendetta](https://github.com/vendetta-mod/Vendetta), [Bunny](https://github.com/pyoncord/Bunny), [revenge-bundle](https://github.com/revenge-mod/revenge-bundle), [Kettu](https://github.com/C0C0B01/Kettu) and [Unbound](https://github.com/unbound-mod/client) (themes) | BSD-3-Clause / GPL-3.0 | The formats their theme files have, so that themes made for them can be read. Fushicho's way of translating old colour names, filling in the rest and putting the colours into Discord's own table is its own, and so is the code. |
| [ReVanced Manager](https://github.com/ReVanced/revanced-manager) | GPL-3.0 | Exporting and importing the manager's signing keystore and its settings from the settings screen, so a reinstalled manager keeps signing with the same key. Idea only: Fushicho's backup is its own format (encrypted with a password the user types, which ReVanced's plain keystore export is not), and its code is its own. |
| [Unbound](https://github.com/unbound-mod/client) (client bundle, Android loader) | GPL-3.0 | Shipping the mod as Hermes bytecode, one file per bytecode version picked by the version in Discord's own bundle header, with plain JavaScript when none fits. Ideas only: Fushicho packs the file in the loader APK instead of downloading it, and its checks, its fallback after failed starts and its code are its own. |
| [Unbound](https://github.com/unbound-mod/client) (`image-source-guard`, `row-value-guard`) | GPL-3.0 | For the `badValues` tweak: that a numeric image `uri`, and NaN, infinite or malformed colour values in a chat row, crash Discord's native code, and where to catch them (`FastImage`, `RowManager.prototype.generate` after all other patches). Ideas only: what counts as a bad value, doing nothing while no plugin runs, and the code are Fushicho's own. |
| [spitroast](https://github.com/Cumcord/spitroast) | CC0-1.0 | The `before`/`after`/`instead` argument order and return-value rules that Vendetta plugins expect from `vendetta.patcher`; implemented as an adapter over Fushicho's own patcher. |
| [Vendetta](https://github.com/vendetta-mod/Vendetta), [revenge-bundle](https://github.com/revenge-mod/revenge-bundle) (plugin start and stop) | BSD-3-Clause | The idea of calling a plugin's `onUnload` when its `onLoad` fails and turning it off. Fushicho's containment of failing callbacks, its leak tracking and its crash-loop protection for Vendetta plugins are its own. |
| [polymanifest](https://github.com/vendetta-mod/polymanifest) | see its repository | The `manifest.json` fields (`name`, `description`, `authors` with `name` and `id`, `main`) that Vendetta plugin folders use. |
| [Aliucord Manager](https://github.com/Aliucord/Manager) | OSL-3.0 | Showing an install as grouped steps (prepare, download, patch, install) with a state and a duration each; saving every install attempt's log with an environment header, with a list and a share screen; asking before leaving a running install; warning about Play Protect before installing; a home screen with one card per installed app and its actions; an options screen before patching (app name, installing beside the official app); a permissions checklist at first start; settings for the theme, the installer (including root) and exporting the patched APKs; a plugins screen; changing the package name in the binary manifest with pxb's AXML library, together with provider authorities, permission names and launcher activity labels, to install beside the official Discord. Ideas only: the manager's code is its own. |

The flame icon used when Discord has no fire icon of its own is an original
drawing (`core/src/ui/flame.ts`); its PNG is drawn from the path by
`core/scripts/flame-png.mjs`.

## Libraries and APIs

| Project | License | How it is used |
|---|---|---|
| [hermes-compiler](https://www.npmjs.com/package/hermes-compiler) ([Hermes](https://github.com/facebook/hermes)) | MIT | A pinned release compiles the core to Hermes bytecode when it is built (development tool; not part of the APKs). [revenge-bundle](https://github.com/revenge-mod/revenge-bundle) (BSD-3-Clause) and [Valenced](https://github.com/Valenced/valenced) (GPL-3.0) build with the same package. |
| [LSPatch](https://github.com/JingMatrix/LSPatch) (maintained fork of the archived [LSPosed/LSPatch](https://github.com/LSPosed/LSPatch)) | GPL-3.0 | A pinned release is used by the manager app to patch Discord on phones without root. Because of this, the manager is licensed GPL-3.0-or-later (`android/manager/LICENSE`). |
| [apksig](https://android.googlesource.com/platform/tools/apksig/) and [pxb AXML](https://github.com/pxb1988/axml) | Apache-2.0 | Bundled inside the LSPatch release. The manager uses them directly to install beside the official Discord: pxb's library to read and write the binary manifest, apksig to sign the rewritten APKs again. |
| [Xposed framework API](https://github.com/rovo89/XposedBridge) | see its repository | The loader is written against the classic Xposed API. A compile-only stand-in (`android/xposed-api`) declares the classes; the real ones come from LSPosed or LSPatch at runtime. |

## Plugin library

The plugins in [`plugins/library`](../plugins/library/README.md) do what
plugins of these clients do. Their source was read to learn what each plugin
does and which parts of Discord it uses; the code is Fushicho's own, with none
copied. The list names every original and who made it. They have no part in
Fushicho's versions.

| Client | License |
|---|---|
| [Vencord](https://github.com/Vendicated/Vencord) | GPL-3.0 |
| [Aliucord](https://github.com/Aliucord/Aliucord) and its [plugins](https://github.com/Aliucord/plugins) | OSL-3.0 (the mod), GPL-3.0 (the plugins) |
| [Bluecord](https://github.com/bluemods/Bluecord) | MIT |
| [Unbound](https://github.com/unbound-mod/client) | GPL-3.0 |

## Themes, fonts and icons

The lists in [`looks`](../looks/sources.json) link to what these people publish.
Nothing of it is part of Fushicho; the app gets it from their own pages when
you pick it.

| What | By | License |
|---|---|---|
| Themes | [Catppuccin](https://github.com/catppuccin/vendetta), [Rosé Pine](https://github.com/rose-pine/discord-mobile) | MIT |
| Themes | [Moodzz1](https://github.com/Moodzz1/DT) | GPL-3.0 |
| Theme | [eeriemyxi](https://github.com/eeriemyxi/glorious-sunset) | see its repository |
| Fonts | [Google Fonts](https://github.com/google/fonts) and each font's authors, [OpenDyslexic](https://github.com/antijingoist/opendyslexic) | OFL-1.1 |
| Icon packs | [Moodzz1/discord-iconpacks](https://github.com/Moodzz1/discord-iconpacks) (mudrhiod, Rosie, Flower), [Rairof/discord-iconpacks](https://github.com/Rairof/discord-iconpacks) (Rosie, samara, Rairof), [dora727](https://github.com/dora727/doraa-pyoncordstuff) (doraa, Moodle); pictures from Solar Icon Set, Iconsax, Material Icons and icons8.com | see each repository |

How it works was learned from Themes+ by nexpid (icon packs), Unbound (hooking
Android's fonts) and Bunny (the format of font files). No code was copied.

## Sample plugins

The sample plugins in `plugins/` target the same Discord modules as these
public plugins. Their headers cite them; no code was copied.

| Sample | Public plugin(s) that patch the same module |
|---|---|
| `silent-typing.js` | [SilentTyping](https://github.com/scrumblecat/SilentTyping) by scrumblecat (Unbound) |
| `send-timestamps.js` | [SendTimestamps](https://github.com/Vendicated/Vencord/tree/main/src/plugins/sendTimestamps) from Vencord (GPL-3.0; behaviour only) |
| `silent-call.js` | [better-calls](https://github.com/palmdevs/revenge-plugins) by palmdevs (Revenge); [SilentCall](https://github.com/fres621/vendetta-plugins) by fres621 (Vendetta) |
| `clean-links.js` | [clean-urls](https://github.com/nexpid/BunnyPlugins) by nexpid (Vendetta/Bunny) |

## Trademarks

Discord is a trademark of Discord Inc. Fushicho is not affiliated with or
endorsed by Discord Inc. The Fushicho logo is original artwork and does not use
Discord's logo.
