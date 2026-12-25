# Plugin library

229 plugins written for Fushicho after ones people know from other Discord
clients. In the app: Settings > Fushicho > Plugins > Plugin library. There you
browse them by the client they come from and get the ones you want; nothing
else is downloaded.

Each one is Fushicho's own code. It does what the original does, and no code
was copied; the original's authors are named next to it and have no part in
this version. How a plugin is made, and what is known about the Discord parts
they use: [docs/plugin-library.md](../../docs/plugin-library.md).

**Built in** means it is part of the app already and only needs turning on.

> [!WARNING]
> Each was run inside the real code of Discord 357.17 on a PC, without a server
> or a screen; not all of them were tried on a phone yet. When a
> Discord version moved something a plugin needs, that plugin logs a warning
> and does nothing.

## After Vencord (72)

[Vencord](https://github.com/Vendicated/Vencord)

| Plugin | What it does | Original | Made by |
|---|---|---|---|
| [Always trust](vencord/always-trust.js) **Built in** | Opens links and downloads files without asking whether you trust them. | AlwaysTrust | zt, Trwy |
| [Anonymise file names](vencord/anonymise-file-names.js) | Files you send get a random name, so the real one tells nobody anything.<br>*Different here:* On or off for all files; there is no button on each file. Only the name changes, not what is saved inside the file. | AnonymiseFileNames | fawn |
| [Blur NSFW](vencord/blur-nsfw.js) | Covers pictures in age-restricted channels until you tap them.<br>*Different here:* Uses Discord's spoiler cover instead of a blur. | BlurNSFW | Ven |
| [Clear URLs](vencord/clear-urls.js) **Built in** | Removes tracking from links you send.<br>*Different here:* The original downloads the ClearURLs rule list at each start. This one has a short list of its own that you can add to, and it cleans edits too. | ClearURLs | adryd, thororen |
| [Copy emoji markdown](vencord/copy-emoji-markdown.js) | Copies the emojis of a message as text like <:name:id>.<br>*Different here:* In a message's menu, for all emojis in it, instead of in the emoji picker. | CopyEmojiMarkdown | HappyEnderman, Vishnya |
| [Copy file contents](vencord/copy-file-contents.js) | Copies what is in a text file of a message.<br>*Different here:* In the message's menu instead of on the file. Files up to 500 KB. | CopyFileContents | Obsidian, Nuckyz |
| [Copy user URLs](vencord/copy-user-urls.js) | Copies the link to someone's profile from their message's menu.<br>*Different here:* In the menu of messages instead of that of people. | CopyUserURLs | castdrian |
| [Custom commands](vencord/custom-commands.js) | Make your own slash commands that send a text you saved.<br>*Different here:* Create, list and delete are choices of /tags instead of sub-commands, and a tag is written there instead of in a window. | CustomCommands | Ven, Luna |
| [Custom RPC](vencord/custom-rpc.js) | Shows an activity you write yourself on your profile.<br>*Different here:* One activity instead of several profiles, and without its preview in the settings. | CustomRPC | captain, AutumnVN, nin0dev, c0nnorgg |
| [Dearrow](vencord/dearrow.js) | Shows calmer titles and pictures for YouTube videos, picked by people who watched them.<br>*Different here:* The switch back to the original is in the message's menu instead of on the preview. | Dearrow | Ven |
| [Stay in idle calls](vencord/disable-call-idle.js) **Built in** | Discord no longer hangs up a call after a few minutes alone in it.<br>*Different here:* Being moved to a server's AFK channel is decided by Discord's servers and still happens. | DisableCallIdle | Nuckyz |
| [Don't round my timestamps](vencord/dont-round-my-timestamps.js) | 7.6 years ago shows as 7 years, not 8. | DontRoundMyTimestamps | Lexi |
| [Edit users](vencord/edit-users.js) | /edituser gives someone another name, picture or colour in the chat. Only you see it.<br>*Different here:* In the chat only, not in lists and on profiles. Without banners and decorations. | EditUsers | Ven |
| [Favorite emoji first](vencord/favorite-emoji-first.js) | Puts your favourite emojis first in the suggestions while you type. | FavoriteEmojiFirst | Aria, Ven |
| [Friend invites](vencord/friend-invites.js) | /friendinvite makes a link that adds you as a friend, lists yours, or revokes them all.<br>*Different here:* One command with three choices instead of three commands. | FriendInvites | afn, Dziurwa |
| [Game activity toggle](vencord/game-activity-toggle.js) | /gameactivity turns showing others what you play on or off.<br>*Different here:* A command instead of a button. Not for Spotify. | GameActivityToggle | Nuckyz, RuukuLada |
| [Greet sticker picker](vencord/greet-sticker-picker.js) | Lets you pick the sticker that says hello to new people.<br>*Different here:* One sticker at a time, in the menu of "… joined the server". Without the mode that sends a normal message. | GreetStickerPicker | Ven |
| [Hide media](vencord/hide-media.js) | Hides the pictures, videos and embeds of a message you pick.<br>*Different here:* A row in the long-press menu instead of a button on the message. It remembers the last 500 messages. | HideMedia | Ven, c0nnorgg |
| [I love spam](vencord/i-love-spam.js) | No question before you jump to a message Discord takes for spam, and no spam mark on members.<br>*Different here:* The original brings back messages that Discord hides in the chat. Discord on Android doesn't hide them there, so only the question and the mark are left to remove. | iLoveSpam | botato, Nyako |
| [Image filename](vencord/image-filename.js) | Shows the names of pictures and GIFs under them.<br>*Different here:* Small text in the message; there is no mouse to hover with. | ImageFilename | Ven |
| [Image link](vencord/image-link.js) | Keeps the link visible when a message is only a link to a picture. | ImageLink | Kyuuhachi, Sqaaakoi |
| [Implicit relationships](vencord/implicit-relationships.js) | /implicitfriends lists people you are often in touch with who aren't your friends.<br>*Different here:* A command instead of a tab on the friends page. Discord decides who is on the list. | ImplicitRelationships | Dolfies |
| [IRC colors](vencord/irc-colors.js) | Gives everyone a name colour of their own, always the same.<br>*Different here:* Colours names in the chat, not in the member list. | IrcColors | Grzesiek11, jamesbt365 |
| [Jump to top](vencord/jump-to-top.js) | /top goes to the first message of the channel.<br>*Different here:* A command instead of a button above the chat. | JumpToTop | Kaerion |
| [Keep current channel](vencord/keep-current-channel.js) | Opens Discord in the channel you were in last, also after switching accounts. | KeepCurrentChannel | Nuckyz |
| [Member count](vencord/member-count.js) | /membercount shows how many people are online, in the server and in its voice channels.<br>*Different here:* A command instead of a line over the member list. | MemberCount | Ven, Commandtechno, Apexo |
| [Message latency](vencord/message-latency.js) | Marks messages that took a while to reach Discord.<br>*Different here:* Text after the time instead of an icon, and it doesn't point out old Discord apps. | MessageLatency | arHSM |
| [Message link embeds](vencord/message-link-embeds.js) | Shows the message behind a link to a message.<br>*Different here:* A card with the text and the first picture. Without the small AutoMod style. | MessageLinkEmbeds | The Sun, Ven, Ryan Cao |
| [Message logger](vencord/message-logger.js) **Built in** | Keeps deleted messages in the chat, in red, and shows what edited ones said before.<br>*Different here:* Only messages this phone had already loaded can be kept. Only the last 20 texts of a message are kept. | MessageLogger | rushii, Ven, AutumnVN, Nickyux, Kyuuhachi |
| [Music rich presence](vencord/music-rich-presence.js) | Shows the song that Last.fm or ListenBrainz says you play on your profile.<br>*Different here:* Asks every 30 seconds instead of 16, to save battery. Last.fm needs an API key, and the cover the ID of an app of your own. Without the services' logos. | MusicRichPresence | Rini, Ven, angelcube, RuiNtD, blahajZip, archeruwu |
| [Mutual group DMs](vencord/mutual-group-dms.js) | /mutualgroups lists the groups that you and someone are both in.<br>*Different here:* A command instead of a tab on the profile. | MutualGroupDMs | amia |
| [New server settings](vencord/new-guild-settings.js) | Mutes a server when you join it, the way you set here.<br>*Different here:* A slash command for servers you are in already, instead of a row in the server's menu. | NewGuildSettings | Glitch, Nuckyz, carince, Mopi, GabiRP |
| [No blocked messages](vencord/no-blocked-messages.js) **Built in** | Messages of people you blocked are gone, without the "blocked messages" line.<br>*Different here:* The messages are left out instead of folded away, so they notify nobody either. After you unblock someone, theirs come back at once in the open channel, and in others when Discord loads those again. | NoBlockedMessages | rushii, Samu, jamesbt365 |
| [No pending count](vencord/no-pending-count.js) | Removes the badges for friend requests and message requests.<br>*Different here:* Without the Nitro offers badge, which was not found on Android. | NoPendingCount | amia |
| [No profile themes](vencord/no-profile-themes.js) | Takes the colours that people gave their profiles away, except from your own.<br>*Different here:* For profiles loaded after you turn it on. | NoProfileThemes | TheKodeToad |
| [No reply mention](vencord/no-reply-mention.js) **Built in** | Replies don't ping the other person unless you turn the @ on.<br>*Different here:* There is no Shift key to turn it around; tap the @ in the reply bar. | NoReplyMention | DustyAngel47, rae, pylix, outfoxxed |
| [No server emojis](vencord/no-server-emojis.js) | Leaves servers' emojis out of the suggestions while you type. | NoServerEmojis | UlyssesZhan |
| [No unblock to jump](vencord/no-unblock-to-jump.js) | Jump to messages of people you blocked without unblocking them first. | NoUnblockToJump | Rini |
| [Override forum defaults](vencord/override-forum-defaults.js) | Your own order and look for all forums. You can still choose another in a single forum.<br>*Different here:* Not for media channels, which always are a gallery. | OverrideForumDefaults | Inbestigator |
| [Pause invites forever](vencord/pause-invites-forever.js) | /pauseinvites pauses a server's invites until you turn them on again.<br>*Different here:* A command instead of a button in the server's settings. | PauseInvitesForever | Dolfies, amia |
| [Permissions viewer](vencord/permissions-viewer.js) | /permissions shows what someone or a role may do in this server, and which role gives it.<br>*Different here:* A command. For the whole server, without the changes that single channels make. | PermissionsViewer | Nuckyz, Ven |
| [Platform indicators](vencord/platform-indicators.js) | Shows next to names in the chat whether people are on a computer, a phone or the web.<br>*Different here:* In the chat only, as it was when the message was drawn. | PlatformIndicators | kemo, TheSun, Nuckyz, Ven |
| [Preview message](vencord/preview-message.js) | /preview shows how a message will look before you send it.<br>*Different here:* A slash command instead of a button by the message box, and text only, without attachments. | PreviewMessage | Aria |
| [Read all notifications](vencord/read-all-notifications.js) **Built in** | /readall marks every channel of all your servers as read.<br>*Different here:* A slash command instead of a button above the server list. Direct messages stay unread, as in the original. | ReadAllNotificationsButton | kemo |
| [Relationship notifier](vencord/relationship-notifier.js) | Tells you when a friend removes you, or you are removed from a server or group.<br>*Different here:* Friend requests taken back while Discord was closed aren't noticed. | RelationshipNotifier | nick |
| [Reply timestamp](vencord/reply-timestamp.js) | Shows when the message above a reply was sent. | ReplyTimestamp | Kyuuhachi |
| [Reveal all spoilers](vencord/reveal-all-spoilers.js) | Uncovers every spoiler in a message at once, from its menu.<br>*Different here:* A row in the long-press menu instead of a click with Ctrl held. | RevealAllSpoilers | whqwert |
| [Reverse image search](vencord/reverse-image-search.js) | Looks a picture in a message up on an image search site.<br>*Different here:* Takes the first picture of the message, and the site you chose in the settings. | ReverseImageSearch | Ven, Nuckyz |
| [ReviewDB](vencord/review-db.js) | /reviews shows what people wrote about someone, or about a server, on ReviewDB.<br>*Different here:* Reading only: writing, voting and reporting need an account there. A command instead of a part of the profile. | ReviewDB | mantikafasi, Ven |
| [Role color everywhere](vencord/role-color-everywhere.js) | Shows people's role colours on mentions, and on their messages if you like.<br>*Different here:* In the chat; not in lists of members, voice channels, reactions and polls. | RoleColorEverywhere | KingFish, lewisakura, AutumnVN, Kyuuhachi, jamesbt365 |
| [Send timestamps](vencord/send-timestamps.js) **Built in** | Write a time in backticks, like `18:30`, and everyone sees it in their own time zone.<br>*Different here:* A time that is over for today means tomorrow. There is no calendar button by the message box. | SendTimestamps | Ven, Tyler, Grzesiek11 |
| [Server info](vencord/server-info.js) | /serverinfo tells who owns this server, how old it is, and how many members, channels and roles it has.<br>*Different here:* A slash command that answers in the chat, only to you, instead of a window. It doesn't list friends and blocked people in the server. | ServerInfo | Ven, Nuckyz |
| [Show connections](vencord/show-connections.js) | /connections lists the accounts someone linked to their profile, with links to them.<br>*Different here:* A command instead of icons on the small profile. | ShowConnections | TheKodeToad |
| [Show hidden channels](vencord/show-hidden-channels.js) | /hiddenchannels lists the channels of a server that you can't open.<br>*Different here:* A list from a command, not among the other channels. As with the original, only names and what Discord sends along: never messages. | ShowHiddenChannels | BigDuck, AverageReactEnjoyer, D3SOX, Ven, Nuckyz, Nickyux, Rini |
| [Show me your name](vencord/show-me-your-name.js) | Shows people's usernames next to their nicknames in the chat. | ShowMeYourName | Rini, TheKodeToad, rae |
| [Show timeout duration](vencord/show-timeout-duration.js) | Shows next to people who were timed out how much longer it lasts.<br>*Different here:* As it was when the message was drawn; it doesn't count down. | ShowTimeoutDuration | Ven, Sqaaakoi |
| [Silent message toggle](vencord/silent-message-toggle.js) **Built in** | /silent sends your next message, or all of them, without a notification.<br>*Different here:* A slash command instead of a button by the message box. It is off again after a restart. | SilentMessageToggle | Nuckyz, CatNoir |
| [Silent typing](vencord/silent-typing.js) **Built in** | Nobody sees that you are typing.<br>*Different here:* Switched with /silenttype or in its settings; there is no button by the message box. | SilentTyping | Ven, Rini, ImBanana |
| [Sort friend requests](vencord/sort-friend-requests.js) | /friendrequests lists friend requests with their dates, the newest first.<br>*Different here:* A list from a command; Discord's own page keeps its order. | SortFriendRequests | Megu |
| [Spotify share commands](vencord/spotify-share-commands.js) | /track, /album and /artist send a link to what you listen to on Spotify. | SpotifyShareCommands | katlyn |
| [Streamer mode on stream](vencord/streamer-mode-on-stream.js) | Turns streamer mode on while you share your screen. | StreamerModeOnStream | IcedMarina |
| [Text replace](vencord/text-replace.js) | Replaces words in the messages you send, by rules you write.<br>*Different here:* Rules are lines of text instead of a form, and there is no "only if it includes" field: use a pattern for that. | TextReplace | AutumnVN, TheKodeToad |
| [Translate](vencord/translate.js) | Shows a message's translation under it, and can translate what you send.<br>*Different here:* Google only, no DeepL or Kagi. Translating what you send is a setting instead of a button by the message box. | Translate | Ven, AshtonMemer, koish1 |
| [Unindent](vencord/unindent.js) | Takes the indentation off code blocks when every line has it, in what you read and send. | Unindent | Ven |
| [Unsuppress embeds](vencord/unsuppress-embeds.js) | Brings a message's removed embeds back, or removes them.<br>*Different here:* On other people's messages only where you may manage messages: Discord refuses it elsewhere. | UnsuppressEmbeds | rad, HypedDomi |
| [User messages pronouns](vencord/user-messages-pronouns.js) | Shows people's pronouns next to the time of their messages.<br>*Different here:* Only for people whose profile Discord has loaded, for example because you opened it once; it doesn't load profiles by itself. | UserMessagesPronouns | Tyman, TheKodeToad, Ven, Elvyra |
| [User voice show](vencord/user-voice-show.js) | Shows a speaker next to people in the chat who are in a voice channel, and takes you there.<br>*Different here:* In the chat only, as it was when the message was drawn. The channel's name is in the message's menu. | UserVoiceShow | Nuckyz, LordElias |
| [Valid reply](vencord/valid-reply.js) | Loads the message an answer is about when Discord says it could not be loaded.<br>*Different here:* On its own when you see the answer; there is no mouse to hover with. | ValidReply | newwares |
| [Valid user](vencord/valid-user.js) | Shows the name of people whose mention says @unknown-user.<br>*Different here:* On its own when you see the mention; there is no mouse to hover with. | ValidUser | Ven, Dolfies |
| [View icons](vencord/view-icons.js) | Opens people's and servers' pictures in full size.<br>*Different here:* "View avatar" in a message's menu and /viewicon. They open in your browser, where you can keep them. | ViewIcons | Ven, TheKodeToad, Nuckyz, nyx |
| [View raw](vencord/view-raw.js) **Built in** | Shows a message as it was typed, markdown and all, and copies its raw data.<br>*Different here:* Works on messages only, not on servers, roles or profiles. | ViewRaw | KingFish, Ven, rad, ImLvna |
| [Voice download](vencord/voice-download.js) | Adds a download to voice messages.<br>*Different here:* In the message's menu; opens the file in your browser, like the original. | VoiceDownload | puv |

## After Equicord (45)

[Equicord](https://github.com/Equicord/Equicord)

| Plugin | What it does | Original | Made by |
|---|---|---|---|
| [@someone](equicord/at-someone.js) | @someone in what you send becomes a random member.<br>*Different here:* @someone isn't in the list Discord shows while you type; write it out. | AtSomeone | Joona |
| [Block keywords](equicord/block-keywords.js) | Hides messages that contain words you choose.<br>*Different here:* The messages are gone, without the "blocked messages" line. Your own always stay. | BlockKeywords | catcraft, secp192k1 |
| [Cancel friend request](equicord/cancel-friend-request.js) | Takes back a friend request you sent, from the menu of that person's message.<br>*Different here:* In a message's menu instead of on the profile. | CancelFriendRequest | omaw |
| [Content warning](equicord/content-warning.js) | Covers messages that contain words you choose, until you tap them.<br>*Different here:* Uses Discord's spoiler cover instead of a blur. Capitals don't matter. | ContentWarning | camila314 |
| [Copy profile colors](equicord/copy-profile-colors.js) | Copies the two colours of someone's profile.<br>*Different here:* In a message's menu instead of a person's. | CopyProfileColors | Crxa, Cortex, Gir0fa |
| [Copy user mention](equicord/copy-user-mention.js) | Adds "Copy user mention" to a message's menu.<br>*Different here:* In a message's menu, for the person who wrote it. | CopyUserMention | Cortex, castdrian |
| [Custom user colors](equicord/custom-user-colors.js) | Gives a person's name the colour you choose.<br>*Different here:* Colours names in the chat, not in the lists of members and messages. | CustomUserColors | mochienya |
| [Decode Base64](equicord/decode-base64.js) | Adds "Decode Base64" to the menu of messages that hold such a text.<br>*Different here:* Only in the menu of messages where something readable comes out, not on every message. | DecodeBase64 | ThePirateStoner |
| [Draft navigator](equicord/draft-navigator.js) | /drafts lists the messages you began and didn't send, with a link to each chat.<br>*Different here:* A command instead of a list behind a button. | DraftNavigator | rot |
| [Export messages](equicord/export-messages.js) | Adds "Export message" to a message's menu: shares it as text, with its files and embeds.<br>*Different here:* Opens Android's share sheet, where you can save it or send it on, instead of saving a file. | ExportMessages | veygax, dat_insanity |
| [Friend tags](equicord/friend-tags.js) | Give people tags of your own and list everyone with a tag.<br>*Different here:* /friendtags lists and searches them; the original adds them to Discord's search. | FriendTags | Samwich |
| [Friendship ranks](equicord/friendship-ranks.js) | Shows a rank for how long you have been friends.<br>*Different here:* Next to the name in the chat and with /friendship, instead of a badge on the profile. | FriendshipRanks | Samwich, lucabeyer |
| [Ghosted](equicord/ghosted.js) | /ghosted lists the direct messages that wait for your answer.<br>*Different here:* A command instead of a button with a number. /unghost takes someone off the list until they write again. | Ghosted | vei, sadan, justjxke, iamme |
| [GitHub repos](equicord/github-repos.js) | /githubrepos lists the projects of someone who linked GitHub to their profile.<br>*Different here:* A command instead of a card on the profile, and without the projects of their organisations. | GitHubRepos | talhakf, Panniku, benjii |
| [Google that](equicord/google-that.js) | /googlethat sends a link to a web search. | GoogleThat | Samwich, KrystalSkull |
| [Hop on](equicord/hop-on.js) | Opens a link of yours when someone in the open chat says the words you set.<br>*Different here:* Opens web links, which start the app that handles them, not the address of a launcher. At most once in 30 seconds. | HopOn | ImLvna |
| [Husk](equicord/husk.js) | Adds "Husk" to a message's menu: reacts with one emoji of your choice.<br>*Different here:* The menu row has the name of the emoji you set. | Husk | nin0dev |
| [I remember you](equicord/i-remember-you.js) | Keeps a list of the people you answered or mentioned, by server, in case you lose touch.<br>*Different here:* /remembered shows the list, instead of a page in the settings. It stays on this phone. | IRememberYou | zoodogood, keircn, tt |
| [Ignore calls](equicord/ignore-calls.js) | Calls from people or groups you pick don't ring, for now or for good.<br>*Different here:* In the menu of a message in that chat. "For now" lasts until Discord restarts. A call that comes in while Discord is closed still rings: Android shows it. | IgnoreCalls | TheArmagan, thororen |
| [Ingtoninator](equicord/ingtoninator.js) | Adds -ington to a random word of what you send.<br>*Different here:* /ingtoninator turns it on and off, instead of a button by the message box. Names of emojis and code stay. | Ingtoninator | zyqunix |
| [Invite defaults](equicord/invite-defaults.js) | New server invites expire when you say and can be used as often as you say. | InviteDefaults | VillainsRule |
| [Last active](equicord/last-active.js) | Jumps to the last message someone wrote in a channel.<br>*Different here:* In a message's menu, and /lastmessage for yours or anyone's. | LastActive | Crxa |
| [Markdown tables](equicord/markdown-tables.js) | Shows tables written with \| and - lined up.<br>*Different here:* The phone's chat can't draw tables, so they are lined up in a code block; names and bold text in them become plain text. | MarkdownTables | yafyx |
| [Message fetch timer](equicord/message-fetch-timer.js) | Shows how long a channel's messages took to load.<br>*Different here:* A short note after loading and /fetchtime, instead of a number by the message box. | MessageFetchTimer | GroupXyz |
| [Message notifier](equicord/message-notifier.js) | Tells you when people you choose write somewhere else.<br>*Different here:* A short note at the bottom of the screen that shows the start of the message; tapping it does nothing. You choose people in a message's menu. | MessageNotifier | cassie, mochienya |
| [Message translate](equicord/message-translate.js) | Translates messages in other languages on its own as they appear.<br>*Different here:* Servers, channels and people to leave out share one field. | MessageTranslate | creations |
| [More commands](equicord/more-commands.js) | /choose, /rolldice, /flipcoin, /ask, /randomanimal, /randomnumber, /transform, /wordcount, /countdown and more.<br>*Different here:* Without the commands that tell about a computer, change pictures or only send a face. Morse code, uwu and mocking text are plugins of their own here. | MoreCommands | Arjix, amy, Samu, zyqunix, ShadyGoat, thororen, Korbo, nyx, Samwich |
| [Pin icon](equicord/pin-icon.js) | Shows a pin on messages that are pinned.<br>*Different here:* After the text, in the place of "(edited)". | PinIcon | iamme |
| [Polish wording](equicord/polish-wording.js) | Adds missing apostrophes to what you send; also capitals and full stops if you like.<br>*Different here:* Leaves "ill", "shed" and "wed" alone, which are words of their own. English only, like the original. | PolishWording | Samwich, WKoA |
| [Random voice](equicord/random-voice.js) | /randomvoice joins a random voice channel in one of your servers.<br>*Different here:* A command instead of a button. Filters by how many people are there; without the filters for free places, camera and mute. | RandomVoice | xijexo, omaw, thororen |
| [Repeat messages](equicord/repeat-messages.js) | Adds "Repeat" to a message's menu: sends the same again.<br>*Different here:* Repeating with a reply is a row of its own in the menu, instead of holding Shift. | RepeatMessages | Tolgchu, thororen |
| [Reply ping control](equicord/reply-ping-control.js) | Answers to your messages never ping you, always do, or only those of people you pick.<br>*Different here:* Can also leave it to the sender. An answer that names you in its text still counts. Notifications while Discord is closed come from its servers. | ReplyPingControl | ant0n, MrDiamond, keircn |
| [Rich magnet links](equicord/rich-magnet-links.js) | Shows the file's name instead of a long magnet link.<br>*Different here:* Also a row in the message's menu to copy the link. | RichMagnetLinks | cassie, mochienya, secp192k1 |
| [Scheduled messages](equicord/scheduled-messages.js) | /schedule sends a message at a later time, while Discord is running.<br>*Different here:* Commands instead of a button and a window: /schedule, /scheduled and /unschedule. Text only, no files. | ScheduledMessages | mmeta, prism |
| [Show message embeds](equicord/show-message-embeds.js) | Adds "Show previews" to messages with links that have no preview.<br>*Different here:* For all links of a message at once. Only you see them, until the channel is loaded again. | ShowMessageEmbeds | Suffocate |
| [Signature](equicord/signature.js) | Puts a line of yours under every message you send.<br>*Different here:* /signature or the settings turn it on and off, instead of a button by the message box. A message that would get too long goes out without it. | Signature | Ven, Rini, ImBanana, KrystalSkull |
| [Silence users](equicord/silence-users.js) | Mentions by people you choose no longer count: no ping, no red number.<br>*Different here:* Works while Discord is open. Notifications that Android shows while it's closed come from Discord's servers. | SilenceUsers | dka |
| [Status while active](equicord/status-while-active.js) | Changes your status while you are in a call, and back afterwards.<br>*Different here:* Only for calls on this phone. | StatusWhileActive | smuki |
| [Sticker blocker](equicord/sticker-blocker.js) | Hides stickers you don't want to see.<br>*Different here:* Shows a line of small text in place of the sticker, no picture of a cat. You block stickers in a message's menu, not in the sticker picker. | StickerBlocker | Samwich |
| [Talk in reverse](equicord/talk-in-reverse.js) | Sends what you type backwards, after /reverse.<br>*Different here:* /reverse turns it on and off, instead of a button by the message box. Mentions, emojis and links keep working. | TalkInReverse | Tolgchu |
| [Voice channel log](equicord/voice-channel-log.js) | /voicelog shows who joined, left or did something in your call.<br>*Different here:* A command instead of a window. Sounds are named, not played again; activities aren't listed. The log is empty after a restart, like the original's. | VoiceChannelLog | Sqaaakoi, thororen, nyx, Moxxie, Fres, amy |
| [Voice join messages](equicord/voice-join-messages.js) | Shows a line in a friend's direct messages when they join a voice channel. | VoiceJoinMessages | Sqaaakoi, thororen |
| [Voice rejoin](equicord/voice-rejoin.js) | Takes you back into your call when Discord restarts. | VoiceRejoin | omaw, keircn |
| [Voice stats](equicord/voice-stats.js) | /voicetime shows how long you have been in calls with people.<br>*Different here:* A command, with a list of the people you talked with longest, instead of a line on the profile. | VoiceStats | Moowi |
| [Write upper case](equicord/write-upper-case.js) | Starts each sentence you send with a capital letter.<br>*Different here:* Code stays as you typed it. | WriteUpperCase | Samwich, KrystalSkull |

## After Aliucord (32)

[Aliucord](https://github.com/Aliucord/plugins)

| Plugin | What it does | Original | Made by |
|---|---|---|---|
| [AUR search](aliucord/aur-search.js) | /aur searches the Arch User Repository. | AURSearch | Alyxia |
| [Auto show spoilers](aliucord/auto-show-spoilers.js) | Shows all spoilers uncovered. | AutoShowSpoilers | Nyako |
| [Auto spoiler attachments](aliucord/auto-spoiler-attachments.js) | Every file you send is a spoiler. | AutoSpoilerAttachments | RazerTexz |
| [Better spoiler](aliucord/better-spoiler.js) | Covers pictures from people, channels and servers you list like spoilers.<br>*Different here:* The lists are IDs in the settings instead of rows in Discord's menus. | BetterSpoiler | Ushie |
| [Block them calls](aliucord/block-them-calls.js) | /blockcalls keeps the calls of a direct message or group from ringing.<br>*Different here:* A slash command instead of a row in the chat's menu, and it works in groups too. | BlockThemCalls | RazerTexz |
| [Channel locker](aliucord/channel-locker.js) | /lockchannel keeps you from sending messages in a channel by accident.<br>*Different here:* You can still type; sending is what is stopped. | ChannelLocker | Nyako |
| [Clear URLs (full rules)](aliucord/clear-urls.js) | Removes tracking from links you send, by the ClearURLs project's rules for hundreds of sites.<br>*Different here:* Links in code stay as they are, and edits are cleaned too. | ClearURLs | Ushie |
| [Delete embeds](aliucord/delete-embeds.js) | Removes the embeds of a message, or the files of your own.<br>*Different here:* It asks before it deletes files. | DeleteEmbeds | Cloudburst |
| [First message](aliucord/first-message.js) | /firstmessage finds the first message of a server, a channel or a person. | FirstMessage | rushii |
| [Friends exporter](aliucord/friends-exporter.js) | /friendsexport copies your friends list as text.<br>*Different here:* The list goes to the clipboard instead of a file. | FriendsExporter | rushii |
| [Gnuify](aliucord/gnuify.js) | /gnuify puts GNU/ before every word. | Gnuify | Xinto |
| [Green text](aliucord/green-text.js) | Messages of >lines like this one turn green.<br>*Different here:* A message has one text colour here, so only messages in which every line starts with > turn green. | GreenText | Link |
| [Hide messages](aliucord/hide-messages.js) | Takes a message off your screen until you restart Discord. | HideMessages | rushii |
| [Highlight own messages](aliucord/highlight-own-messages.js) | Gives your own messages a background or a text colour.<br>*Different here:* Without moving your messages to the right side. | HighlightOwnMessages | Cloudburst |
| [Message timestamps](aliucord/message-timestamps.js) | Writes the time of messages the way you want.<br>*Different here:* One format for all messages, without words of its own for today and yesterday. | MessageTimestamps | LampDelivery |
| [More more slash commands](aliucord/more-more-slash-commands.js) | /fw, /flip, /morse, /unmorse, /bolder, /small and /smaller change the letters of your text. | MoreMoreSlashCommands | catsoft |
| [More tags](aliucord/more-tags.js) | Shows WEBHOOK, SYSTEM, OWNER, ADMIN, STAFF, MOD and VOICE MOD next to names in the chat.<br>*Different here:* In the chat only, not in the member list, on profiles and in calls. | MoreTags | Cloudburst |
| [No reactions](aliucord/no-reactions.js) | Hides the reactions under messages. | NoReactions | HalalKing |
| [No timestamps](aliucord/no-timestamps.js) | Hides the time next to names in the chat. | NoTimestamps | rushii |
| [Normalize names](aliucord/normalize-names.js) | Shows names written in fancy letters with ordinary ones.<br>*Different here:* In the chat; the member list and profiles keep the fancy letters. | NormalizeNames | rushii |
| [Quoter](aliucord/quoter.js) | Puts a message into your message box as a quote.<br>*Different here:* The quote goes in where the cursor is. | Quoter | Nyako |
| [Reaction notifier](aliucord/reaction-notifier.js) | Tells you when someone reacts to a message of yours.<br>*Different here:* For messages Discord has loaded, and as a short note you can't tap. | ReactionNotifier | Nyako |
| [Role members](aliucord/role-members.js) | /rolemembers lists who has a role.<br>*Different here:* An answer in the chat instead of a page of its own. | RoleMembers | Nyako |
| [Slash nick](aliucord/slash-nick.js) | /nick changes your nickname in this server.<br>*Different here:* Only where Discord has no /nick of its own; Discord 357 has one. | SlashNick | rushii |
| [Snowflake utilities](aliucord/snowflake-utilities.js) | /snowflake tells when the message, user or server with an ID was made. | SnowflakeUtilities | catsoft |
| [Split messages](aliucord/split-messages.js) **Built in** | Sends a text that is too long for one message as several.<br>*Different here:* Cuts at the end of a line or word instead of in the middle. A text that needs more messages than you allow isn't sent at all instead of being cut off. | SplitMessages | rushii |
| [Startup channel](aliucord/startup-channel.js) | /startupchannel makes Discord open in a channel you pick.<br>*Different here:* A slash command instead of a row in the channel's menu. | StartupChannel | Nyako |
| [Texter](aliucord/texter.js) | /emojify, /clap, /reverse, /mock, /fullwidth, /flip, /small and /smaller write your text differently.<br>*Different here:* Each style is its own command, without a menu to preview them. | Texter | Ty |
| [Translate in place](aliucord/translate.js) | Replaces a message with its translation, and /translate sends your own text translated. | Translate | Ty |
| [Whois](aliucord/whois.js) | /whois looks up a user by mention or ID: when they signed up, their badges, the servers you share, and their roles and permissions here.<br>*Different here:* Badges as words instead of pictures, and also the user's roles. | Whois | catsoft |
| [xkcd](aliucord/xkcd.js) | /xkcd shows a comic from xkcd.com. | xkcd | Nyako |
| [Yoink](aliucord/yoink.js) | /yoink copies the loaded messages of a channel as a table.<br>*Different here:* A slash command that copies, instead of a row in the channel's menu that writes a file. | Yoink | RazerTexz |

## After Bluecord (10)

[Bluecord](https://github.com/bluemods/Bluecord)

| Plugin | What it does | Original | Made by |
|---|---|---|---|
| [Anti message delete](bluecord/anti-message-delete.js) | Deleted messages stay in the chat, in a colour you pick.<br>*Different here:* Deleted messages aren't saved to a file. | Anti Message Delete | Blue |
| [Anti message edit](bluecord/anti-message-edit.js) | Shows what an edited message said before.<br>*Different here:* Earlier texts aren't saved to a file, and only the last 20 of a message are kept. | Anti Message Edit | Blue |
| [Anti reaction delete](bluecord/anti-reaction-delete.js) | Reactions that others take away stay visible. | Anti Reaction Delete | Blue |
| [Do not add](bluecord/do-not-add.js) | Leaves groups that others add you to.<br>*Different here:* It leaves without the note others get, and works while Discord runs. | Do Not Add | Blue |
| [Exact timestamps](bluecord/exact-timestamps.js) | Shows the exact date and time on every message. | Exact Timestamps | Blue |
| [High quality icons](bluecord/high-quality-icons.js) | Loads profile pictures in the chat at up to 1024 pixels instead of Discord's 480.<br>*Different here:* Profile pictures in the chat, not server icons. The chat draws them small, so you will hardly see a difference, and it uses more data. | High Quality Icons | Blue |
| [Media spoilers](bluecord/media-spoilers.js) | Pictures and videos you send are spoilers. | Media Spoilers | Blue |
| [Message colors](bluecord/message-colors.js) | Your own colours for names and texts in the chat, yours and other people's.<br>*Different here:* One plugin for the two settings Bluecord has. | Text Color Mode and Custom Message Name Colors | Blue |
| [Reject incoming calls](bluecord/reject-incoming-calls.js) | Rejects every call as soon as it comes in.<br>*Different here:* It works while Discord runs; a call that arrives as a notification while Discord is closed still shows. | Reject Incoming Calls | Blue |
| [Show edit timestamp](bluecord/show-edit-timestamp.js) | Shows when a message was last edited. | Show Edit Timestamp | Blue |

## After Unbound (70)

[Unbound](https://github.com/unbound-mod/client)

| Plugin | What it does | Original | Made by |
|---|---|---|---|
| [Anti rickroll](unbound/anti-rickroll.js) | Asks before a link that leads to Never Gonna Give You Up opens, also behind short links. | Anti Rickroll | adrian |
| [Attachment details](unbound/attachment-details.js) | Shows a message's files with type, size, dimensions, length and alt text, and copies their links.<br>*Different here:* All files of a message in one window. | Attachment Details | adrian |
| [Aussie speech](unbound/aussie-speech.js) | Turns your messages into Aussie English.<br>*Different here:* Switched with /aussie or in the settings instead of with a button by the message box. | Aussie Speech | adrian |
| [Badges in chat](unbound/badges-in-chat.js) | Shows a person's profile badge next to their name in chat. | Badges In Chat | Inbestigator, krystalskullofficial, adrian |
| [Better plus reacts](unbound/better-plus-reacts.js) | ++ and an emoji reacts to the second last message, +++ to the one before, and so on. | Better Plus Reacts | Joona, adrian |
| [Big download warning](unbound/big-download-warning.js) | Asks before a big picture, video or file opens while you are on mobile data. | Big Download Warning | adrian |
| [Calculator](unbound/calculator.js) | /calc works out a sum, only for you or sent.<br>*Different here:* A slash command instead of a button that appears by the message box. | Calculator | adrian |
| [Calendar files](unbound/calendar-files.js) | Shows what is in calendar files (.ics) people send, and makes one with /event. | Calendar Files | adrian |
| [Call join confirmation](unbound/call-join-confirmation.js) | Asks before you join a voice channel or call someone. | Call Join Confirmation | adrian |
| [Channel stats](unbound/channel-stats.js) | /channelstats tells who writes most here and when, from the messages you have loaded. | Channel Stats | adrian |
| [Clean channel names](unbound/clean-channel-names.js) | Shows channel names as plain words, without emoji, lines and fancy letters.<br>*Different here:* One set of settings for all channels and servers. | Clean Channel Names | sapphire, AutumnVN, adrian, Mara-Li |
| [Client side block](unbound/client-side-block.js) | Hides the messages of people you pick, and those with words you pick, without blocking anyone on Discord. | Client Side Block | adrian |
| [Copy command mentions](unbound/copy-command-mentions.js) | Copies a tappable mention of the slash command that an app's message answers. | Copy Command Mentions | adrian |
| [Cron explainer](unbound/cron-explainer.js) | /cron 30 9 * * MON-FRI says when that runs, and its next runs, also in another time zone. | Cron Explainer | adrian |
| [Currency conversions](unbound/currency-conversions.js) | Shows prices in messages in your currency too, such as $25 (≈ €22.62). | Currency Conversions | adrian |
| [Custom timestamps](unbound/custom-timestamps.js) | Writes the time of messages in your own format, with another one for older messages. | Custom Timestamps | rini, nvhhr, Suffocate, Obsidian, adrian |
| [Dice roller](unbound/dice-roller.js) | /roll 2d20kh1+5 rolls dice and shows every die and the total. | Dice Roller | adrian |
| [Dictionary](unbound/dictionary.js) | Looks up English words with /define or from a message, and keeps a list of the ones you save.<br>*Different here:* A message's words are shown as a line in the chat to tap on. Without the sound of a word. | Dictionary | adrian |
| [Discord status](unbound/discord-status.js) | Tells you when Discord itself has an outage.<br>*Different here:* The note has no button to the details; /discordstatus gives the link. | Discord Status | adrian |
| [Edit diff preview](unbound/edit-diff-preview.js) | Shows which words you added and removed before an edit of a long message is saved. | Edit Diff Preview | adrian |
| [Edit messages locally](unbound/edit-messages-locally.js) | Changes the text of any message on your phone only, until you restore it.<br>*Different here:* You change the text in the message box: what you send next becomes the message's text and isn't sent. | Edit Messages Locally | mantikafasi, adrian |
| [Find reply](unbound/find-reply.js) | Jumps from a message to the first answer to it. | Find Reply | newwares, adrian |
| [Flight status](unbound/flight-status.js) | Shows where a flight in a message is now: height, speed, direction and plane.<br>*Different here:* Up to three flights of a message in one window. | Flight Status | adrian |
| [Follow-up inbox](unbound/follow-up-inbox.js) | Remembers messages you want to answer later. /follow-ups lists them, answering takes them off.<br>*Different here:* The list is a message only you see, with links to the messages. | Follow-Up Inbox | adrian |
| [Follow voice user](unbound/follow-voice-user.js) | Moves you to the voice channel a friend joins, after /follow.<br>*Different here:* Follows until you use /unfollow or close Discord. | Follow Voice User | TheArmagan, adrian |
| [Friend markers](unbound/friend-markers.js) | Marks messages of your friends with a small label next to their name. | Friend Markers | adrian |
| [Friends since](unbound/friends-since.js) | Shows the date you became friends with somebody.<br>*Different here:* In the menu of a friend's message and with /friends-since, in place of the profile. | Friends Since | Elvyra, adrian |
| [GIF paste](unbound/gif-paste.js) | Puts the link of a GIF you pick into the text box, so that you can write something with it. | GIF Paste | V, adrian |
| [Highlight replies](unbound/highlight-replies.js) | Marks answers to your messages like mentions, even without a ping.<br>*Different here:* In a colour you pick, and for answers to messages Discord has loaded. | Highlight Replies | mantikafasi, adrian |
| [Image alt text](unbound/image-alt-text.js) | Shows the descriptions people give their pictures in the message, without a tap on ALT. | Image Alt Text | adrian |
| [Kaomoji](unbound/kaomoji.js) | /happy, /smug, /crying and more send a kaomoji after your message, like /shrug. | Kaomoji | Jacob.Tm, adrian |
| [Keyword notify](unbound/keyword-notify.js) | A message with one of your words counts as one that mentions you, and /keywords lists them.<br>*Different here:* A short note and the list of /keywords, instead of an entry among your notifications. The channel you have open counts for neither. | Keyword Notify | camila314, x3rt, benjas333, adrian |
| [Last message date](unbound/last-message-date.js) | Shows when somebody last wrote in this server or to you, and goes there.<br>*Different here:* In the menu of their messages and with /last-message, in place of the profile. | Last Message Date | fres, adrian |
| [Link unshortener](unbound/link-unshortener.js) | Shows where a bit.ly or other short link leads before you open it.<br>*Different here:* A row in the message's menu instead of the link's, and the sites on the way are asked, so they see that someone looked. | Link Unshortener | adrian |
| [Map previews](unbound/map-previews.js) | Shows a small map under messages with coordinates or a link to a place on a map. | Map Previews | adrian |
| [Math notation](unbound/math-notation.js) | Shows TeX formulas in messages, such as $x^2 \le \pi$, as signs you can read. | Math Notation | adrian |
| [Mention guard](unbound/mention-guard.js) | Asks before you send a message that pings many people. | Mention Guard | adrian |
| [Mention haptics](unbound/mention-haptics.js) | Your phone gives a short tap when somebody mentions you or writes to you while Discord is open. | Mention Haptics | adrian |
| [Message burst](unbound/message-burst.js) | Adds what you send right after your last message to that message, in place of a new one. | Message Burst | port, adrian |
| [Message delivery receipts](unbound/message-delivery-receipts.js) | Marks your messages: 🕓 while they are sent, ✓ once Discord has them, ⚠ when it failed. | Message Delivery Receipts | adrian |
| [Message transcript](unbound/message-transcript.js) | Copies messages as readable text: from one to another with their menus, or a whole chat with /transcript.<br>*Different here:* You pick the two ends in the messages' menus instead of on a page of its own. | Message Transcript | adrian |
| [Minesweeper](unbound/minesweeper.js) | /minesweeper sends a game made of spoilers: tap a tile to uncover it. | Minesweeper | adrian |
| [Morse code](unbound/morse-code.js) | /morse sends Morse code, and a message in Morse can be read from its menu.<br>*Different here:* It doesn't play the code as sound or vibration. | Morse Code | adrian |
| [Necro reply warning](unbound/necro-reply-warning.js) | Asks before you reply to an old message. | Necro Reply Warning | adrian |
| [New member sprout](unbound/new-member-sprout.js) | Shows 🌱 next to people who joined the server in the last week.<br>*Different here:* The sprout is an emoji. A tap on it doesn't explain it. | New Member Sprout | adrian |
| [Poll results](unbound/poll-results.js) | Shows how a poll stands before you vote. You can still go back and vote. | Poll Results | adrian |
| [PronounDB](unbound/pronoundb.js) | Shows the pronouns people set at pronoundb.org or in their profile next to the time of their messages. | PronounDB | Tyman, TheKodeToad, V, Elvyra, adrian, eternal |
| [Quick delete](unbound/quick-delete.js) | Deletes messages at once, without Discord asking whether you are sure. | Quick Delete | The Sun, adrian |
| [Reply jump back](unbound/reply-jump-back.js) | After you tap the message an answer is about, Discord's arrow takes you back to the answer. | Reply Jump Back | adrian |
| [Role change alerts](unbound/role-change-alerts.js) | Tells you when you get or lose a role.<br>*Different here:* As a short note at the bottom of the screen. | Role Change Alerts | adrian |
| [Romanize](unbound/romanize.js) | Writes messages in other scripts in Latin letters, so that you can read them aloud.<br>*Different here:* Korean, Cyrillic and Greek are done on your phone. Messages with other scripts go to Google Translate when you press Romanize. | Romanize | adrian |
| [Run code blocks](unbound/run-code-blocks.js) | Runs the code in a message at Compiler Explorer and shows what it prints. | Run Code Blocks | adrian |
| [Sed corrections](unbound/sed-corrections.js) | Send s/typo/fix/ and your last message is corrected, like on IRC. | Sed Corrections | adrian |
| [Sensitive paste guard](unbound/sensitive-paste-guard.js) | Stops passwords, keys and tokens before you send them.<br>*Different here:* To send it all the same, send the same text again. | Sensitive Paste Guard | adrian |
| [Show hidden things](unbound/show-hidden-things.js) | Shows who is timed out and that a server's invites are paused, also when you aren't a moderator. | Show Hidden Things | Dolfies, adrian |
| [Show roles in chat](unbound/show-roles-in-chat.js) | Shows everybody's highest role as a tag next to their name in chat, in the role's color. | Show Roles In Chat | adrian |
| [Slowmode queue](unbound/slowmode-queue.js) | Write on during slow mode; your message goes out when it ends.<br>*Different here:* A note and /unqueue instead of a countdown with a button. | Slowmode Queue | adrian |
| [Song link converter](unbound/song-link-converter.js) | Opens songs and albums people link in the music service you use. | Song Link Converter | adrian |
| [Spell with reactions](unbound/spell-with-reactions.js) | /spell puts a word on a message, letter by letter, as reactions.<br>*Different here:* Pick the message in its menu and type the word with /spell; there is no preview. Without a pick it takes the newest message. | Spell With Reactions | adrian |
| [Status presets](unbound/status-presets.js) | /status keeps custom statuses to set again later.<br>*Different here:* A slash command instead of a list on Discord's "Set your status" screen. | Status Presets | i am me, adrian |
| [Tap to copy code](unbound/tap-to-copy-code.js) | Copies `code` in a message with one tap. | Tap To Copy Code | adrian |
| [Text styles](unbound/text-styles.js) | /mock, /upside, /zalgo and /smallcaps restyle your text. | Text Styles | adrian |
| [Timezones](unbound/timezones.js) | Shows what time it was for the author next to their messages. /timezone tells and sets it.<br>*Different here:* You see and set somebody's time zone with /timezone, in place of their profile. | Timezones | Syncxv, creations, adrian |
| [Tone indicators](unbound/tone-indicators.js) | Writes out what /j, /srs and other tone tags mean.<br>*Different here:* The meaning follows the tag as text instead of a pill you can tap. | Tone Indicators | justjxke, adrian |
| [Twitch live badges](unbound/twitch-live-badges.js) | Shows on the preview of a Twitch link whether the channel is live, and since when. | Twitch Live Badges | adrian |
| [Undo send](unbound/undo-send.js) | Waits a few seconds before a message goes out. Tap Undo in the chat to take it back.<br>*Different here:* Undo is a line in the chat that only you see, as Discord's own notes can't hold a button here. Files and stickers go out at once. | Undo Send | adrian |
| [Unit converter](unbound/unit-converter.js) | Adds the other unit to lengths, weights, speeds and temperatures: 5 ft (≈ 1.52 m). | Unit Converter | sadan, adrian |
| [Uwuifier](unbound/uwuifier.js) | Turns what you send into uwu speak: with /uwu, or all of it.<br>*Different here:* Switched on in the settings instead of with a button by the message box. | Uwuifier | adrian |
| [Wait for slot](unbound/wait-for-slot.js) | Joins a full voice channel as soon as somebody leaves it, after /wait-for-slot. | Wait For Slot | adrian |
| [Zip preview](unbound/zip-preview.js) | Lists the files in zip archives people send, without downloading the archive.<br>*Different here:* Loads only the list at the end of the archive, not all of it. | Zip Preview | justjxke, adrian |

This file and `index.json` are made by `node core/scripts/library.mjs`.
