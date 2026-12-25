# Plugin library

The library is a set of plugins written for Fushicho after ones people know
from Vencord, Aliucord, Bluecord and Unbound. They live in
[`plugins/library`](../plugins/library/README.md), one file each, in a folder
per client. This page says how the app uses them, how to add one, and what is
known about the Discord parts they rely on.

- [In the app](#in-the-app)
- [Adding a plugin](#adding-a-plugin)
- [Discord parts](#discord-parts)

## In the app

**Settings > Fushicho > Plugins > Plugin library** lists the plugins by the
client they come from. When two clients have a similar plugin, both are there:
they work the way each original does.

- **A few essentials are built in.** They are part of Fushicho's core, listed
  under "Built into Fushicho" on the Plugins page, and off until you turn them
  on. Until then nothing of them runs.
- **The rest is downloaded one at a time.** Get downloads that one file; it
  starts after Reload Discord. The list itself is downloaded when you open the
  library, and twice a day at most to update what you got from it. While you have
  nothing from the library, nothing is downloaded.
- **Updates come by themselves** and run after the next reload; a message says
  which plugins. The switch for that is at the end of the library page. Each
  plugin keeps the version from before the last update: its page has **Go back**.
  The version you leave that way doesn't come by itself again.
- **What the check covers.** A downloaded file must have the size and SHA-256
  the list gives, or it is refused. That catches damaged and half-updated
  downloads. It is no protection against someone who can change this
  repository: the list and the files come from the same place.
- Like every plugin, a library plugin is **not sandboxed**.

The app reads the list and the files from this repository's `main` branch, so
the library only opens in the app while the repository is public and the
library is on `main`.

## Adding a plugin

1. Write `plugins/library/<client>/<name>.js` in the form below. The
   [plugin guide](plugins.md) explains `api`; most plugins only need
   [`api.discord`](plugins.md#apidiscord--discords-common-parts).
2. Write a test in `core/test/library/<client>.test.mjs`. `discordWorld({
   library: "<client>-<name>" })` starts the plugin in a stand-in for Discord.
3. Run `node scripts/library.mjs` in `core/`. It checks every file and writes
   `index.json` (what the app reads) and the library's README.
4. Run `npm test` in `core/`. Besides your test, `test/library/whole.test.mjs`
   starts every library plugin, gives it 4,000-character messages made to slow
   patterns down, stops it, and checks that nothing is left behind. With
   `HERMES_BIN` set it does the same in Discord's JavaScript engine.

```js
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-example",            // <client>-<file name>
  name: "Example",                  // up to 40 characters
  description: "What it does.",     // one sentence, up to 160 characters
  version: "1.0.0",                 // raise it with every change
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "Example", by: ["Ada"], differs: "What works differently here." },
  start(api) {
    const d = api.discord;
    d.onSend((message) => { message.content = message.content.replace("teh", "the"); });
  },
});
```

Rules:

- **Write it yourself.** Do what the original does, name it and its authors in
  `origin`, and copy no code: Vencord, Aliucord's plugins and Unbound are
  GPL-3.0. If something works differently, say so in `differs`.
- **No plugins that unlock what Discord sells**, such as Nitro features.
- **Plain ES2016**, as Hermes runs it: arrow functions, `const` and array
  spread are fine; classes, `async`, `?.`, `??` and object spread are not. The
  script names what doesn't fit.
- **Mind long messages.** A pattern like `/(a+)+b/` can freeze Discord on a
  message made for it.
- `api: 2` in the definition would mean "needs a newer Fushicho": older
  versions then show the plugin but don't offer to get it. Raise `LIBRARY_API`
  in `core/src/library/index.ts` when library plugins need something new from
  the core.
- `builtin.json` names the plugins built into the core. Each adds to what every
  Discord start loads, so keep it to essentials.

## Discord parts

Nothing here has been checked on a phone by this project. The names were found
by reading other mods' source in December 2026, mainly Unbound's client, whose
change log and code comments name Discord 349 to 354. When a part is missing,
the plugin logs a warning and does nothing.

**Settings › Fushicho › Logs › Discord check** shows on a phone which of these are
there, and Share diagnostics includes the result. Its list is `PARTS` in
`core/src/parts.ts`; a test fails when a library plugin or `api.discord` uses a part
or a function that isn't in it.

| Part | How it is found | Seen in |
|---|---|---|
| Messages: `sendMessage`, `editMessage`, `deleteMessage`, `sendBotMessage`, `jumpToMessage` | exports `sendMessage` + `receiveMessage` | Unbound, Vencord, nexpid's and aeongdesu's plugins |
| Reply bar | export `createPendingReply` | Unbound |
| Chat rows | function named `RowManager`, `prototype.generate` | Unbound, nexpid's and fres621's plugins |
| Row fields: `tagText`, `backgroundHighlight`, `roleColors`, `usernameColor`, `messageSnapshots` | on the row `generate` returns | Unbound |
| Message menu | `openLazy` + `hideActionSheet`, key ending in `MessageLongPressActionSheet`; or the file `modules/messages/native/long_press/LongPressMessageActionSheet.tsx` | the first in most mobile mods, the second in Unbound |
| Covered uploads | `spoiler` on the upload decides, not a name with `SPOILER_`; in a message, `flags & 8` of the attachment | Discord 357.17 |
| Uploads | `CloudUpload.prototype.upload` | Unbound, Vencord. The fallback `reactNativeCompressAndExtractData` was in none of the sources read. |
| Slash commands | export `getBuiltInCommands` | Unbound, Kettu, Revenge |
| Events | `_interceptors` + `dispatch` + `subscribe` | Kettu, Revenge, Valenced |
| Text input | `getBestActiveInputForChannelId`, `insertText` | Unbound |
| Opening a channel | `transitionToChannel` | Unbound, Vencord |
| Calls | `call` + `ring` + `stopRinging`; `selectVoiceChannel` + `selectChannel` | Unbound |
| Server settings | `updateGuildNotificationSettings`; `toggleShowAllChannels`; `joinGuild` + `waitForGuild` | Unbound (the first two also Vencord) |
| Profile status | `CustomStatusSetting` | Unbound |
| Activity pictures | `fetchAssetIds` + `getAssetIds` | Unbound, Vencord |
| Reactions | `addReaction` + `removeReaction` | Unbound, Vencord |
| Discord's API | `getAPIBaseURL` + `get` + `post`; Discord itself calls the copies in that module's `HTTP` | Unbound; the copies in Discord 357.17 |
| Loading a channel again | `fetchMessages({ channelId, limit })` next to `sendMessage` | Vencord |
| Answering with a command | `PendingReplyStore`, `getSendMessageOptionsForReply` next to `sendMessage`, the event `DELETE_PENDING_REPLY` | Vencord |
| A message made on the phone | `createBotMessage`, `receiveMessage` | Vencord; many Vendetta plugins |
| Friend requests and spam | the files `modules/people/hooks/useFriendRequestCounts.tsx`, `modules/message_request/hooks/useMessageRequestsCount.tsx`, `modules/messages/isSpam.tsx`, `modules/messages/validateJumpWithAlert.tsx` | Unbound |
| Stores | by name, such as `RelationshipStore` | all of them; `SlowmodeStore` in Unbound only; `GuildMemberCountStore` and `ActiveJoinedThreadsStore` in Vencord only, which is a desktop mod |
