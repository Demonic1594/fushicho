# Changelog

All notable changes to Fushicho are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project aims to follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

First alpha, planned as 0.1.0. Patched and installed on a phone with Discord 357.17
on Android 17; the core runs inside Discord (its start notice shows).

### Added

- **Fushicho updates itself** (Settings > Fushicho > Updates). The part that runs
  inside Discord is fetched from GitHub when there is a newer one, and used from the
  next start on: no new app, no patching Discord again. Only a core signed with
  Fushicho's own key is taken, and never an older one. If Discord doesn't start with
  it, the one in the app comes back. You can turn it off, check at once, or go back.
  When a change does need a new app, Fushicho says so. You need to install the app
  that has this once.
- **Find the bad plugin** (Settings > Fushicho > Plugins). Discord starts a few times
  with different halves of your plugins, you say whether the problem is still there,
  and Fushicho names the one that causes it. A crash counts as an answer. When Discord
  keeps crashing right after you added or updated a plugin, that one is turned off by
  itself.
- **Library plugins update by themselves**, twice a day at most, and each keeps the
  version from before, to go back to on its page. You can turn it off on the library
  page. Vendetta plugins still update only when you tap Update.
- **Fonts, icon packs, a list of themes, and making your own** (Settings > Fushicho).
  19 fonts for text and 5 for code, or one from a link; 11 icon packs made for the
  Themes+ plugin; 13 themes to pick from; and a theme of your own from three colours,
  with Discord's colour picker. Fonts need the newest Fushicho app. Run inside the
  real code of Discord 357.17 on a PC, not on a phone yet.
- **Plugin library**: 112 plugins written for Fushicho after ones from other
  clients (41 Vencord, 32 Aliucord, 10 Bluecord, 29 Unbound). Browse them by
  original client in Settings > Fushicho > Plugins > Plugin library, or search
  all of them, and get only the ones you want: each is one small file. Each
  says who made the original and what works differently here. Where two clients
  have a similar plugin, both are there. Each was also run inside the real code
  of Discord 357.17, on a PC without a server or a screen; not all of them on a
  phone yet.
- **Themes** (Settings > Fushicho > Themes): colour themes made for Vendetta, Bunny,
  Revenge, Kettu and Unbound. Paste a link or the theme itself, look at a sample in
  its colours, then use it after a restart. Most published themes are written for
  the colour names Discord had in 2023; those are translated, so such a theme
  colours about 280 of Discord's 454 names instead of 59. Safe mode shows Discord's
  own colours. Tried in the real code of Discord 357.17 on a PC; the colours of the
  chat, which Android draws, are not confirmed on a phone yet. See docs/themes.md.
- **Discord check** (Settings > Fushicho > Logs): which of the 61 Discord parts
  that plugins use are there in your Discord version, which changed, and what to
  open for the ones Discord loads later. A plugin's page says what that plugin
  needs and what is missing, and Share diagnostics includes all of it, so one
  shared text shows why a plugin does nothing.
- **Built-in plugins**: 12 essentials (such as Message logger, Silent typing,
  No reply mention and Split messages) come with Fushicho and are off until you
  turn them on.
- For plugin authors: **`api.discord`**, Discord's common parts in one place
  (messages, chat rows, the message menu, slash commands, events, lookups), and
  `origin` in a plugin's definition. See docs/plugins.md and
  docs/plugin-library.md.
- For plugin authors: `api.discord.addLabel` puts a small muted word in brackets
  after a message, like Discord's own "(edited)", `addSmallText` small lines
  above it, and `onRow(fn, true)` runs before other plugins' functions, for a
  plugin that replaces something others add to, such as the time.
- More from the originals: Message logger also keeps files somebody takes out of a
  message ("file deleted"), Custom RPC has links, a party and your own times, IRC
  colors can deal the colours anew, Blur NSFW has exceptions, Reverse image search
  has Bing, Server info shows language and verification level, and Unindent also
  tidies code blocks you read.
- **Closer to the originals**, after comparing all 112 plugins with them:
  - xkcd, AUR search and Whois answer with a card with pictures and links instead
    of plain text. Whois also shows the banner, about me, permissions and the
    servers you share.
  - First message searches a whole server, and takes a channel. Role members asks
    Discord who has the role, also people this phone hasn't seen yet.
  - More tags: tags for every role or with the role's own name, VOICE MOD, and
    WEBHOOK and SYSTEM in place of APP.
  - Keyword notify: a message with your word is highlighted and counted like one
    that mentions you. Client-side block also hides words.
  - Cron explainer reads a schedule in any time zone and shows up to 10 runs. Clean
    channel names has an advanced way that keeps emoji. Unit converter starts with
    the units of your region. Message transcript copies from one message to another
    with their menus. Uwuifier and Aussie speech can switch themselves off after
    one message. Find reply also finds answers that aren't loaded.
- For plugin authors: a slash command can answer with cards,
  `{ local: text, embeds: [...] }`, and `sayLocally` takes them too.
- For plugin authors: `api.discord` has `onRequest`, `onSettings`, `changesChat` and
  `redrawChat`, an order for `onSend`, and `dropMessages` also clears what is on
  screen. A library plugin that needs them says `api: 2`.
- **Many more Vendetta, Bunny, Revenge and Kettu plugins start.** Newer ones also
  use a global named `bunny`, which Fushicho didn't have; it now has the parts
  that published plugins use. Tried with every plugin in the public list at
  plugins-list.pages.dev that isn't marked broken there, in Discord's engine
  with a stand-in for Discord: 96 of 116 started before, 111 now, and the other
  5 stop on things the stand-in lacks. Starting there doesn't prove that a
  plugin does its job in the real Discord.
- **Browse plugins** (Settings > Fushicho > Plugins): search the public list of
  Vendetta, Bunny, Revenge and Kettu plugins at plugins-list.pages.dev and open
  the usual install preview with a tap, without looking for links. Plugins the
  list marks as broken are left out. The list is only downloaded when you open
  the page. Not yet tried on a phone.
- **Check all for updates** on the Plugins page checks every Vendetta plugin at
  once and names those with an update. Installing stays your tap.
- A new sample plugin, **Send timestamps**, after Vencord's SendTimestamps: a
  time in backticks, like `` `18:30` ``, is sent as a Discord timestamp that
  everyone sees in their own time zone. Not yet tried on a phone.
- **Start Fushicho precompiled** (on by default): the loader now carries
  Fushicho's core compiled for Discord's JavaScript engine, so Discord doesn't
  compile 350 KB of it at every start. In the same engine on a PC, loading the
  core went from 56 ms to 1.1 ms; it is not measured on a phone yet. The loader
  checks which bytecode version Discord runs (now 98) and uses the plain core
  for any other, in safe mode, and when the core didn't start from it twice.
- Vendetta plugins that manage plugins (browsers, sync, install buttons in
  chat) can now work: `installPlugin`, `fetchPlugin` and `removePlugin` ask you
  first, in a dialog that names the plugin that asks and shows the same facts as
  the Add Vendetta plugin page. Nothing is installed or removed without your
  tap, and a new plugin still starts after a reload. Before, these calls always
  failed.
- **Catch bad values from plugins** (on by default): a plugin that gives Discord
  a picture address that is a number, or a size or colour that can't exist, could
  close the whole app. Those values are now fixed or left out before they reach
  Discord's native code. It does nothing while no plugin runs. Not yet tested on
  a phone.
- A new tweak, **Keep Discord on React Native** (on by default). Discord's app
  can also start Phoenix, its new app that Fushicho can't run in. Before Discord
  starts, the loader sets Discord's launch choice back to its React Native app
  and removes Discord's note about Phoenix starts. It also saves that choice
  when Discord has none yet, so a new default in a later Discord doesn't bring
  Phoenix. `loader.log` gets one `phoenix:` line saying what the file held and
  what was changed, and whether Discord's servers moved the account to Phoenix.
  Checked in the code of Discord 357.17: this setting alone decides, also after
  such a move. Not yet tested on a phone with Phoenix.
- Closing Discord before it has finished starting no longer counts toward
  crash-loop safe mode on Android 11 and newer. The next start asks Android how
  the last one ended, and only a crash, a native crash or a freeze ("app not
  responding") counts. `loader.log` gets one `boot guard:` line with Android's
  answer. Older Android keeps the old rule.
- The loader now tells Discord's side which JavaScript bundle Discord is loading
  (`__fushicho_native.discord.bundle`: Discord's over-the-air update commit when
  it can read it, otherwise the bundle file's size and date) and logs it in one
  `bundle:` line. The Vendetta finder cache uses it, so when Discord updates its
  JavaScript without a new app version the cache is rebuilt instead of pointing
  at the wrong modules. Caches from before are read and then replaced once.
- Recovery that works when Fushicho's or Discord's JavaScript is broken, all in
  the loader: a **Fushicho safe mode** shortcut on Discord's launcher icon; a
  two-finger hold for 3 seconds in the first 5 seconds after Discord opens,
  which opens a native dialog (Reload, Start in safe mode, Turn off all
  plugins, Cancel); and a native dialog on every safe-mode start saying why,
  with **Leave safe mode**. Each step writes one `Recovery:` line to
  `loader.log`. Shaking the phone is not used: Discord's builds don't have
  that menu.
- **Turn off all plugins** (from the recovery dialog) switches every plugin
  off at the next start that loads plugins, Vendetta plugins included, and
  says how many in `core.log`.
- A **Crashes** page under Settings › Fushicho › Logs lists the newest 20 of
  Discord's "Something went wrong" crashes, also from earlier starts. Each
  names the plugin file when the stack runs through one, and a "Minified
  React error #N" shows its number and where its text is. The `crashLog`
  line in `core.log` says the same.
- On Android 12 and newer the loader passes the phone's Material You colours
  (the system accent and neutral palettes) to Discord's side as
  `__fushicho_native.syscolors`, for theme plugins that follow the wallpaper.
  Older Android leaves them out and the loader log says so.
- The Fushicho row in Discord's Settings has a fire icon in the style of
  Discord's own icons (Discord's own fire icon when the app has one, otherwise
  Fushicho's own flame drawing) and shows how many plugins are installed.
- Fushicho's pages use Discord's own rows, switches and theme colours, and open
  as real sub pages with back navigation (an in-screen page stack when Discord's
  navigator can't take the route). The main page is grouped as Plugins, Tweaks,
  Logs and About.
- A Plugins page with search, status and an on/off switch per plugin, and a page
  for each plugin with its details, Restart plugin, its settings and Reset settings.
- Plugins can declare settings pages (`api.settings.define`): switch, text,
  number, select, button, info, link, custom items and nested pages to any
  depth (page, sub page, sub sub page…). Values are checked against the item and
  stored in the plugin's own storage. `api.ui.openSettings(page)` opens a page.
- clean-links 0.2.0 has a settings page with a sub page and a sub sub page.
- Manager: patching and installing are shown as Prepare / Patch / Install steps
  with each step's state, time and the reason a step failed.
- Manager: every patch and install attempt is saved as an install log (newest 20)
  with device and version details; view, share, copy or delete them under
  **Install logs**.
- Manager: keeps working in the background with a progress notification and
  tells you when Discord is patched; Back no longer interrupts a running job.
- Manager: **Use APK files** checks that the files, splits included, are signed
  by Discord once a Play Store Discord has been seen on the phone.
- Manager: a Play Protect hint before the first install, cleanup of unfinished
  install sessions, and a **Clear work files** button.
- Manager: new look with Fushicho's phoenix colours (or your wallpaper's
  colours on Android 12+, Settings › Colours), its own icons and a bottom bar
  for Home, Plugins, Logs and Settings.
- Manager: Home shows the next step at the top, a card per installed Discord
  (version, state, open, uninstall), the run's steps grouped as Prepare, Patch
  and Install, and a result card with Open Discord and Share log.
- Manager: patch options on their own screen before each run: app name, install
  beside the official Discord (experimental), signature spoofing, files access,
  keep patched APKs.
- Manager (experimental): install Fushicho as a second app beside the official
  Discord. Push notifications don't work in it; see docs/install.md.
- Manager: optionally keep the patched APKs after installing, to export or
  reinstall later; clearing work files keeps them, Settings › Delete kept APKs
  removes them.
- Manager: Settings screen with theme, export patched APKs, clear work files,
  root installer, Play Protect hint reset, logs, help and about.
- Manager: permissions checklist (install apps, notifications, battery).
- Manager: Plugins screen to list, add and delete plugins and switch safe mode,
  through files access.
- Manager: Help screen with common fixes.
- Loader: runs in a separate copy of Discord and fixes resource lookups and
  shared-file links there.
- Vendetta plugins (also Bunny, Revenge and Kettu plugins): add one from its URL
  in Settings > Fushicho > Plugins > Add Vendetta plugin, after a confirmation
  that shows what you're installing. They update only when you tap Update after
  Check for update; Uninstall deletes the plugin and its settings. Untested with
  real plugins on a phone so far.
- Vendetta plugins get much more of the API they expect: toasts and alerts
  work with Discord's newer toast and alert systems (including text-input
  alerts), text from Discord's newer translations, old colour names, missing
  form rows and buttons drawn by Fushicho, Vendetta's settings and loader
  defaults, the list of installed plugins, the loader globals some themes read,
  and fuller debug info. Each fallback is written to the log once.
- A "Load modules for Vendetta plugins" switch (on by default) for the forced
  module loading those plugins expect; it only runs while such a plugin is on.
- Vendetta plugins start faster: their module finders go through Discord's
  modules about twice as fast, `vendetta.metro.modules` no longer scans every
  module on each read, the finder cache is also renewed when Discord's module
  count changes, survives a damaged file and is written only when it changed,
  plugin storage is saved less often and not at all when nothing changed, and
  checking a plugin's hash at install takes half the time. (Measured with a
  synthetic benchmark on a PC, not on the phone: a full search over 5000 modules
  3.3 -> 1.9 ms, a storage changed every 100 ms for 10 s written 5 times instead
  of 25, a 1 MB hash 455 -> 223 ms on Hermes.)
- A Vendetta plugin's settings are saved at once when Discord goes to the
  background, so closing Discord right after changing one keeps the change.
- Vendetta plugins can open their own pages again (Dislate's language list,
  CloudSync, Hide Servers and others that use `VendettaCustomPage`): the page
  opens as a sub page of Settings with its title in the header. If Discord
  doesn't accept that page, it opens inside the plugin's settings page with a
  Back row instead. The log says which.
- Vendetta plugins find Discord icons that Discord hasn't loaded yet: Fushicho
  loads only Discord's icon modules, one at a time, until the icon is there,
  and remembers where it was for the next start. Icon names that don't exist in
  this Discord are listed in one log line per start.
- `loader.log` has one line per start for the Vendetta finders (finds, cache
  hits, full searches, modules initialised, time), and each Vendetta plugin's
  start line says the same for that plugin.
- Vendetta plugins are contained: a patch callback that throws no longer
  breaks Discord (Discord's own behaviour runs instead and the error is logged
  once with the plugin's name), a plugin whose code fails 5 times in a minute
  is stopped and turned off with the reason on its page, and a failed start or
  stop still undoes everything. Flux subscriptions, timers and replaced
  globals a plugin leaves behind are removed when it stops. A plugin that
  Discord didn't survive while it was starting is turned off by itself at the
  next start ("turned off after a crash"). Each plugin's page and the log show
  how its start went (time, patches, errors).
- Tweaks report what they found (active, partly active, not found) on the
  Tweaks page and in one `tweaks:` log line; each tweak has its own page.
- New tweaks: Sentry off in Discord's JavaScript, tweak guard (turns off a
  tweak that keeps failing), crash logging, start-up timings (all on); Try again
  on Discord's crash screen and quiet start-up (off).
- New native tweak Block install tracking (on): stops AppsFlyer and Adjust from
  starting or sending.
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
- Manager: **Settings › Back up signing key** saves the key your patched Discord
  is signed with to a file you pick, encrypted with a password you type
  (AES-256-GCM, PBKDF2 with 600,000 rounds). **Restore signing key** checks the
  password, shows the key's fingerprint and which installed Discord it matches,
  and asks before it replaces the current key (the restored key is read back
  before it takes the old one's place). After reinstalling the manager or
  on a new phone, Discord can then be updated in place instead of reinstalled.
- Manager: **Export manager settings** and **Import manager settings** save and
  load the theme, colours, installer and patch options as a JSON file (never the
  signing key).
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
  Discord's files: `logs/loader.log` (the last starts, each with its date, the
  phone, Android and Discord versions), `logs/loader.previous.log` (older ones),
  `logs/core.log` (the core and plugins) and `logs/crash-*.txt` (Java crashes,
  newest five kept).
- JavaScript tweak `startNotice`: a short "Fushicho <version> loaded." notice
  once Discord has started, so you can see that the core runs.
- Settings row for the native tweak `blockCrashReporting` (applies after a
  restart; native tweaks also run in safe mode).
- Loader diagnostics: logs which route Discord's analytics requests take
  (React Native networking or OkHttp), so `noTrack` can be pointed at the
  right one.

- JavaScript tweak `rejections` (on by default, log only): async errors that
  nobody handled now show in Fushicho's log once each, with the plugin they
  came from when its file is in the error's stack. A plugin that produces many
  of them at once is reported once as flooding instead of filling the log.

- **Share diagnostics** and **Copy diagnostics** on Settings › Fushicho › Logs:
  one text with the versions, the tweak report, your plugins and their state,
  and the last lines of both logs, for asking someone for help. Discord
  tokens, passwords, email addresses, user names and queries in links, and
  user or channel IDs are removed from it first.

- Installing a Vendetta plugin now shows **What the code uses**: whether its
  code reads your login token, makes its own network requests (and to which
  web hosts), uses Android native modules or builds code at run time. Servers
  given as a plain IP address get a line of their own, and the phone itself and
  local networks are named as such. It is a search of the code's text, so it
  says what was found, not that a plugin is safe.

- **Which build you have**: published builds show the commit they were made from after
  the version, for example 0.1.0+e14ee25, in Share diagnostics, About, the logs and the
  manager. The release page names the same one.

### Changed

- **What plugins do to messages shows at once in the open chat.** Before, a
  deleted message turned red, or a plugin's switch had an effect, only after
  opening the channel again. Vendetta plugins that change messages too: turning
  one on or off, changing its settings, and message loggers.
- **Message logger looks like the original**: a deleted message turns red and
  gets a small muted "(deleted)" at its end, where "(edited)" stands. A
  background instead of red text is a setting. It and Anti message edit keep the
  last 20 earlier texts of a message.
- Custom commands take `{{word}}` and `{{word=text}}` in a command's text, like the
  original. Commands you made with `$word` are changed for you.
- Silent message toggle only counts in the channel where you turned it on, until
  you leave it (a setting changes that). /preview shows the text as your own message.
  Commands that send something answer the message you are replying to.
- High quality icons asks for pictures of 1024 pixels: Discord already asks for 480.
  It and I love spam now say plainly how little is left for them to do on Android.
- The loader reads 44% less of its own files at each start of Discord, and a Vendetta
  plugin's start no longer waits for the disk.
- Exact timestamps and Show edit timestamp take about half the time per message
  (77 µs before, 41 µs now, in Discord's engine on a PC).
- For plugin authors: a settings item with `visible` is hidden unless it returns
  something true, as documented.
- **Fushicho adds less than half the time it did to Discord's start.** Each
  module Discord loads is now prepared once instead of once per waiting search,
  searches say up front what they need so most modules are skipped, and module
  definitions are wrapped without copying their arguments. With 15,000 modules,
  7,000 of them loaded at start, in Discord's engine on a PC: 105 ms before,
  49 ms now (not measured on a phone).
- Patched functions cost about 40% less per call (0.7 µs before, 0.4 µs now, in
  Discord's engine on a PC), for every plugin's and Fushicho's own patches.
- A plugin that keeps searching for something Discord doesn't have no longer
  slows Discord down: a search that found nothing is remembered for a second
  unless a new module loads. Each repeat took 5 ms on a PC before.
- The core file is about 30% smaller (469 KB to 328 KB): it is now built
  without spaces and comments. Nothing is renamed, so errors in the log still
  name the functions they came from.

### Fixed

**Themes, logs and files**

- A Vendetta theme made for dark looks only no longer changes some colours of
  Discord's light look (white icons on white with "Cadence"). 13 of 71 published
  themes did. A theme you already have is put right at the next start.
- `loader.log` keeps several starts. It held only the last one, so a start that failed
  was lost as soon as Android started Discord twice in the background.
- Updating a plugin through the manager on a phone without free space keeps the old
  copy. It could leave half a plugin.

**From a phone's diagnostics**

- At every start, Discord's own start-up report failed with "Cannot read property
  'startsWith' of undefined": Fushicho's mark in its timing log had no text.
- Share diagnostics says which React, React Native, Hermes and Android the phone
  runs. All of them were always "unknown".
- A tweak whose needed parts are all there says "Active" at once, not "Waiting for
  Discord…" for half a minute because of an optional part.
- The **Fushicho safe mode** shortcut on Discord's icon shows up also when Discord
  has filled all 15 places with recent chats: it takes the least important one's.
- The Discord check says when Discord really loads the send button (send a message
  once) and the spam check (tap a reply to jump to its message once).

**Plugins**

- More tags no longer shows "APP · WEBHOOK" and "SERVER · WEBHOOK".
- Mention guard asks about @everyone only where it reaches somebody.
- Client-side block never hides your own messages.
- Plugins that hide messages could make an open channel jump to its newest message
  after another setting changed, and one odd message could let all the others
  through.
- A Vendetta plugin that crashes Discord right after you come back to it, within
  its first seconds, is noticed again.
- **Slash commands and other plugins that send a message do so again on Discord
  357**, which no longer takes a message without its options.
- Plugins that change the same part of a message (time, name, colours, spoilers)
  no longer undo each other, whichever was turned on first.
- A message a plugin holds back returns to the input as you typed it. If part of
  a split message is held back, the rest isn't sent without it, and all parts of
  a silent message are silent.
- Relationship notifier no longer reports all friends and servers as lost when
  you switch accounts, and tells about groups that went while Discord was closed.
- Hide media, Reveal all spoilers, Reverse image search, Translate, View raw and
  Unsuppress embeds work on forwarded messages.
- Reject incoming calls also rejects someone who calls again straight away. Do
  not add stays in groups you join with an invite link. New server settings also
  covers servers that have to approve you first.
- Anti reaction delete no longer counts a reaction twice when it comes back, and
  Anti message delete lets you throw away messages that failed to send.
- Clear URLs (Aliucord) no longer leaves a stray sign that broke some links, and
  gets its rules later when there was no connection at the start.
- Clear URLs, AUR search, xkcd, Translate and Discord status say so when an
  answer can't be read, instead of "undefined" or that all is well.
- Calculator, Unit converter and Cron explainer: whole numbers, 1,000, 0,500 kg,
  sums that come to 0, and uneven steps such as `*/40` are right.
- Sed corrections and Spell with reactions never touch an older message when you
  are scrolled up; "s/he/they" is just a message.
- Find reply, Highlight replies, Yoink and Message transcript no longer take
  forwards and pin notes for answers, and include forwarded text.
- Hide messages keeps a message hidden until Discord restarts. Client side block
  clears the open chat at once, answers included. Startup channel no longer
  jumps in the middle of a session.
- More tags no longer calls bots' command answers WEBHOOK and takes much less
  time per message. Better spoiler works in threads, Reaction notifier for people
  Discord hasn't loaded, Keyword notify with every alphabet.
- Message timestamps and No timestamps leave messages alone that show no time.
  Translate (Aliucord) marks a translation with a small "(translated: de → en)".
- Uwuifier and Aussie speech keep @everyone and @silent working and long messages
  sendable. Clean channel names keeps apostrophes, currency signs and 々. Slash
  nick stands back where Discord has a /nick of its own.
- First message, Whois and Link unshortener answer right when Discord can't
  search yet, a request fails, or a link is followed by a full stop.

- Relationship notifier no longer says that somebody removed you when you removed
  them yourself.
- Media spoilers and Auto spoiler attachments really cover what you send, and Reveal
  all spoilers also finds covered pictures.
- No blocked messages, Client side block, Custom RPC, Image link and User messages
  pronouns show a change at once. Turning a message logger or Anti reaction delete
  off takes away what it kept. People you no longer hide come back.
- Split messages cuts after other plugins have changed the text, and its parts wait
  for slow mode.
- Call join confirmation no longer asks when you answer a call.
- Clear URLs finds where a link ends. System messages no longer get a name or time
  they never had.

**Vendetta plugins**

- Settings changed in the last two seconds are no longer lost by Reload Discord
  or when Discord goes to the background, also for storages a plugin made itself.
- The install preview names more ways to run downloaded code and to reach the
  network, and gets the host right for links written to mislead
  (`https://discord.com!x@evil.example`). It says when a plugin talks to Fushicho
  itself. The question before an update lists what the new code uses.
- A plugin with tens of thousands of comment lines at its start no longer freezes
  the install check (15 s before, 44 ms now, in Discord's engine on a PC).
- A download that never answers ends after 60 seconds instead of holding up every
  other check.
- Updating, uninstalling, reinstalling and turning on after a crash no longer
  leave a plugin half there or need a second try.
- An error in a plugin's alert button or its late cleanup stays with that plugin.
- **Reloading or leaving Discord just after a plugin started no longer turns the
  plugin off "after a crash".**
- Plugins that add to a message's menu the old way show their rows again.
- Looking for a part of Discord no longer changes the language of message times,
  breaks a screen, or loads a second copy of React's renderer.
- Some plugins that change messages made the open chat redraw every two seconds
  without end.

**Fushicho itself**

- A changed plugin setting could take two seconds to show in the open chat, and an
  edited message could stay old right after switching channels.
- An error while telling Discord about a change could close Discord.
- Settings could be lost while a plugin saved all the time, or when leaving
  Discord right after a change.
- The Plugins list showed old switches after going back from a plugin's page.
- After a start in safe mode, Fushicho said no plugins were installed. It now says
  they aren't loaded and that a reload brings them back.
- Share diagnostics could leave in IDs next to an underscore, and part of a token
  cut off in a long error.
- A plugin error repeating on every message no longer fills the log, and crashes
  that keep coming are saved to the Crashes page before Discord closes.
- Leaving safe mode no longer throws Discord back into it, and the safe mode
  shortcut and "Turn off all plugins" can't be undone by a plugin saving a setting
  just before the reload.
- Reloading and closing Discord no longer adds up to crash-loop safe mode, and
  notifications that start Discord in the background no longer cause tweaks to be
  skipped (both Android 11 and newer).
- If the precompiled core can't be loaded, the plain one runs in the same start. A
  damaged config.json is kept, and a very deeply nested setting can no longer keep
  Fushicho from starting. The loader no longer waits for the disk while Discord
  starts.

**Manager and scripts**

- An install the manager didn't hear of (Android closed it meanwhile) is settled
  like any other: "Installed" goes into the right log, and "The last run was cut
  off" no longer shows for a run that is still writing its log.
- On Android 9 and 10, updating the loader and **Use APK files** no longer stop
  with "Android couldn't read the signature".
- Picked APK files with a split missing are refused before anything is patched or
  uninstalled, and "Patched Discord is ready" is only offered for complete files
  signed with the manager's current key.
- Cancelling **Back up signing key** never deletes an older backup you had picked
  to overwrite.
- Patching asks for less free storage (about three times Discord's size plus
  200 MB, was about four) and has Android clear caches to make room.
- Swiping the manager away during Android's install dialog no longer leaves it on
  "Working", and an old install result no longer counts again when you return.
- The Plugins screen finds the right folder when the patched app is named
  "fushicho" or "plugins".
- An install that Play Protect or Android's check of the developer blocked no longer
  shows as "Cancelled": the manager says what to do, and Help explains it.
- An install that finished after you swiped the manager away is noticed instead of
  offered again.
- A Discord that came with the phone is no longer uninstalled for nothing; the
  manager points to installing beside it.
- The manager says so when the permission to install apps is still off, when its last
  run was cut off, when storage ran full, and when a picked file's download was cut
  off. **Get Discord** no longer crashes it on a phone without a Play Store or browser.
- No loader or manager is published whose signature doesn't verify.
- The scripts patch an already patched Discord from its original, stop on damaged
  input, and never overwrite the password of a missing keystore.

**Earlier**

- **Clean links** (sample plugin): a link followed by thousands of dots could hold
  Discord up while sending (192 ms on a PC). It no longer does.
- A plugin that adds a slash command no longer fails to start when Discord's
  command list can't be found: it only goes without its command.
- When a Vendetta plugin fails to start, the log now shows where in the plugin it
  happened. It showed a place inside Fushicho before.
- **The manager now notices a new build of the same version.** Development builds
  all say 0.1.0, so after installing a new manager over the old one it said
  "Nothing to update" and the old Fushicho stayed inside Discord. It now
  compares the loader file itself and offers **Update loader**, which updates
  Discord in place: no uninstall, no new sign-in.
- A Discord module whose exports throw on every read no longer makes
  Fushicho log "module tracking failed" at error level while it looks for
  Discord's module path tracker.
- Share diagnostics also removes a webhook token followed by punctuation or
  written without `https://`, any `Bearer` token, and values of keys such as
  `authToken` or `csrf_token`.
- Share diagnostics left part of a secret in the text when it had a space or a
  quote in it, every cookie after the first in a `Cookie` header, and secrets in
  JSON that was logged as a string. They are now removed whole, and so are lists
  and objects under a secret's name, names with several words in front
  (`my_bot_token`), captcha keys, sign-in tickets, private keys and passphrases.
- Vendetta plugins: when a plugin's settings file can't be read (the loader
  didn't answer in time, or its bridge wasn't there yet), the next change no
  longer replaces the file with only that change. The plugin starts with empty
  settings that aren't saved, and turning it off and on reads the file again.
- Vendetta plugins: a setting changed and changed back while the first change
  was still being written is no longer left at the wrong value in the file.
- Vendetta plugins: a plugin that was waiting for something (a request, say)
  when it was turned off can no longer start timers afterwards, so its polling
  loop ends with it instead of running on, and twice once it is on again.
- Switching the `rejections` tweak off and on again no longer replaces
  Discord's own rejection tracker (Sentry) when that one had taken over.
- A failed read of `crashes.json` (not a missing file) no longer lets the next
  crash overwrite the earlier ones.
- Vendetta plugins: Discord message and channel links (FirstMessage and the
  like) open the channel and jump to the message inside Discord, instead of
  going to the browser; every link opened is logged with what was tried.
  The log leaves out a link's user name and password as well as its query and fragment.
- Vendetta plugins that patch `common.url.openURL` or `openDeeplink` no longer
  make every link open loop until Discord's stack runs out, and a Discord
  build whose link module is frozen no longer throws when a plugin opens a link.
- A Vendetta plugin page opened with no params (`navigation.push("VendettaCustomPage")`)
  no longer sets its header on every render, which in Discord's navigator would
  re-render the page without end.
- Vendetta plugins: each slash command run is logged (channel and result), and
  a command that fails shows a toast with the reason.
- Vendetta plugins: module lookups look through what Discord already loaded
  before loading anything early; modules that fail to load early (often iOS-only
  ones) are remembered and skipped next start, a lookup that finds nothing is
  logged once, and those early-load failures no longer show as Discord errors.

- Vendetta finders: `findByStoreName` no longer returns a module that only
  has a `getName()` when a real Flux store has that name, and
  `metro.common.i18n` is no longer some other module that happens to have a
  `Messages` object. If no store has the name, the old match is used and the
  log says so.
- Vendetta plugins that show their build (`manifest.hash`, as Dislate,
  PronounDB and Better Chat Gestures do) no longer fail when installed from a
  manifest without a hash: the installed code's SHA-256 is used.
- A Vendetta plugin with one patch that keeps failing is no longer turned off:
  Fushicho undoes that patch only (after 5 failures within a minute) and the
  plugin keeps running. It is turned off when 3 of its patches fail like that,
  or several different patches fail often within a minute. Its page and the
  log say which patch was undone. Log lines now say "patches", not "patchs".
- Vendetta plugins that find links in text (Clean URLs, Song Spotlight, Monet
  Theme) no longer take the `||` of a spoiler, a quote, a bracket or a `*`
  after a link as part of it: `HTTP_REGEX_MULTI` allows only the characters
  Vendetta's pattern allows.
- Patches: a hook added or removed while a patched function runs no longer
  affects the hooks of that call (no hook skipped or run twice), and patched
  functions no longer copy their hook lists on every call. A plugin's patches
  on short-lived objects (not Discord's modules) no longer keep those objects
  in memory while it runs.
- Vendetta plugins: a confirmation alert's extra element (`children`, which
  Message Preview uses for its preview) now shows on Discord's current alerts
  instead of being dropped. Where only Android's plain alert is available,
  the log says once that it can't be shown.
- Char Counter and other Vendetta plugins that read a text style when they
  load (such as `text-xs/semibold`) no longer fail to start on Discord 357:
  a text style or font name this Discord dropped now gives the closest one it
  has, and the log names the styles Discord has and the one used.
- Links that plugins open (for example FirstMessage's jump to the first
  message) open inside Discord instead of in the browser. Other links still
  open in the browser. A message a plugin command returns is sent with the
  fields Discord expects, and a private reply from Clyde is not sent twice.
- Restart Discord reopens Discord by itself instead of just closing it. When
  Android won't let it reopen, Discord says so and you open it again.
- Installing, updating or removing a plugin, and JavaScript tweak changes, now
  offer Reload Discord: Discord's JavaScript runs again with the change and
  the app stays open. Restart Discord is offered for native tweaks.
- noTrack no longer leaves Discord code that waits on an analytics call
  hanging, and also blocks `/beaker` and stops the metrics timer.
- Block crash reporting also stops Sentry's own start, and says "partly active"
  on Discord 357, where Discord's own method was renamed.
- Block crash reporting on Discord 357: Discord's renamed crash and breadcrumb
  senders are now found by their signature and stopped, so it is active there.
- Sentry off (JS): a module found by its path but with another shape now counts
  as missing instead of found, its export names are logged once, and Sentry
  helpers it has under their usual names are turned off.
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
