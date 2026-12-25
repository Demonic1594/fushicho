# Writing plugins

A Fushicho plugin is one plain JavaScript file. The loader runs it inside
Discord's JavaScript engine (Hermes) after the Fushicho core and before
Discord's own bundle. The plugin registers itself, and the core starts it once
Discord has finished booting.

This guide follows the contract in [`architecture.md`](architecture.md) §6.
Fushicho is alpha: the API may still change.

> [!CAUTION]
> Plugins are **not sandboxed**. A plugin runs inside Discord with full access
> to your account, including your login token, and can read and write
> Fushicho's files through `api.bridge`. Only install plugins you have read.

- [Quick start](#quick-start)
- [Lifecycle](#lifecycle)
- [Plugin definition](#plugin-definition)
- [API reference](#api-reference)
- [Finding Discord's modules](#finding-discords-modules)
- [Patching](#patching)
- [Storage](#storage)
- [Settings pages](#settings-pages)
- [Debugging](#debugging)
- [Rules](#rules)
- [Vendetta plugins](#vendetta-plugins)

## Quick start

```js
(function () {
  "use strict";
  if (typeof fushicho === "undefined" || !fushicho.plugins) return; // core missing

  fushicho.plugins.register({
    id: "silent-typing",
    name: "Silent typing",
    description: "Stops sending the typing indicator to others.",
    version: "0.1.0",
    authors: ["you"],

    start: function (api) {
      api.metro.waitFor(api.metro.filters.byProps("startTyping", "stopTyping"), function (typing) {
        if (typeof typing.startTyping !== "function") return api.log.warn("startTyping not found");
        api.patcher.instead(typing, "startTyping", function () {}); // never call the original
      });
    },

    stop: function () {}, // patches and waits made through `api` are undone for you
  });
})();
```

Copy the file into `files/fushicho/plugins/` in Discord's data folder and
reload Discord (Settings > Fushicho > About > Reload Discord); see [`plugins/README.md`](../plugins/README.md#installing-a-plugin).
[`plugins/template.js`](../plugins/template.js) is a commented starter.

**Language:** plain JavaScript, ES2016 syntax, no `import`/`require`, no build
step. Wrap the file in a function so its variables stay private, as above.

## Lifecycle

```
Discord starts
  └─ loader runs native.js, then the core, then every plugins/*.js (by file name)
       └─ each file calls fushicho.plugins.register(def)
  └─ Discord's bundle runs and boots
       └─ core: "Discord finished booting" → start(api) for every enabled plugin
            └─ the user turns a plugin off → stop(), then the core undoes the
               plugin's patches and pending waits
```

- `start(api)` runs once Discord has booted, never earlier. A plugin
  registered after that point starts straight away if it is enabled.
- `stop()` runs when the plugin is turned off. After it returns, the core
  undoes everything the plugin did through `api`. A plugin can be started and
  stopped many times in one session, so `start` must not assume a fresh file.
- If `start` throws, the core logs the error, undoes what the plugin did so
  far, and marks it as not running. Discord keeps working.
- **Safe mode** loads the packaged core but no plugins and no JS tweaks, so
  the user can still reach **Settings > Fushicho** and turn it off. It turns on
  by itself for one start when Discord failed to finish starting twice in a
  row (the third start is in safe mode), or when `config.json` exists but could
  not be read (that start only; nothing is saved then), or stays on while the user
  has turned it on (`safeMode` in `config.json`). `api.app.safeModeReason` is
  `"crash-loop"`, `"config-unreadable"` or `"user"`.

## Plugin definition

| Field | Type | Required | Notes |
|---|---|---|---|
| `id` | string | yes | Unique and stable. Must match `[A-Za-z0-9][A-Za-z0-9._-]{0,63}` (1 to 64 letters, digits, `.`, `_` or `-`, starting with a letter or digit); lower-case words joined by `-` are recommended. Settings and the disabled list use it. |
| `start(api)` | function | yes | Turn the feature on. |
| `name` | string | no (recommended) | Shown to the user. |
| `description` | string | no (recommended) | One sentence. |
| `version` | string | no (recommended) | `major.minor.patch`. |
| `authors` | string[] | no (recommended) | |
| `stop()` | function | no (recommended) | Reset your own state. Can be empty. |
| `settings` | object | no | Your plugin's settings page, drawn in Settings > Fushicho > Plugins > your plugin. See [Settings pages](#settings-pages). |
| `origin` | object | no | For a plugin made after one of another client: `{ client, plugin, by, differs }`. Fushicho shows it on the plugin's page. See [Plugin library](plugin-library.md). |

`register` throws a `TypeError` if `id` doesn't match the pattern, `start` is
missing, or `stop` is given but isn't a function. Registering the same `id`
twice keeps the first copy.

## API reference

`start` receives `api`, a copy of `globalThis.fushicho` scoped to your plugin.
Use `api`, not the global: only what goes through `api` is undone on stop.

### `api.log`

| Member | Description |
|---|---|
| `debug(...args)`, `info(...)`, `warn(...)`, `error(...)` | Write to logcat with a `[Fushicho:<plugin id>]` prefix. Objects are turned into JSON. |

### `api.metro` — Discord's modules

Discord's code is split into Metro modules. The core sees each module as
Discord initialises it, which for many modules is only when a screen first
needs it.

| Member | Description |
|---|---|
| `filters.byProps(...names)` | Matches an export that has all the named properties. |
| `filters.byName(name)` | Matches a function or component whose `displayName` or `name` is `name`. |
| `filters.byStoreName(name)` | Matches a Flux store by its name, for example `"UserStore"`. |
| `find(filter)` | First loaded export that matches, or `undefined`. |
| `findAll(filter)` | Every loaded export that matches. |
| `findByProps(...names)`, `findByName(name)`, `findByStoreName(name)` | Shortcuts for `find` with the filter above. |
| `findByPath(path)`, `waitForPath(path, callback)` | Find a Discord module by the source path it reports when it loads, such as `modules/user_settings/overview/native/SettingsOverviewScreen.tsx`. This survives renamed functions. `waitForPath` returns a cancel function and is cancelled when the plugin stops. |
| `waitFor(filter, callback)` | Calls `callback(export)` once with the first match: straight away if it is already loaded, otherwise when Discord loads it. Returns `cancel()`. Cancelled automatically on stop. |
| `moduleCount` | How many modules the core has seen so far. |

A filter is a function `(export) => boolean`; you can write your own. The
core also tries a module's `default` export, and ignores filters that throw.

Every module Discord loads (thousands at start) is offered to every waiting filter, so write your
own filters to say no quickly. Two optional hints on the function let Fushicho skip most modules
without calling it: `filter.needs = "propName"` (only exports that have this property) and
`filter.only = "object"` or `"function"` (only exports of this type). `byProps` does this by itself.
A `find` with `byProps`, `byName` or `byStoreName` that found nothing is not repeated for one second
unless Discord loaded another module, so calling it on every render is cheap, but `waitFor` is better.

Prefer `waitFor` over `find`: a module that is not loaded yet when your plugin
starts may load a few seconds later, or only when the user opens a screen.

If the core can't find Metro in a Discord build (for example one that uses a
Metro global prefix), it logs a warning and starts plugins anyway. Finders then
find nothing, and `waitFor` doesn't call back, until modules appear.

### `api.patcher` — changing functions

| Member | Hook signature | Effect |
|---|---|---|
| `before(object, name, hook)` | `hook(args)` | Runs before the original. Return a new array to replace the arguments; return nothing to keep them. You may also change objects inside `args`. |
| `after(object, name, hook)` | `hook(args, result)` | Runs after the original. Return a value to replace the result; return `undefined` to keep it. |
| `instead(object, name, hook)` | `hook(args, original)` | Runs in place of the original. Call `original(args)` (one array) to run it, or don't. |

Each returns `unpatch()`. Patches made through `api` are removed on stop, so
you rarely need it. Several plugins can patch the same function; removing one
patch leaves the others in place, and the original is put back when the last
one goes. A hook that throws is logged and skipped; it does not break Discord. The same failure
again is only logged at its 10th, 100th, 1000th… time.

### `api.discord` — Discord's common parts

What most plugins need, ready to use: you don't look for modules, and a change
in Discord is fixed in one place. Everything waits for the Discord part it
needs and is undone when the plugin stops. If a part is missing, that piece
logs a warning or does nothing. Which parts it uses and where they were seen:
[plugin-library.md](plugin-library.md#discord-parts). Not verified on a phone yet.

```js
start: function (api) {
  var d = api.discord;
  d.onSend(function (message) { message.content = message.content.replace("teh", "the"); });
  d.addMessageAction({ label: "Copy in capitals", icon: "CopyIcon", run: function (m) { d.copy(m.content.toUpperCase()); } });
}
```

**Messages you send**

| Member | Description |
|---|---|
| `onSend(fn(message, channelId, options), order?)` | Before a message is sent. Change `message.content`, or return `false` (not sent; the text goes back into the input as the user typed it), a list of texts (sent instead, in order), `"taken"` (you deal with it), or a promise of one of these. If `fn` fails, the message goes out as it was. Hooks of different plugins run in no fixed order. Give an `order` if you need the text as it goes out: those run after all others, the lowest first (`1` for cutting it into parts, `2` for waiting with each part). |
| `onEdit(fn(message, channelId, messageId))` | Before an edit is sent; change `message.content`. |
| `onReply(fn(reply))` | Before the reply bar opens; `false` keeps it closed. |
| `onUpload(fn(upload))` | Before a file is uploaded; change for example `upload.filename` or `upload.spoiler` (whether it arrives covered; the name alone doesn't do that). |

**Messages you see**

| Member | Description |
|---|---|
| `onRow(fn(rowMessage, message, row, data), first?)` | After Discord built a message's row. Change `rowMessage`; it is what gets drawn. Runs for every message that scrolls by, so keep it quick. Pass `true` as `first` if you replace a part that other plugins add to, such as the time: your function then runs before theirs. |
| `beforeRow(fn(data))` | Before it does. |
| `addTag(rowMessage, text, background?, color?)`, `addText(rowMessage, text, first?)`, `colorName(rowMessage, "#rrggbb")` | A label next to the name, text after (or before) the message, the name's colour. |
| `addLabel(rowMessage, word)`, `addSmallText(rowMessage, text, last?)` | A word at the end of the message, small and muted in brackets like Discord's "(edited)" (give it without the brackets: the phone draws them), and small muted lines above the message, or below it with `last`. |
| `highlight(row, background, gutter)` | Colours the whole row; takes `row`, not `rowMessage`. |
| `spoilerMedia(rowMessage)`, `revealSpoilers(rowMessage)` | Covers pictures and files; uncovers all spoilers. |
| `onTap(what, fn(event), last?)` | When a `"link"`, `"image"`, `"code"` (between backticks) or `"reply"` (the bar above an answer) in the chat is tapped, before Discord acts on it. `event` is what the phone reports: `event.data.url` for a link, `event.id` (the message) and `event.index` for a picture, `event.node.content` for code, `event.originId` (the answer) for a reply. `false`, or a promise of it, keeps the tap from Discord and from plugins asked later; `last` asks yours after the others. Library plugins that use it need `api: 3`. |
| `redraw(channelId, messageId, changes?)` | Draws a message again, at once if it is on screen. Call it when what your `onRow` does to a message changes. `changes` are put into Discord's stored message, only on this phone, so they use the names of a stored message (`d.message(...)`: `content`, `editedTimestamp`). Rows are drawn again by themselves when a plugin that changes rows starts, stops or gets another setting, and a message that gets a `MESSAGE_UPDATE` while such a plugin runs is drawn again also when its content is the same. The same goes for a plugin that patches `RowManager.prototype.generate` or `updateRows` itself through `api.patcher`. |
| `changesChat()` | Call it once in `start` if a function you `replace` changes how messages look: the open chat is then drawn again when your plugin starts, stops or gets another setting. Not needed with `onRow`. |
| `redrawChat()` | Draws every message of the open chat again. |
| `dropMessages(test(message))` | Messages Discord shouldn't show: `true` drops one. Also takes those out of the open chat, and has Discord load the channel again when your plugin stops or gets another setting. Returns a function to call when your `test` would answer differently for another reason. |

**Menu, commands, events**

| Member | Description |
|---|---|
| `addMessageAction({ label, icon, danger, show(message), run(message) })` | A row in a message's long-press menu. `label` may be a function of the message. |
| `addCommand({ name, description, options, run(args, at) })` | A slash command. An option is `{ name, description, type, required, choices }`, its type `text`, `number`, `switch`, `user`, `channel` or `role`. `at` has `channelId`, `guildId` and `channel`. Return a text to send it (as the answer, if the reply bar is open), `{ local: text }` to show it only to the user, or `{ local: text, embeds: […] }` to show cards (see `sayLocally`). `addCommand` returns a function that removes the command. |
| `on(type, fn(event))` | Listens to one of Discord's Flux events. |
| `intercept(types, fn(event))` | Before Discord handles these events; change `event`, or return `false` to drop it. |
| `dispatch(event)` | Hands Discord an event. Plugins' `intercept` functions don't see it. |
| `hold(target, method, fn(args))` | Asks before one of Discord's functions runs; `false`, or a promise of it, stops it. |
| `replace(target, method, fn(args, original))` | Runs in place of one of Discord's functions. `target` is a list of exported names (`["call", "ring"]`), a store (`"store:UserStore"`) or a source file (`"path:modules/…/X.tsx"`). What reads a store is told when your plugin starts, stops or gets another setting. |
| `onRequest(verbs, fn(request, verb))` | Before a request to Discord's API goes out, Discord's own ones too. `verbs` is a list of `get`, `post`, `put`, `patch` and `del`; `request.url` is the path. |
| `onSettings(fn())` | After one of your plugin's settings was changed, once typing has stopped. |
| `later(ms, fn)`, `every(ms, fn)` | Timers that end with the plugin. `later` returns a function that cancels it. |

**Actions**

| Member | Description |
|---|---|
| `send(channelId, text)` | Sends a message as the user, past the `onSend` functions. Resolves to `true` once Discord sent it, otherwise `false`. |
| `sayLocally(channelId, text, embeds?)` | A message only the user sees. `embeds` are cards shown in its place, in the shape of [Discord's API](https://discord.com/developers/docs/resources/message#embed-object): `{ title, url, description, color, fields, thumbnail, image, footer, … }`. The text is shown where cards can't be, and by Fushicho versions without them. A picture needs its `width` and `height`. |
| `edit(channelId, id, text)`, `remove(channelId, id)`, `jump(channelId, id)`, `openChannel(channelId)` | `false` when Discord's function isn't there, or the channel is gone (`openChannel`). |
| `insertText(channelId, text)`, `copy(text, toast?)`, `share(text, title?)`, `openUrl(url)` | |
| `confirm({ title, body, confirm, cancel, danger })` | Asks the user; resolves to `true` or `false`. |
| `fetchText(url, options?)`, `fetchJson(url, options?)` | An `https:` address. Rejects on an error status, after 15 seconds, or above 512 KiB (`options.limit`). |
| `finalUrl(url)` | Where a link leads after its redirects. The link's site is asked. |
| `http()` | Discord's own API client, or `undefined` while it isn't loaded. |

**Lookups**

| Member | Description |
|---|---|
| `me()`, `user(id)`, `channel(id)`, `guild(id)`, `member(guildId, userId)`, `roles(guildId)`, `message(channelId, id)`, `loaded(channelId)`, `channelId()`, `guildId()` | Discord's own objects, or `undefined`. `loaded` is the messages this phone has of a channel, oldest first. |
| `store(name)`, `props(...names)` | A store or module, or `undefined` while it isn't loaded. |
| `can(permission, place)` | Whether the user has a permission (its number) in a channel or server. |
| `nameOf(user)`, `idTime(id)`, `color("#rrggbb")`, `formatDate(date, pattern)`, `ids(text)` | Small helpers: display name, time in an id, a colour as rows take it, a date as text, the ids in a settings field. |
| `editText(content, fn)`, `outsideCode(text, fn)` | Changes the text of a row's content, or of a message, and leaves code alone. |

### Other members

| Member | Description |
|---|---|
| `api.onStop(fn)` | Runs `fn` when the plugin stops, for what you changed without `api`. |
| `api.storage.get(key)`, `api.storage.set(key, value)` | Your plugin's settings, see [Storage](#storage). |
| `api.settings.get(key)`, `.set(key, value)`, `.define(page)`, `.open(subPage?)` | Values and page of your settings, see [Settings pages](#settings-pages). |
| `api.ui.toast(text)` | Shows a short Android toast. |
| `api.ui.openSettings(page?)` | Opens Settings > Fushicho, or one of its pages: `"plugins"`, `"tweaks"`, `"logs"`, `"about"`, `"plugin:<id>"` or `"plugin:<id>:<sub/page>"`. Throws a `TypeError` for any other value. Returns `true` if it navigated, `false` if it could only show a fallback. |
| `api.onReady(fn)` | Runs `fn` once Discord has booted (immediately if it already has). Inside `start` it already has. |
| `api.ready` | `true` once Discord has booted. |
| `api.version` | Core version string. |
| `api.plugins` | `register`, `start(id)`, `stop(id)`, `setEnabled(id, on)`, `list()`, and `speed(id)`: the time a plugin's patches take per function, from a sample of the calls. |
| `api.tweaks` | `list()`, `setEnabled(id, on)` for the built-in tweaks. |
| `api.bridge.call(method, ...args)` | Low-level call into the loader: read, write and delete files under Fushicho's folder (including other plugins and `config.json`), change the config, reload or restart Discord. Returns a Promise. Plugins should rarely need it; prefer `storage`. |
| `api.app` | `safeMode`, `safeModeReason`, `setSafeMode(on)`, `reload()` (runs Discord's JavaScript again with Fushicho; the app stays open), `restart()` (closes Discord and has Android open it again; only native tweaks need it), and `info()`, a function that returns the loader and Discord versions and Fushicho's paths. `fushicho.app` also has `discordCheck()`: which Discord parts are there on this phone. |

## Finding Discord's modules

Discord does not publish an API for its app, and its internal names change
between versions. Ways to find a target:

1. **See what other mods patch.** Public plugins for Revenge, Bunny, Kettu and
   Vendetta (all React Native mods for the same app) show which property names
   identify a module, for example `byProps("sendMessage", "editMessage")` for
   message actions or `byStoreName("UserStore")`. Treat them as hints: check
   they still match the Discord version you have.
2. **Search what is loaded.** A throwaway debug plugin can log what matches:

   ```js
   start: function (api) {
     var hits = api.metro.findAll(api.metro.filters.byProps("startTyping"));
     hits.forEach(function (m) { api.log.info(Object.keys(m).join(", ")); });
   }
   ```

   Run it after opening the screen that uses the feature, since modules load
   lazily.
3. **Read the bundle.** Discord's JavaScript ships as Hermes bytecode. A Hermes
   bytecode decompiler can show module contents and property names. This is
   slow and the output is large; use it to confirm a guess, not to start.

Pick two or more distinctive property names so the filter matches exactly one
module, and always check that the property you patch is a function before
patching it.

## Patching

**Block a call** (the typing indicator):

```js
api.metro.waitFor(api.metro.filters.byProps("startTyping", "stopTyping"), function (typing) {
  if (typeof typing.startTyping !== "function") return;
  api.patcher.instead(typing, "startTyping", function () { return undefined; });
});
```

**Change arguments** (rewrite outgoing message text):

```js
api.metro.waitFor(api.metro.filters.byProps("sendMessage", "editMessage"), function (messages) {
  api.patcher.before(messages, "sendMessage", function (args) {
    var message = args[1];
    if (message && typeof message.content === "string") {
      message.content = message.content.replace(/\bteh\b/g, "the");
    }
  });
});
```

**Change a result:**

```js
api.patcher.after(SomeStore, "isSomething", function (args, result) {
  if (!result && shouldForce(args[0])) return true; // returning nothing keeps the original result
});
```

**Run the original conditionally:**

```js
api.patcher.instead(calls, "ring", function (args, original) {
  if (api.storage.get("ringAnyway")) return original(args);
});
```

Argument positions such as `args[1]` come from reading other mods or the
bundle; they are not documented by Discord and can change.

## Storage

`api.storage` keeps small JSON values (strings, numbers, booleans, null,
arrays, plain objects) for your plugin. They are saved in
`files/fushicho/config.json` under `plugins.settings["<your id>"]`, through the
bridge, and survive restarts.

```js
var count = api.storage.get("count") || 0;
api.storage.set("count", count + 1);
```

Store settings, not large data: the whole config file is rewritten on save.

## Settings pages

Give your plugin a `settings` object and Fushicho draws a settings page for it
in Settings > Fushicho > Plugins > your plugin, with Discord's own rows,
switches and text fields. You describe the page as data; Fushicho saves the
values in your [storage](#storage), checks the definition and shows any mistake
on the page instead of crashing.

```js
settings: {
  title: "My plugin",                       // optional, defaults to the plugin name
  description: "Shown at the top.",         // optional
  items: [
    { type: "section", title: "General" },
    { type: "switch", key: "enabled", title: "Do the thing", default: true,
      onChange: function (value, ctx) { ctx.toast(value ? "On" : "Off"); } },
    { type: "select", key: "mode", title: "Mode", default: "fast",
      options: ["fast", { label: "Careful", value: "careful", description: "Slower" }] },
    { type: "number", key: "limit", title: "Limit", min: 1, max: 10, step: 1, default: 3 },
    { type: "text", key: "prefix", title: "Prefix", placeholder: ">" },
    { type: "page", id: "advanced", title: "Advanced", items: [
      { type: "switch", key: "verbose", title: "Verbose logging" },
      { type: "page", id: "expert", title: "Expert", items: [
        { type: "switch", key: "danger", title: "Danger zone",
          visible: function (get) { return get("verbose"); } },
      ] },
    ] },
    { type: "button", title: "Clear cache", danger: true, confirm: "Clear the cache?",
      onPress: function (ctx) { ctx.set("cache", undefined); } },
    { type: "link", title: "Source code", url: "https://example.com/my-plugin" },
  ],
},
start: function (api) {
  if (api.settings.get("enabled")) { /* ... */ }
},
```

Read a value with `api.settings.get(key)`: it returns the stored value, or the
item's `default` when nothing valid is stored (wrong type, a number outside
`min`/`max`, a select value that is no longer an option). Read values when you
use them, not once in `start`, so changes apply straight away; or react in
`onChange`.

`api.settings.set(key, value)` saves a value. When your page declares `key`,
the value must fit the item (a boolean for a switch, a string for text, a
number within `min`/`max`, one of a select's option values), or `set` throws a
`TypeError` and nothing is saved; `undefined` removes the value. Keys the page
doesn't declare take any JSON value, like `api.storage.set`.

### Items

Every item has a `type`. Common optional fields: `title`, `description`
(a second line), `icon` (the name of a Discord icon asset such as
`"ShieldIcon"`; skipped if Discord doesn't have it), `visible: function (get)`
(hide the item unless it returns true; `get(key)` reads any value) and
`disabled` (`true` or `function (get)`).

| Type | Fields | Shows |
|---|---|---|
| `section` | `title`, `description` | Starts a new group of rows. |
| `switch` | `key`, `default` (boolean), `onChange` | A row with a switch. |
| `text` | `key`, `default` (string), `placeholder`, `multiline`, `secure`, `maxLength`, `onChange` | A text field. Saved as you type. |
| `number` | `key`, `default`, `min`, `max`, `step`, `onChange` | A row with − and + buttons, kept between `min` and `max`. |
| `select` | `key`, `options`, `default`, `onChange` | A list of choices; pick one. `options` are strings, or `{ label, value, description }` with a string, number or boolean `value`. `default` is the first option if left out. |
| `button` | `onPress(ctx)`, `confirm`, `danger` | A row you tap. With `confirm`, the user is asked first. |
| `info` | `text` | A line of text. |
| `link` | `url` (`https://` or `http://`) | A row that opens the link in the browser when tapped. |
| `page` | `id`, `items` (or `page: { title, description, items }`) | A row that opens a sub page. Sub pages can hold pages too, up to 16 levels. |
| `custom` | `render(React, RN, ctx)` | Your own React element. `render` is called as a component, so it may use hooks, and its state survives redraws. Drawn inside an error boundary: if it throws, only it is replaced by an error line. Don't call `ctx.set` or `ctx.refresh` while rendering: the value is saved but the page isn't redrawn (a warning is logged). |

Value items (`switch`, `text`, `number`, `select`) need a `key`, the storage
key the value is saved under (1 to 64 characters, no spaces). Keys must be
unique across all pages of your plugin; page `id`s must be unique on their
page (letters, digits, `.`, `_`, `-`).

`onChange(value, ctx)` and `onPress(ctx)` get a `ctx`:

| Member | Description |
|---|---|
| `ctx.get(key)`, `ctx.set(key, value)` | Read and write any of your values. `set` redraws the page. Like `api.settings.set`, it throws a `TypeError` when the page declares `key` and the value doesn't fit the item. |
| `ctx.open(id?)` | Opens a sub page of the current page (`"a/b"` for deeper ones). |
| `ctx.refresh()` | Redraws the page. |
| `ctx.toast(text)` | Shows a toast. |
| `ctx.pluginId`, `ctx.storage` | Your id, and your raw storage. |

Errors thrown in callbacks are logged and shown as a toast; Discord keeps
running.

### Mistakes in a definition

Fushicho checks the whole definition the first time it is used (the page
opens or a value is read) and remembers the result for that object: change the
page later by passing a new object to `api.settings.define`, not by changing
the old one. An item it can't use
(a missing `key`, a duplicate key, a `default` of the wrong type, a bad `url`)
is left out, and the page shows a "Problems in this plugin's settings" group
listing each one with where it is, for example `Advanced > item 1: switch
needs a key ...`. The same problems are written to the log. The rest of the
page still works.

### Changing the page at run time

`api.settings.define(page)` replaces the page while your plugin runs (it goes
back to the definition's `settings` when it stops) and returns the list of
problems found, empty when the page is fine. Called through the `api` of a run
that has stopped, it changes nothing. Use it for pages that depend on
what your plugin found, for example a list of servers.

`api.settings.open(subPage?)` opens your plugin's page, or a sub page by its
path of `id`s (`"advanced/expert"`), the same as
`api.ui.openSettings("plugin:<id>:advanced/expert")`.

The plugin page also shows your plugin's name, version, authors and
description, an Enabled switch, its status (running, failed with the error, or
disabled), Restart plugin and, under Actions, Reset settings, which removes the
values of every key your page declares.

## Debugging

The core writes logs through React Native's logger, which appears in logcat
under the `ReactNativeJS` tag. With USB debugging on:

```sh
adb logcat -s ReactNativeJS:V | grep Fushicho      # core and plugin logs
adb logcat | grep -i fushicho                      # also the loader's own logs
```

Tips:

- Log what you found before patching (`api.log.info(Object.keys(mod))`).
- A plugin that throws in `start` shows up in `fushicho.plugins.list()` with
  `running: false` and an `error` message.
- An async error nobody catches (a rejected promise without `.catch`) is
  logged as `unhandled promise rejection in plugin <name> (<file>)` with its
  stack, by the `rejections` tweak. A plugin that produces 20 of them within
  10 seconds is logged once as flooding and then only counted.
- If Discord fails to finish starting twice in a row, the third start is in
  safe mode, with plugins off for that start. Fix or remove the plugin file
  before Discord starts normally again.
- Reload Discord after replacing a plugin file (Settings > Fushicho > About >
  Reload Discord, or `fushicho.app.reload()` in the console). A reload runs
  Discord's JavaScript again with the plugin files as they are now; the app
  stays open. Only native tweaks need **Restart Discord**, which closes Discord
  and has Android open it again.

## Rules

1. **Never crash Discord.** Check that every module and property exists before
   you use it, keep hooks small, and let a missing module mean "do nothing".
2. **Undo everything on stop.** Make every patch and wait through `api` so the
   core can undo it. If you change anything else (a value you set on an
   object), undo it yourself in `stop()` or with `api.onStop`. For timers use
   `api.discord.later` and `every`.
3. **Use only `api`.** Not the global `fushicho`, and no other mod's globals.
4. **Expect lazy modules.** Use `waitFor`, not a one-off `find` in `start`.
5. **Stay small and fast.** Hooks on hot paths (message rendering, typing) run
   very often. No network requests or heavy work in them.
6. **Respect people.** Don't build plugins that collect other users' data,
   automate your account (self-bots) or spam. Client mods already break
   Discord's Terms of Service; don't make it worse for anyone else.

## Vendetta plugins

Fushicho can also run plugins written for Vendetta and the mods that grew from
it (Bunny, Revenge, Kettu). They come as a folder on the web with a
`manifest.json` and the plugin's code (`index.js`), the format those mods
install from.

**Status: untested on a phone.** This layer has only been run in Fushicho's
test harness, with Fushicho's own fixture plugins and fake modules. No
published Vendetta plugin has been run with it on a device, and whether
Discord 357's Hermes compiles plugin code at install time (see Safety model)
is not confirmed. Expect plugins that fail to start; their error shows on their
page and Discord keeps running.

### Adding one

1. Open Discord's **Settings > Fushicho > Plugins** and tap
   **Add Vendetta plugin**.
2. Paste the plugin's URL: the folder, or its `manifest.json` or `index.js`.
   It must start with `https://`.
3. Tap **Check plugin**. Fushicho downloads the manifest and the code and shows
   the plugin's name, authors, description, where it comes from and how big it
   is, with a warning that a plugin runs with your Discord account. Under
   **What the code uses** it lists what a search of the code's text found, one
   line each: reading the login token (`getToken`, `AuthenticationStore`), its
   own network requests (`fetch`, `XMLHttpRequest`, `WebSocket`), servers given
   as a plain IP address and the web hosts the code names (up to 8 of each; an
   address says when it is the phone itself or a local network), Android native
   modules (`NativeModules`,
   `TurboModuleRegistry`, the file manager module), code built at run time
   (`eval`, `new Function`) and Fushicho itself (`fushicho`, whose calls can add
   plugins without asking). The code is never run for this, so hidden or
   obfuscated code doesn't show: the list says what was found, never that a
   plugin is safe. Nothing is installed yet.
4. Tap **Install**, then **Reload Discord**. Discord's JavaScript runs again
   with the plugin (the app stays open), and the plugin shows in the Plugins
   list with a **Vendetta plugin** label.
   Install downloads the plugin once more and writes it only if the code is
   exactly what you were shown; if it changed in between, check it again.

**Browse plugins**, below Add Vendetta plugin, finds one without a link: it shows
the public list at [plugins-list.pages.dev](https://plugins-list.pages.dev/)
with a search over names, descriptions and authors. Tapping a plugin opens the
same preview as step 3. The list is kept by its own maintainers, not by
Fushicho. Plugins it marks as broken are left out, and its note about a problem
is shown with the plugin; "working" there means in other mods, not that it was
tried in Fushicho. The list is downloaded when you open the page, once until the
next reload (from its copy on GitHub when the site doesn't answer), and never
otherwise.

From a script or the console the same steps are
`fushicho.plugins.installVendetta(url)`, `checkVendetta(url)` (checks only),
`listVendetta()`, `checkVendettaUpdate(id)`, `updateVendetta(id)` and
`uninstallVendetta(id)`. All of them return promises.

### Updates and removing

A Vendetta plugin's page in the Plugins list shows where it came from and the
installed version, with **Check for update**, **Update** and **Uninstall**.

- **Fushicho never updates a plugin by itself.** Check for update downloads the
  plugin again and compares it with what is installed; it changes nothing.
  When the code changed, an **Update to …** row shows the old and new version
  and size. Only a tap on it (and on the confirmation, which lists what the new
  code uses) writes the new code, and
  it runs after a reload. What is written is the code that check downloaded;
  if a later check found different code, the update you looked at is refused.
- **Check all for updates**, on the Plugins page, does that check for every
  Vendetta plugin and names the ones with an update and the ones it couldn't
  check. It installs nothing either: open a plugin to update it.
- **Uninstall** stops the plugin, then deletes its file and its saved settings
  (`vendetta/storage/<name>.json`, and the `.corrupt` copy kept if that file
  was ever damaged), and nothing else. A storage change still waiting to be
  saved is dropped. Deleting a `vd-*.js` file in the manager app removes the
  plugin but leaves its storage file.
- **Load modules for Vendetta plugins** (on the Plugins page once one is
  installed, on by default) lets their finders start Discord modules that
  haven't started yet, as Vendetta does. Turn it off if Discord misbehaves with
  a Vendetta plugin on; their finders then only see modules Discord has
  started, and some plugins find less.
- Turning a plugin off, restarting it and its errors work like any other
  plugin's. How Fushicho handles a plugin that fails is below.

### When a Vendetta plugin fails

A broken or badly written Vendetta plugin must not take Discord down or leave
things behind. Fushicho contains it like this, and always says which plugin
failed and why: on the plugin's page (**Failed: …** and a **This session**
row) and in `logs/loader.log`.

- **A patch callback that throws.** Discord's call goes on as if the patch
  weren't there: a failing `before` lets the call run with the arguments as
  they were before it ran, a failing `after` keeps the result, a failing
  `instead` runs Discord's own function (or, if the callback already called
  it, uses that result; it never runs twice). The first failure of each patch
  is logged with the plugin's name; the others are only counted (the plugin's
  row shows "N hook errors"). An error thrown by Discord's own function still
  reaches its caller, and a thrown promise (React's Suspense) is not a failure.
  This also covers a patched component's render: the component draws what
  Discord would have drawn. Plugin settings pages render inside an error
  boundary that shows the error in place of the page.
- **A patch that keeps failing.** When one patch's callback fails **5 times
  within 60 seconds**, Fushicho undoes that patch only: Discord's own code runs
  there from then on, and the plugin and its other patches keep running. The
  log says which patch ("its after callback on add failed 5 times …; Fushicho
  undid that patch"), and the plugin's **This session** row lists it ("Undid 1
  patch that kept failing (…)").
- **Too many failures.** Fushicho stops the plugin, turns it off and shows
  "Turned off: …" with the reason and the last error when **3 of its patches**
  have been undone this way, when **3 or more different patches** fail **5
  times or more within 60 seconds** between them, or when its timers, Flux
  handlers, commands and alert buttons fail **5 times within 60 seconds**. Turn it on to try
  again. Failures spread out over a longer time only count.
- **Starting.** If the plugin's code throws at its top level, or `onLoad`
  throws or its promise rejects, the start fails: `onUnload` is called,
  everything the plugin set up is undone (patches, commands, settings page,
  Flux subscriptions, timers, replaced globals) and the error shows on its
  page. An `onLoad` that hasn't finished after **15 seconds** stops being
  waited for (the plugin keeps running; Discord's "booted fine" signal isn't
  held back longer); if it rejects later, the plugin is stopped with the
  reason on its page. Plugins' code runs one plugin at a time.
- **Stopping.** If `onUnload` throws (or rejects), the same cleanup still
  happens and its page says "its onUnload failed (Fushicho undid its patches
  anyway)".
- **What gets cleaned up.** Besides patches and commands: Flux subscriptions
  and interceptors the plugin's code added (followed on Discord's real
  dispatcher, so patches other plugins put on `FluxDispatcher`'s methods
  still reach Discord's object; a subscription a Discord module makes while a
  finder loads it is not the plugin's), timers it started with `setTimeout`
  and `setInterval` (for plugins installed or updated with this version:
  their file hands the plugin its own timer functions; a timer that throws is
  contained), and globals it replaced while its code first ran (put back if
  they still hold its value; globals it added are left, other plugins may use
  them). The log line when it stops says what was undone. A timer its code
  asks for after that (say, a polling loop that was waiting for a request) is
  not started. Assets a plugin registers with Discord can't be taken back.
- **Crash loops.** Before a plugin's code runs, Fushicho writes down that it
  is starting (`vendetta/start-guard.json`) and waits until that is saved.
  If Discord's process ends while the plugin is starting, or within **8
  seconds** after, the next start skips it, turns it off and shows "Turned
  off after a crash: Discord closed while … was starting" on its page and in
  `loader.log`, until you turn it on again. When several plugins had just
  finished starting, each gets a strike instead, and two such crashes in a row
  turn them off. Closing Discord yourself in those few seconds counts too;
  turning the plugin back on is enough, also in that same session. This works next to the loader's own
  crash-loop protection (safe mode after three failed starts).
- **Health.** Each start logs "vendetta plugin X started in N ms (P patches, …
  finds, …)", each stop "X stopped after N s; Fushicho undid what it left:
  …", and when Discord has booted one line lists every Vendetta plugin
  (running, start time, patches, errors, failing patches undone). The
  plugin's page shows the same as **This session**.

### What works

Each plugin gets its own `vendetta` object, with the same names and shapes as
Vendetta's, written for Fushicho:

| Part | State |
|---|---|
| `metro`: `find`, `findAll`, `findByProps`, `findByName`, `findByDisplayName`, `findByTypeName`, `findByStoreName`, their `All` and `Lazy` forms, `filters`, `modules` | Works. While a Vendetta plugin is starting or running (and the switch above is on), finders run modules that haven't run yet, skip a module that throws (and never try it again), return the first match by module id and look in a default export first. `findByStoreName` (and `filters.byStoreName`) takes only a Flux store: `getName()` must give the name and the module must have the `_dispatchToken` Discord's stores have, so another module with a `getName()` isn't picked. If no store has the name, `findByStoreName` uses a module whose `getName()` gives it and logs that once. Results are cached per Discord version, JavaScript bundle (so an over-the-air update of Discord's JavaScript starts the cache anew) and module count in `vendetta/metro-cache.json`, so later starts initialise only the modules a plugin needs; `find` with your own function can't be cached and always searches, so prefer `findByProps` and the other named finders. `loader.log` says per start how many finds came from the cache and how long they took. At other times, and never for Fushicho's own plugins and tweaks, they only look at modules Discord has started. |
| `metro.common`: `React`, `ReactNative`, `FluxDispatcher`, `Flux`, `constants`, `channels`, `i18n`, `url`, `toasts`, `stylesheet`, `clipboard`, `assets`, `invites`, `commands`, `navigation`, `navigationStack`, `NavigationNative`, `moment`, `chroma`, `lodash`, `util` | Looked up by shape when first used. `i18n` and `url` have small stand-ins when Discord's module isn't found: without Discord's link handler, `url.openDeeplink`/`openURL` open Discord message and channel links (`discord.com/channels/…`, also `discordapp.com`, `ptb.` and `canary.`) inside Discord and only other links in the browser. `constants.Fonts` fills in a missing font name like the text styles below. |
| `patcher`: `before`, `after`, `instead` | Works, with Vendetta's argument order (`name, object, callback, oneTime`). Undone when the plugin stops. A patch added while the patched function runs takes part from its next call; one removed while it runs is not called again in that call. A patch on a short-lived object (not one of Discord's modules) doesn't keep that object in memory. A callback that throws falls back to Discord's own behaviour (see When a Vendetta plugin fails). |
| Changes to messages in the open chat | Shown at once, where other mods show them after the channel is opened again. While a plugin patches chat rows (`generate` on `RowManager`'s prototype, `updateRows`, `createMessageContent`), the open chat is drawn again when that patch comes or goes and when the user changes something in the plugin's `storage` (at most every 2 seconds), and a message that gets a `MESSAGE_UPDATE` is drawn again also when its content is the same, as message loggers do it. What a plugin writes into its storage while it handles an event or draws a row redraws nothing. |
| `storage`: `createProxy`, `useProxy`, `createStorage`, `wrapSync`, `awaitSyncWrapper`, `createMMKVBackend`, `createFileBackend`, `purgeStorage` | Works. Backends are JSON files under `vendetta/`. A change is saved once changes stop for a moment, and at once when Discord goes to the background (also in a storage a plugin made itself). A save that failed is tried again then, and with the next change. `createMMKVBackend` with a plugin's id (its URL, ending in `/`) reads and writes that plugin's own storage, as in Vendetta, so sync plugins can copy settings. If a file can't be read, the storage starts empty and is not saved, so the file isn't overwritten; the log says so, and turning the plugin off and on reads it again. |
| `plugin`: `id` (the source URL), `manifest`, `storage` | Works. `storage` is saved in `vendetta/storage/<name>.json`. `manifest.hash` (also in `plugins.plugins`) is the manifest's own, or the SHA-256 of the installed code when the manifest has none, so a plugin's "Build: …" line or update check works. It is the plugin's own copy: one that changes its name there keeps its installed name in Fushicho. |
| Text styles: a module found with `TextStyleSheet` | A variant this Discord dropped (for example `text-xs/semibold`) gives the closest one of the same size, or a plain style of that size, so a plugin that reads it when it loads still starts. The log says once which variants Discord has and which one was used. |
| `ui`: `components` (`Forms`, `General`, `Search`, `ErrorBoundary`, `Codeblock`, `Alert`, `Button`, `HelpMessage`, `SafeAreaView`, `Summary`, and Discord's newer parts by name: `TableRow`, `TableRowGroup`, `Stack`, `TextInput`, `ActionSheet`, `AlertModal` and others) | Works. `Forms` is Discord's when it has one; any form part it lacks (`FormCardSection`, `FormCTAButton`, `FormSelect`, `FormSliderRow`, `FormSwitchRow` and the rest) is drawn by Fushicho. Without Discord's `Forms`, Fushicho's rows also have `FormRow.Icon`, `FormRow.Arrow`, `FormRow.Radio`, `FormRow.Checkbox` and `FormRow.TrailingText`. `Button` keeps `Sizes`, `Colors` and `Looks`. |
| `ui.assets`: `getAssetIDByName`, `getAssetByName`, `getAssetByID`, `find`, `all` | Works; an asset has its `id`. An icon whose asset module Discord hasn't loaded yet is still found: Fushicho loads Discord's asset modules (only those) one by one until the name shows up, and remembers in `vendetta/metro-cache.json` which module it was, so later starts load just that one. A name that doesn't exist in this Discord is remembered too and gives `undefined` without a search; `loader.log` lists those names in one line per start. Like the finders, this loading happens only while a Vendetta plugin runs and the switch above is on. |
| `ui.toasts.showToast`, `metro.common.toasts` | Works with both the old `open({ content, source })` form and Discord's newer `open(key, { text, icon })` form, whichever the plugin uses; falls back to an Android toast. |
| `ui.alerts`: `showConfirmationAlert`, `showCustomAlert`, `showInputAlert` | Works on Discord's current alerts (`openAlert` with `AlertModal`) and on the older alert module; without either, a confirmation uses React Native's alert. A confirmation's `children` (an element some plugins pass, such as a message preview) shows under the text, as `extraContent` on Discord's current alerts; React Native's alert shows text only, and the log says once that the rest was left out. `showInputAlert` shows a text field; a rejected `onConfirm` keeps the alert open with the error. |
| `ui.semanticColors`, `ui.rawColors` | Discord's colours. A colour name Discord renamed (for example `TEXT_NORMAL`, `HEADER_PRIMARY`, `BACKGROUND_PRIMARY`) gives the closest current one; the log says which. |
| `utils`: `findInTree`, `findInReactTree`, `safeFetch`, `unfreeze`, `without`; `constants` (URL patterns, `ESCAPE_REGEX`, `PROXY_PREFIX`, `BUNNY_PROXY_PREFIX`, `GITHUB`, `DISCORD_SERVER`) | Works. `HTTP_REGEX` and `HTTP_REGEX_MULTI` take, after the host, only letters, digits and `-()@:%_+.~#?&/=`, as Vendetta's do: a link inside `\|\|spoilers\|\|`, `<no embed>`, quotes or `[brackets]` is found without them. |
| `metro.common.i18n` | Discord's old i18n module when it has one (a module with `Messages` and `getLocale`; another module that only has a `Messages` object isn't taken for it); otherwise `Messages.KEY` is read from Discord's newer intl messages, and an unknown key reads as the key itself (never throws). `getLocale()` gives Discord's locale. |
| `metro.findByProps` for names Discord renamed | `ActionSheetTitleHeader` and the other old action sheet names give Discord's current action sheet parts under the old names; `KeyboardAwareScrollView` gives the module that has it with its keyboard helpers. `findByName("create")` gives the store maker plugins mean by it. |
| The message menu | Plugins add rows to it as in other mods (`openLazy`, `MessageLongPressActionSheet`). One that still looks for the old list of `ButtonRow`s with `findInReactTree` gets a list of today's rows. |
| `commands.registerCommand` | Works for simple commands added to Discord's built-in list; removed on stop. A returned `{ content }` is sent as a message in that channel; a private reply made with Discord's `sendBotMessage` is not sent again. When Discord's command list can't be found, the log says so and the rest of the plugin still runs. |
| The global `bunny` (also `window.bunny`): `metro` (the finders above, `findByFilePath`, `findByFilePathLazy`, `factories.createFilterDefinition`, `factories.createSimpleFilter`, `lazy.createLazyModule`, `common.components`), `api.patcher` (with `.await`), `api.react.jsx.onJsxCreate` and `deleteJsxCreate`, `api.commands`, `api.assets`, `ui`, `utils` (with `lazy.proxyLazy` and `lazy.lazyDestructure`) | Works: the parts of Bunny's library that published plugins use, on top of Fushicho's own. Read it while your code runs (at the top, in `onLoad` or in a patch), so your patches are undone when the plugin stops. `fonts` and `themes` are there but empty, and `selectTheme` says themes aren't supported. Any other member is `undefined`, and the log names it once. |
| `logger`, `debug.getDebugInfo`, `loader.identity`, `version` | Works (`loader.identity.type` is `"fushicho"`). `getDebugInfo()` has the fields plugins read: `vendetta`, `discord`, `react`, `hermes`, `os` and `device`. |
| `settings`, `loader.config` | Have Vendetta's defaults (`debuggerUrl`, `developerSettings`, `safeMode`, `customLoadUrl` and so on). Changes last until Discord restarts and change nothing in Fushicho; the log says so once. |
| `window.__vendetta_loader`, `window.__vendetta_theme`, `window.__vendetta_syscolors` | Set once a Vendetta plugin starts, and only when nothing else has set them. `__vendetta_syscolors` (Android's system colours, for Material You themes) exists only when Fushicho's loader passes them. `__vendetta_theme` is `null`. |
| `settings` export of a plugin | Shown on the plugin's page in Fushicho's settings, inside an error boundary. |
| Pages a plugin opens: `navigation.push("VendettaCustomPage", { title, render })` (or `navigate`) | Works. Fushicho adds a hidden `VendettaCustomPage` route next to its own settings pages (no row shows it): the page is the plugin's `render` component inside Fushicho's error boundary, and the other params (`title`, `headerRight` and the like) go to the header. `noErrorBoundary` is ignored: the page always gets the boundary. If Discord's navigator doesn't take that route, a page opened from the plugin's settings page shows inside that settings page instead, with a Back row (the phone's back button works too). Only the `NavigationNative` from `vendetta.metro.common` knows this fallback. `loader.log` says which way pages open. |
| `plugins.startPlugin`, `stopPlugin`, `getSettings`, `plugins` | Work on installed Vendetta plugins. `plugins.plugins` is a read-only map of installed Vendetta plugins (source URL to `{ id, manifest, enabled, update, js }`; `js` is empty) whose storage emitter (`Symbol.for("vendetta.storage.emitter")`) sends `SET` when a plugin is turned on or off (also from Fushicho's settings, or by Fushicho after failures) and `DEL` when it is removed. Writing to it changes nothing; the log says so. |
| `themes.themes` | An empty read-only map. Fushicho shows Vendetta themes ([themes.md](themes.md)), but doesn't list them here. |
| `plugins.installPlugin(source, enabled)`, `fetchPlugin(source)`, `removePlugin(source)` | Fushicho asks the user first, in a dialog that names the plugin that asks and shows what the Add Vendetta plugin page shows: name, authors, source, size, what the code uses and the warning. The call resolves once it is done, and rejects when the user says no or closes the dialog. A new plugin is in `plugins.plugins` at once but **starts after a reload** (Vendetta starts it right away). `fetchPlugin` updates an installed plugin (nothing is asked when it is up to date) or adds a new one switched off. One question at a time; after three refusals in a row a plugin isn't heard until Discord restarts. |
| `themes.installTheme` and the other theme actions; `debug.connectToDebugger` | Not supported: they reject or throw with a message that says so. |

What each fallback chose is written to the log once, with a line that starts
`vendetta:`. The checks above run against Fushicho's own test modules; Discord
357's own module names are not verified on a device yet, so a fallback may be
used where Discord's module would have been found.

Plugins that reach into a particular mod's internals (its settings screens, its
theme or font engine, parts of `bunny` not listed above) won't work, and a
plugin that needs a Discord module that moved in your Discord version fails like
it would in any mod. Its error shows on its page, and in the log with the
plugin's own call stack; Discord keeps running.

### Safety model

- **A Vendetta plugin is not sandboxed**, like any Fushicho plugin: it can read
  your messages and your login token and act as you. Install only plugins from
  people you trust; the confirmation screen says so before every install and
  update.
- Only `https://` URLs on a named host (not an IP address) are accepted,
  without a user name, query, `#`, backslash or encoded `.`/`/` in the path,
  and a redirect away from `https://` is refused. The manifest is limited to
  64 KiB and the code to 2 MiB (a download that announces a bigger size is
  refused before it is read), and a download that takes over a minute is given
  up.
- When the manifest has a `hash`, the downloaded code must match it.
  Fushicho also compiles the code, without running it, inside the function it
  is wrapped in, so code that would break out of that function (and run when
  the file loads, even with the plugin turned off) is refused. That check
  needs an engine that compiles a function body on its own: when this Discord
  can't compile code at run time, or compiles bodies loosely, the install
  screen says the check couldn't be done. Uninstall, rather than turn off, a
  plugin you stop trusting.
- The plugin is saved as an ordinary file in `plugins/` (`vd-<name>-<id>.js`),
  with its source URL, manifest and the SHA-256 of its code. That hash is what
  Check for update compares with. Nothing is downloaded at start-up: what runs
  is always the code you installed or updated with a tap.
- A plugin that asks to install, update or remove plugins (a plugin browser, a
  sync plugin) gets a dialog that you answer, never a silent install. That is
  for honest plugins: one that wants to do harm already runs as you (above) and
  doesn't have to ask.
- Safe mode turns Vendetta plugins off with the others: their files aren't
  even loaded.
- Crash-loop protection counts Vendetta plugins too: Fushicho tells the loader
  that Discord started fine only once every Vendetta plugin finished starting
  (or after 20 s more), so a start they crash counts. A plugin Discord didn't
  survive is also turned off by itself at the next start (see When a Vendetta
  plugin fails).
