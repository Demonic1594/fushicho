import type { Filter, Metro } from "./metro";

/**
 * The Discord check: which parts of Discord plugins can use on this phone.
 *
 * Discord's inside changes between versions, and a part that moved makes a
 * plugin do nothing without the user knowing why. PARTS lists every part that
 * api.discord and the library's plugins use (a test keeps it complete). The
 * check looks for each one in the running Discord:
 *
 *   found      it is there, with every function plugins call
 *   changed    it is there, but functions are missing: plugins that need them do nothing
 *   not seen   Discord hasn't loaded it. Many parts load when a screen first
 *              opens, so this alone isn't a fault; `hint` says what to open
 *
 * It only runs when someone opens its page or shares diagnostics, and it never
 * makes Discord load anything.
 */

export interface Part {
  /** As a filter's filterKey: "props:a,b", "name:X" or "store:X"; or "path:modules/…/X.tsx". */
  key: string;
  /** What plugins do with it, in plain words. */
  does: string;
  /** Functions plugins call on it, besides the names in a "props:" key. */
  methods?: string[];
  /** Where those are, when not on the part itself: "prototype" or "CloudUpload.prototype". */
  at?: string;
  /** What to open in Discord so that it loads. */
  hint?: string;
}

export type PartState = "found" | "changed" | "not seen";

export interface PartResult {
  key: string;
  does: string;
  hint: string;
  state: PartState;
  missing: string[];
  /** Names of running plugins that wait for or use it. */
  plugins: string[];
}

/** What one running plugin waited for (scope.ts), by part key. */
export interface PluginParts { found: string[]; waiting: string[]; missing: string[] }

const HOLD = "Hold a message to open its menu once.";
const FRIENDS = "Open your friends list once.";
const CALL = "Open a voice channel or a call once.";
const JUMP = "Tap a reply to jump to its message once.";

function part(key: string, does: string, methods?: string[], hint?: string, at?: string): Part {
  return { key: key, does: does, methods: methods, hint: hint, at: at };
}

export const PARTS: Part[] = [
  part("props:sendMessage,receiveMessage", "Sending, editing and deleting messages", ["editMessage", "deleteMessage", "sendBotMessage", "jumpToMessage", "fetchMessages", "getSendMessageOptionsForReply"]),
  part("props:createBotMessage", "Messages only you see"),
  part("props:Image,View", "The size of a picture", ["getSize"], undefined, "Image"),
  part("name:RowManager", "How messages look", ["generate"], "Open a channel once.", "prototype"),
  part("name:ChatManager", "Changing messages that are on screen", ["determineChangeType", "createChangeset"], "Open a channel once.", "prototype"),
  part("path:modules/messages/native/MessagesRenderer.tsx", "Taps in the chat", ["default"], "Open a channel once."),
  part("props:getOrCreate,commit", "Drawing one message on screen again", undefined, "Open a channel once."),
  part("props:_interceptors,dispatch,subscribe", "Discord's events", ["unsubscribe"]),
  part("props:createPendingReply", "Replying", ["deletePendingReply"], "Reply to a message once."),
  part("props:startEditMessage,editMessage", "Opening a message to edit it"),
  part("props:CloudUpload", "Uploading files", ["upload"], "Send a picture once.", "CloudUpload.prototype"),
  part("props:writeFile,clearFolder", "Making files"),
  part("props:addFile,popFirstFile", "Files waiting in the text box", undefined, "Pick a picture to send once."),
  part("props:getBestActiveInputForChannelId", "The text box", undefined, "Open a channel once."),
  part("path:modules/chat_input/native/accessories/ChatInputSendUtils.tsx", "The send button", ["chatInputHandleSendText"], "Send a message once."),
  part("props:getMaxMessageLength", "The length limit of messages"),
  part("props:getBuiltInCommands", "Slash commands", undefined, "Type / in a channel once."),
  part("props:openLazy,hideActionSheet", "Menus"),
  part("props:openLazy,close,show,confirm", "Questions Discord asks"),
  part("path:modules/messages/native/long_press/LongPressMessageActionSheet.tsx", "A message's menu", ["default"], HOLD),
  part("props:ActionSheetRow", "Rows in menus", undefined, HOLD),
  part("props:setString,getString", "The clipboard"),
  part("props:transitionToChannel", "Opening a channel"),
  part("props:getAPIBaseURL,get,post", "Discord's own API"),
  part("props:startTyping,stopTyping", "\"… is typing\""),
  part("props:addReaction,removeReaction", "Reactions"),
  part("props:hasOnlySimpleEmbed,isSingleLinkContent", "Hiding a picture's link", undefined, "Open a channel once."),
  part("props:isMoment,relativeTimeRounding", "Times as text"),
  part("props:intl,t", "Discord's own texts"),
  part("props:getSystemLocale,intl", "Your phone's region"),
  part("props:getPollState,updatePollState", "Polls", undefined, "Open a channel with a poll once."),
  part("props:isRawMessageMentioned", "Whether a message mentions you"),
  part("props:triggerHapticFeedback", "Taps you feel"),
  part("props:useInvitesDisabledPermission", "Paused invites", undefined, "Open a server's invites once."),
  part("props:call,ring,stopRinging", "Calls", undefined, CALL),
  part("props:selectVoiceChannel,selectChannel", "Joining voice channels"),
  part("props:Timeout", "Timers of calls"),
  part("props:joinGuild,waitForGuild", "Joining servers"),
  part("props:updateGuildNotificationSettings", "A server's notification settings"),
  part("props:toggleShowAllChannels", "Showing all channels of a server"),
  part("props:createFriendInvite", "Friend invites", ["getAllFriendInvites", "revokeFriendInvites"], FRIENDS),
  part("props:CustomStatusSetting", "Your custom status"),
  part("props:StatusSetting", "Your online status"),
  part("props:ShowCurrentGame", "Whether others see what you play"),
  part("props:createChannelRecordFromServer,ChannelRecordBase", "How forums look at first", ["getDefaultLayout", "getDefaultSortOrder"], undefined, "ChannelRecordBase.prototype"),
  part("props:WELCOME_STICKERS", "The stickers that say hello"),
  part("props:createMessageRecord,updateMessageRecord", "Messages as Discord keeps them"),
  part("props:cancelFriendRequest,addRelationship", "Friend requests you sent", undefined, FRIENDS),
  part("props:fetchAssetIds,getAssetIds", "Pictures in your activity"),
  part("path:modules/messages/isSpam.tsx", "Hiding likely spam", ["isSpam", "isSpammer"], JUMP),
  part("path:modules/messages/validateJumpWithAlert.tsx", "Jumping to messages of blocked people", ["default"], JUMP),
  part("path:modules/people/hooks/useFriendRequestCounts.tsx", "The number of friend requests", ["getIncomingFriendRequestCount", "useIncomingFriendRequestCount"], FRIENDS),
  part("path:modules/message_request/hooks/useMessageRequestsCount.tsx", "The number of message requests", ["useMessageRequestsCount"], "Open your messages once."),
  part("path:modules/suspicious_downloads/SuspiciousDownloadUtils.tsx", "Warnings about downloads", ["isSuspiciousDownload"], "Tap a file in a chat once."),
  part("store:UserStore", "People", ["getCurrentUser", "getUser"]),
  part("store:UserProfileStore", "Profiles", ["getUserProfile", "getGuildMemberProfile"], "Open someone's profile once."),
  part("store:PendingReplyStore", "The message you are replying to", ["getPendingReply"]),
  part("store:RelationshipStore", "Friends and blocked people", ["getFriendIDs", "isBlocked", "isFriend", "getPendingCount", "getRelationshipType", "getMutableRelationships", "getSince"]),
  part("store:PresenceStore", "Who is online and what they play", ["getActivities", "getClientStatus"]),
  part("store:ChannelStore", "Channels", ["getChannel", "getMutableGuildChannelsForGuild", "getMutablePrivateChannels", "getDMFromUserId"]),
  part("store:VoiceStateStore", "Who is in which voice channel", ["getVoiceStatesForChannel", "getVoiceStateForUser"]),
  part("store:EmojiStore", "Emojis", ["getGuildEmoji", "searchWithoutFetchingLatest", "getDisambiguatedEmojiContext"]),
  part("store:ReferencedMessageStore", "The messages that answers are about", ["getMessageByReference"]),
  part("store:UserAffinitiesV2Store", "People you are often in touch with", ["getUserAffinities"]),
  part("store:SelectedChannelStore", "The open channel", ["getChannelId", "getVoiceChannelId"]),
  part("store:GuildChannelStore", "A server's channel list", ["getChannels"]),
  part("store:ActiveJoinedThreadsStore", "Your threads", ["getActiveJoinedThreadsForGuild"]),
  part("store:GuildStore", "Servers", ["getGuild", "getGuilds"]),
  part("store:SelectedGuildStore", "The open server", ["getGuildId"]),
  part("store:GuildAvailabilityStore", "Servers that are down", ["isUnavailable"]),
  part("store:GuildMemberStore", "Members of servers", ["getMember", "getMembers"]),
  part("store:GuildMemberCountStore", "Member counts", ["getMemberCount"]),
  part("store:GuildRoleStore", "Roles", ["getRolesSnapshot"]),
  part("store:DraftStore", "Messages you began and did not send", ["getState"]),
  part("store:UserGuildSettingsStore", "Your settings per server", ["isOptInEnabled"]),
  part("store:PermissionStore", "What you may do in a channel", ["can"]),
  part("store:ThemeStore", "Whether Discord is light or dark"),
  part("store:MessageStore", "Loaded messages", ["getMessage", "getMessages"]),
  part("store:ReadStateStore", "What you have read", ["hasUnread", "lastMessageId"]),
  part("store:SlowmodeStore", "Slow mode", ["isChannelOnCooldown", "getSlowmodeCooldownGuess"], "Open a channel once."),
  part("store:MaskedLinkStore", "Trusted links", ["isTrustedDomain"]),
  part("store:MessageRequestStore", "Message requests", ["getMessageRequestsCount"]),
  part("store:SpamMessageRequestStore", "Message requests marked as spam", ["getSpamChannelsCount"]),
  part("store:NetworkStore", "Whether you use mobile data", ["getType"]),
  part("store:SpotifyStore", "What you play on Spotify", ["getTrack"]),
];

/** "How messages look", or the key itself for a part the list doesn't have (a plugin's own). */
export function partName(key: string): string {
  const p = PARTS.filter(function (x) { return x.key === key; })[0];
  return p ? p.does : key.slice(key.indexOf(":") + 1);
}

function filterOf(metro: Metro, kind: string, name: string): Filter {
  const f = metro.filters;
  return kind === "store" ? f.byStoreName(name) : kind === "name" ? f.byName(name) : f.byProps.apply(null, name.split(","));
}

/** Looks for one part among what Discord has loaded; "not seen" also when looking fails. */
function check(metro: Metro, p: Part): { state: PartState; missing: string[] } {
  const kind = p.key.slice(0, p.key.indexOf(":"));
  const name = p.key.slice(kind.length + 1);
  let missing: string[];
  try {
    let target = kind === "path" ? metro.findByPath(name) : metro.find(filterOf(metro, kind, name));
    if (target === undefined || target === null) return { state: "not seen", missing: [] };
    if (p.at) p.at.split(".").forEach(function (step) { target = target === undefined || target === null ? undefined : target[step]; });
    // Components are objects at times (memo): there it is enough that something is there.
    missing = (p.methods || []).filter(function (m) { return !target || target[m] === undefined || target[m] === null; });
  } catch (_) {
    return { state: "not seen", missing: [] };
  }
  return { state: missing.length ? "changed" : "found", missing: missing };
}

/** Every part's state now. `running` is what the running plugins wait for, by plugin name. */
export function checkParts(metro: Metro, running: Array<{ name: string; parts: PluginParts }>): PartResult[] {
  return PARTS.map(function (p) {
    const c = check(metro, p);
    return {
      key: p.key, does: p.does, hint: p.hint || "", state: c.state, missing: c.missing,
      plugins: running.filter(function (r) { return r.parts.found.indexOf(p.key) !== -1 || r.parts.waiting.indexOf(p.key) !== -1; }).map(function (r) { return r.name; }),
    };
  });
}
