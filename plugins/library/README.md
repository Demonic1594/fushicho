# Plugin library

84 plugins written for Fushicho after ones people know from other Discord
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

## After Vencord (35)

[Vencord](https://github.com/Vendicated/Vencord)

| Plugin | What it does | Original | Made by |
|---|---|---|---|
| [Always trust](vencord/always-trust.js) **Built in** | Opens links and downloads files without asking whether you trust them. | AlwaysTrust | zt, Trwy |
| [Anonymise file names](vencord/anonymise-file-names.js) | Files you send get a random name, so the real one tells nobody anything.<br>*Different here:* On or off for all files; there is no button on each file. Only the name changes, not what is saved inside the file. | AnonymiseFileNames | fawn |
| [Blur NSFW](vencord/blur-nsfw.js) | Covers pictures in age-restricted channels until you tap them.<br>*Different here:* Uses Discord's spoiler cover instead of a blur. | BlurNSFW | Ven |
| [Clear URLs](vencord/clear-urls.js) **Built in** | Removes tracking from links you send.<br>*Different here:* The original downloads the ClearURLs rule list at each start. This one has a short list of its own that you can add to, and it cleans edits too. | ClearURLs | adryd, thororen |
| [Copy user URLs](vencord/copy-user-urls.js) | Copies the link to someone's profile from their message's menu.<br>*Different here:* In the menu of messages instead of that of people. | CopyUserURLs | castdrian |
| [Custom commands](vencord/custom-commands.js) | Make your own slash commands that send a text you saved.<br>*Different here:* Create, list and delete are choices of /tags instead of sub-commands. | CustomCommands | Ven, Luna |
| [Stay in idle calls](vencord/disable-call-idle.js) **Built in** | Discord no longer hangs up a call after a few minutes alone in it.<br>*Different here:* Being moved to a server's AFK channel is decided by Discord's servers and still happens. | DisableCallIdle | Nuckyz |
| [Don't round my timestamps](vencord/dont-round-my-timestamps.js) | 7.6 years ago shows as 7 years, not 8. | DontRoundMyTimestamps | Lexi |
| [Friend invites](vencord/friend-invites.js) | /friendinvite makes a link that adds you as a friend, lists yours, or revokes them all.<br>*Different here:* One command with three choices instead of three commands. | FriendInvites | afn, Dziurwa |
| [Hide media](vencord/hide-media.js) | Hides the pictures, videos and embeds of a message you pick.<br>*Different here:* A row in the long-press menu instead of a button on the message. | HideMedia | Ven, c0nnorgg |
| [I love spam](vencord/i-love-spam.js) | Shows messages Discord hides because it takes the sender for a spammer. | iLoveSpam | botato, Nyako |
| [Image link](vencord/image-link.js) | Keeps the link visible when a message is only a link to a picture. | ImageLink | Kyuuhachi, Sqaaakoi |
| [IRC colors](vencord/irc-colors.js) | Gives everyone a name colour of their own, always the same.<br>*Different here:* Colours names in the chat, not in the member list. | IrcColors | Grzesiek11, jamesbt365 |
| [Message latency](vencord/message-latency.js) | Marks messages that took a while to reach Discord.<br>*Different here:* Text after the time instead of an icon, and it doesn't point out old Discord apps. | MessageLatency | arHSM |
| [Message logger](vencord/message-logger.js) **Built in** | Keeps deleted messages in the chat, in red, and shows what edited ones said before.<br>*Different here:* Only messages this phone had already loaded can be kept. Deleted ones get a red background instead of red text. | MessageLogger | rushii, Ven, AutumnVN, Nickyux, Kyuuhachi |
| [No blocked messages](vencord/no-blocked-messages.js) **Built in** | Messages of people you blocked are gone, without the "blocked messages" line.<br>*Different here:* The messages are left out as they load. After you unblock someone, theirs come back when the channel is loaded again. | NoBlockedMessages | rushii, Samu, jamesbt365 |
| [No pending count](vencord/no-pending-count.js) | Removes the badges for friend requests and message requests.<br>*Different here:* Without the Nitro offers badge, which was not found on Android. | NoPendingCount | amia |
| [No reply mention](vencord/no-reply-mention.js) **Built in** | Replies don't ping the other person unless you turn the @ on.<br>*Different here:* There is no Shift key to turn it around; tap the @ in the reply bar. | NoReplyMention | DustyAngel47, rae, pylix, outfoxxed |
| [No unblock to jump](vencord/no-unblock-to-jump.js) | Jump to messages of people you blocked without unblocking them first. | NoUnblockToJump | Rini |
| [Preview message](vencord/preview-message.js) | /preview shows how a message will look before you send it.<br>*Different here:* A slash command instead of a button by the message box, and text only, without attachments. | PreviewMessage | Aria |
| [Read all notifications](vencord/read-all-notifications.js) **Built in** | /readall marks every channel of all your servers as read.<br>*Different here:* A slash command instead of a button above the server list. Direct messages stay unread, as in the original. | ReadAllNotificationsButton | kemo |
| [Reply timestamp](vencord/reply-timestamp.js) | Shows when the message above a reply was sent. | ReplyTimestamp | Kyuuhachi |
| [Reveal all spoilers](vencord/reveal-all-spoilers.js) | Uncovers every spoiler in a message at once, from its menu.<br>*Different here:* A row in the long-press menu instead of a click with Ctrl held. | RevealAllSpoilers | whqwert |
| [Reverse image search](vencord/reverse-image-search.js) | Looks a picture in a message up on an image search site.<br>*Different here:* Takes the first picture of the message, and the site you chose in the settings. | ReverseImageSearch | Ven, Nuckyz |
| [Send timestamps](vencord/send-timestamps.js) **Built in** | Write a time in backticks, like `18:30`, and everyone sees it in their own time zone.<br>*Different here:* A time that is over for today means tomorrow. There is no calendar button by the message box. | SendTimestamps | Ven, Tyler, Grzesiek11 |
| [Server info](vencord/server-info.js) | /serverinfo tells who owns this server, how old it is, and how many members, channels and roles it has.<br>*Different here:* A slash command that answers in the chat, only to you, instead of a window. It doesn't list friends and blocked people in the server. | ServerInfo | Ven, Nuckyz |
| [Show me your name](vencord/show-me-your-name.js) | Shows people's usernames next to their nicknames in the chat. | ShowMeYourName | Rini, TheKodeToad, rae |
| [Silent message toggle](vencord/silent-message-toggle.js) **Built in** | /silent sends your next message, or all of them, without a notification.<br>*Different here:* A slash command instead of a button by the message box. It is off again after a restart. | SilentMessageToggle | Nuckyz, CatNoir |
| [Silent typing](vencord/silent-typing.js) **Built in** | Nobody sees that you are typing.<br>*Different here:* Switched with /silenttype or in its settings; there is no button by the message box. | SilentTyping | Ven, Rini, ImBanana |
| [Spotify share commands](vencord/spotify-share-commands.js) | /track, /album and /artist send a link to what you listen to on Spotify. | SpotifyShareCommands | katlyn |
| [Text replace](vencord/text-replace.js) | Replaces words in the messages you send, by rules you write.<br>*Different here:* Rules are lines of text instead of a form, and there is no "only if it includes" field: use a pattern for that. | TextReplace | AutumnVN, TheKodeToad |
| [Translate](vencord/translate.js) | Shows a message's translation under it, and can translate what you send.<br>*Different here:* Google only, no DeepL or Kagi. Translating what you send is a setting instead of a button by the message box. | Translate | Ven, AshtonMemer, koish1 |
| [Unindent](vencord/unindent.js) | Takes the indentation off code blocks you send when every line has it. | Unindent | Ven |
| [Unsuppress embeds](vencord/unsuppress-embeds.js) | Brings a message's removed embeds back, or removes them. | UnsuppressEmbeds | rad, HypedDomi |
| [View raw](vencord/view-raw.js) **Built in** | Shows a message as it was typed, markdown and all, and copies its raw data.<br>*Different here:* Works on messages only, not on servers, roles or profiles. | ViewRaw | KingFish, Ven, rad, ImLvna |

## After Aliucord (28)

[Aliucord](https://github.com/Aliucord/plugins)

| Plugin | What it does | Original | Made by |
|---|---|---|---|
| [AUR search](aliucord/aur-search.js) | /aur searches the Arch User Repository. | AURSearch | Alyxia |
| [Auto show spoilers](aliucord/auto-show-spoilers.js) | Shows all spoilers uncovered. | AutoShowSpoilers | Nyako |
| [Auto spoiler attachments](aliucord/auto-spoiler-attachments.js) | Every file you send is a spoiler. | AutoSpoilerAttachments | RazerTexz |
| [Better spoiler](aliucord/better-spoiler.js) | Covers pictures from people, channels and servers you list like spoilers.<br>*Different here:* The lists are IDs in the settings instead of rows in Discord's menus. | BetterSpoiler | Ushie |
| [Channel locker](aliucord/channel-locker.js) | /lockchannel keeps you from sending messages in a channel by accident.<br>*Different here:* You can still type; sending is what is stopped. | ChannelLocker | Nyako |
| [Clear URLs (full rules)](aliucord/clear-urls.js) | Removes tracking from links you send, by the ClearURLs project's rules for hundreds of sites.<br>*Different here:* Links in code stay as they are, and edits are cleaned too. | ClearURLs | Ushie |
| [Delete embeds](aliucord/delete-embeds.js) | Removes the embeds of a message, or the files of your own.<br>*Different here:* It asks before it deletes files. | DeleteEmbeds | Cloudburst |
| [First message](aliucord/first-message.js) | /firstmessage finds the first message in a channel or from a person. | FirstMessage | rushii |
| [Friends exporter](aliucord/friends-exporter.js) | /friendsexport copies your friends list as text.<br>*Different here:* The list goes to the clipboard instead of a file. | FriendsExporter | rushii |
| [Gnuify](aliucord/gnuify.js) | /gnuify puts GNU/ before every word. | Gnuify | Xinto |
| [Hide messages](aliucord/hide-messages.js) | Takes a message off your screen until you restart Discord. | HideMessages | rushii |
| [Highlight own messages](aliucord/highlight-own-messages.js) | Gives your own messages a background or a text colour.<br>*Different here:* Without moving your messages to the right side. | HighlightOwnMessages | Cloudburst |
| [Message timestamps](aliucord/message-timestamps.js) | Writes the time of messages the way you want. | MessageTimestamps | LampDelivery |
| [More more slash commands](aliucord/more-more-slash-commands.js) | /fw, /flip, /morse, /unmorse, /bolder, /small and /smaller change the letters of your text. | MoreMoreSlashCommands | catsoft |
| [More tags](aliucord/more-tags.js) | Shows WEBHOOK, OWNER, ADMIN, STAFF and MOD next to names in the chat.<br>*Different here:* In the chat only, without role names as tags. | MoreTags | Cloudburst |
| [No reactions](aliucord/no-reactions.js) | Hides the reactions under messages. | NoReactions | HalalKing |
| [No timestamps](aliucord/no-timestamps.js) | Hides the time next to names in the chat. | NoTimestamps | rushii |
| [Normalize names](aliucord/normalize-names.js) | Shows names written in fancy letters with ordinary ones.<br>*Different here:* In the chat; the member list and profiles keep the fancy letters. | NormalizeNames | rushii |
| [Quoter](aliucord/quoter.js) | Puts a message into your message box as a quote.<br>*Different here:* The quote goes in where the cursor is. | Quoter | Nyako |
| [Role members](aliucord/role-members.js) | /rolemembers lists who has a role.<br>*Different here:* Lists the members this phone has loaded; it doesn't ask Discord for the others. | RoleMembers | Nyako |
| [Slash nick](aliucord/slash-nick.js) | /nick changes your nickname in this server. | SlashNick | rushii |
| [Snowflake utilities](aliucord/snowflake-utilities.js) | /snowflake tells when the message, user or server with an ID was made. | SnowflakeUtilities | catsoft |
| [Split messages](aliucord/split-messages.js) **Built in** | Sends a text that is too long for one message as several.<br>*Different here:* Cuts at the end of a line or word instead of in the middle. A text that needs more messages than you allow isn't sent at all instead of being cut off. | SplitMessages | rushii |
| [Texter](aliucord/texter.js) | /emojify, /clap, /reverse, /mock, /fullwidth, /flip, /small and /smaller write your text differently.<br>*Different here:* Each style is its own command, without a menu to preview them. | Texter | Ty |
| [Translate in place](aliucord/translate.js) | Replaces a message with its translation, and /translate translates your own text. | Translate | Ty |
| [Whois](aliucord/whois.js) | /whois looks up a user by mention or ID: when they signed up, their badges, and their roles here.<br>*Different here:* Text instead of a card, and without permissions or mutual servers. | Whois | catsoft |
| [xkcd](aliucord/xkcd.js) | /xkcd shows a comic from xkcd.com. | xkcd | Nyako |
| [Yoink](aliucord/yoink.js) | /yoink copies the loaded messages of a channel as a table.<br>*Different here:* A slash command that copies, instead of a row in the channel's menu that writes a file. | Yoink | RazerTexz |

## After Bluecord (8)

[Bluecord](https://github.com/bluemods/Bluecord)

| Plugin | What it does | Original | Made by |
|---|---|---|---|
| [Anti message delete](bluecord/anti-message-delete.js) | Deleted messages stay in the chat, in a colour you pick.<br>*Different here:* Deleted messages aren't saved to a file. | Anti Message Delete | Blue |
| [Anti message edit](bluecord/anti-message-edit.js) | Shows what an edited message said before.<br>*Different here:* Earlier texts aren't saved to a file. | Anti Message Edit | Blue |
| [Anti reaction delete](bluecord/anti-reaction-delete.js) | Reactions that others take away stay visible. | Anti Reaction Delete | Blue |
| [Exact timestamps](bluecord/exact-timestamps.js) | Shows the exact date and time on every message. | Exact Timestamps | Blue |
| [High quality icons](bluecord/high-quality-icons.js) | Loads profile pictures in the chat in a higher quality.<br>*Different here:* Profile pictures in the chat, not server icons. It uses more data. | High Quality Icons | Blue |
| [Media spoilers](bluecord/media-spoilers.js) | Pictures and videos you send are spoilers. | Media Spoilers | Blue |
| [Message colors](bluecord/message-colors.js) | Your own colours for names and texts in the chat, yours and other people's.<br>*Different here:* One plugin for the two settings Bluecord has. | Text Color Mode and Custom Message Name Colors | Blue |
| [Show edit timestamp](bluecord/show-edit-timestamp.js) | Shows when a message was last edited. | Show Edit Timestamp | Blue |

## After Unbound (13)

[Unbound](https://github.com/unbound-mod/client)

| Plugin | What it does | Original | Made by |
|---|---|---|---|
| [Aussie speech](unbound/aussie-speech.js) | Turns your messages into Aussie English.<br>*Different here:* Switched with /aussie or in the settings instead of with a button by the message box. | Aussie Speech | adrian |
| [Calculator](unbound/calculator.js) | /calc works out a sum, only for you or sent.<br>*Different here:* A slash command instead of a button that appears by the message box. | Calculator | adrian |
| [Channel stats](unbound/channel-stats.js) | /channelstats tells who writes most here and when, from the messages you have loaded. | Channel Stats | adrian |
| [Cron explainer](unbound/cron-explainer.js) | /cron 30 9 * * MON-FRI says when that runs, and its next five runs.<br>*Different here:* Reads schedules in your phone's time zone only. | Cron Explainer | adrian |
| [Dice roller](unbound/dice-roller.js) | /roll 2d20kh1+5 rolls dice and shows every die and the total. | Dice Roller | adrian |
| [Kaomoji](unbound/kaomoji.js) | /happy, /smug, /crying and more send a kaomoji after your message, like /shrug. | Kaomoji | Jacob.Tm, adrian |
| [Minesweeper](unbound/minesweeper.js) | /minesweeper sends a game made of spoilers: tap a tile to uncover it. | Minesweeper | adrian |
| [Morse code](unbound/morse-code.js) | /morse sends Morse code, and a message in Morse can be read from its menu.<br>*Different here:* It doesn't play the code as sound or vibration. | Morse Code | adrian |
| [Sed corrections](unbound/sed-corrections.js) | Send s/typo/fix/ and your last message is corrected, like on IRC. | Sed Corrections | adrian |
| [Spell with reactions](unbound/spell-with-reactions.js) | /spell puts a word on a message, letter by letter, as reactions.<br>*Different here:* Pick the message in its menu and type the word with /spell; there is no preview. Without a pick it takes the newest message. | Spell With Reactions | adrian |
| [Status presets](unbound/status-presets.js) | /status keeps custom statuses to set again later.<br>*Different here:* A slash command instead of a list on Discord's "Set your status" screen. | Status Presets | i am me, adrian |
| [Text styles](unbound/text-styles.js) | /mock, /upside, /zalgo and /smallcaps restyle your text. | Text Styles | adrian |
| [Uwuifier](unbound/uwuifier.js) | Turns what you send into uwu speak: with /uwu, or all of it.<br>*Different here:* Switched on in the settings instead of with a button by the message box. | Uwuifier | adrian |

This file and `index.json` are made by `node core/scripts/library.mjs`.
