# Plugin library

12 plugins written for Fushicho after ones people know from other Discord
clients. In the app: Settings > Fushicho > Plugins > Plugin library. There you
browse them by the client they come from and get the ones you want; nothing
else is downloaded.

Each one is Fushicho's own code. It does what the original does, and no code
was copied; the original's authors are named next to it and have no part in
this version. How a plugin is made, and what is known about the Discord parts
they use: [docs/plugin-library.md](../../docs/plugin-library.md).

**Built in** means it is part of the app already and only needs turning on.

> [!WARNING]
> They are tested against a stand-in for Discord, not on a phone yet. When a
> Discord version moved something a plugin needs, that plugin logs a warning
> and does nothing.

## After Vencord (11)

[Vencord](https://github.com/Vendicated/Vencord)

| Plugin | What it does | Original | Made by |
|---|---|---|---|
| [Always trust](vencord/always-trust.js) **Built in** | Opens links and downloads files without asking whether you trust them. | AlwaysTrust | zt, Trwy |
| [Clear URLs](vencord/clear-urls.js) **Built in** | Removes tracking from links you send.<br>*Different here:* The original downloads the ClearURLs rule list at each start. This one has a short list of its own that you can add to, and it cleans edits too. | ClearURLs | adryd, thororen |
| [Stay in idle calls](vencord/disable-call-idle.js) **Built in** | Discord no longer hangs up a call after a few minutes alone in it.<br>*Different here:* Being moved to a server's AFK channel is decided by Discord's servers and still happens. | DisableCallIdle | Nuckyz |
| [Message logger](vencord/message-logger.js) **Built in** | Keeps deleted messages in the chat, in red, and shows what edited ones said before.<br>*Different here:* Only messages this phone had already loaded can be kept. Deleted ones get a red background instead of red text. | MessageLogger | rushii, Ven, AutumnVN, Nickyux, Kyuuhachi |
| [No blocked messages](vencord/no-blocked-messages.js) **Built in** | Messages of people you blocked are gone, without the "blocked messages" line.<br>*Different here:* The messages are left out as they load. After you unblock someone, theirs come back when the channel is loaded again. | NoBlockedMessages | rushii, Samu, jamesbt365 |
| [No reply mention](vencord/no-reply-mention.js) **Built in** | Replies don't ping the other person unless you turn the @ on.<br>*Different here:* There is no Shift key to turn it around; tap the @ in the reply bar. | NoReplyMention | DustyAngel47, rae, pylix, outfoxxed |
| [Read all notifications](vencord/read-all-notifications.js) **Built in** | /readall marks every channel of all your servers as read.<br>*Different here:* A slash command instead of a button above the server list. Direct messages stay unread, as in the original. | ReadAllNotificationsButton | kemo |
| [Send timestamps](vencord/send-timestamps.js) **Built in** | Write a time in backticks, like `18:30`, and everyone sees it in their own time zone.<br>*Different here:* A time that is over for today means tomorrow. There is no calendar button by the message box. | SendTimestamps | Ven, Tyler, Grzesiek11 |
| [Silent message toggle](vencord/silent-message-toggle.js) **Built in** | /silent sends your next message, or all of them, without a notification.<br>*Different here:* A slash command instead of a button by the message box. It is off again after a restart. | SilentMessageToggle | Nuckyz, CatNoir |
| [Silent typing](vencord/silent-typing.js) **Built in** | Nobody sees that you are typing.<br>*Different here:* Switched with /silenttype or in its settings; there is no button by the message box. | SilentTyping | Ven, Rini, ImBanana |
| [View raw](vencord/view-raw.js) **Built in** | Shows a message as it was typed, markdown and all, and copies its raw data.<br>*Different here:* Works on messages only, not on servers, roles or profiles. | ViewRaw | KingFish, Ven, rad, ImLvna |

## After Aliucord (1)

[Aliucord](https://github.com/Aliucord/plugins)

| Plugin | What it does | Original | Made by |
|---|---|---|---|
| [Split messages](aliucord/split-messages.js) **Built in** | Sends a text that is too long for one message as several.<br>*Different here:* Cuts at the end of a line or word instead of in the middle. A text that needs more messages than you allow isn't sent at all instead of being cut off. | SplitMessages | rushii |

This file and `index.json` are made by `node core/scripts/library.mjs`.
