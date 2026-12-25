// A small stand-in for the parts of Discord that api.discord (src/discord.ts)
// and the library plugins use: messages, stores, Flux, chat rows, the
// long-press menu, uploads, slash commands, typing, the clipboard and REST.
// Shapes follow what plugins that work on current Discord builds rely on
// (docs/plugin-library.md, "Discord parts"); it is not Discord's code.
import { join } from "node:path";
import { createWorld, DEFAULT_NATIVE, repoRoot } from "./harness.mjs";
import { IDS } from "./bundle.mjs";

const STATE = `
  require(5000);
  var D = __test.discord;
  function record(name) { return function () { D.calls.push([name].concat(Array.prototype.slice.call(arguments))); return Promise.resolve({ ok: true, body: {} }); }; }
`;

const SETUP = `
  __test.discord = {
    calls: [], sent: [], edited: [], local: [], deleted: [], dispatched: [], uploads: [], inserted: [], copied: null, typing: [],
    me: "100",
    users: { "100": { id: "100", username: "me", globalName: "Me" }, "200": { id: "200", username: "ada", globalName: "Ada" }, "300": { id: "300", username: "bob", globalName: null, bot: true, discriminator: "1234" } },
    channels: {
      "10": { id: "10", type: 0, guild_id: "1", name: "general", topic: "Talk" },
      "11": { id: "11", type: 0, guild_id: "1", name: "off-topic", nsfw_: true },
      "20": { id: "20", type: 1, guild_id: null, name: "", recipients: ["200"] },
      "30": { id: "30", type: 3, guild_id: null, name: "Friends", recipients: ["200", "300"], ownerId: "200" },
    },
    guilds: { "1": { id: "1", name: "Home", ownerId: "200", icon: "abc", banner: null, premiumTier: 2, roles: { "1": { id: "1", name: "@everyone", color: 0, position: 0 }, "77": { id: "77", name: "Mods", color: 0xff0000, position: 5 } } } },
    messages: {}, members: { "1:200": { userId: "200", nick: "Countess", roles: ["77"], colorString: "#ff0000", joinedAt: "2020-01-02T03:04:05.000Z" }, "1:100": { userId: "100", nick: null, roles: [] } },
    channelId: "10", guildId: "1", blocked: {}, ignored: {}, friends: { "200": "2021-05-06T00:00:00.000Z" }, unread: {}, drafts: {}, permissions: true,
  };
`;

const store = (name, body) => `${STATE}
  function Store() { this._dispatchToken = "ID_${name}"; }
  Store.prototype.getName = function () { return "${name}"; };
  Store.prototype.addChangeListener = function () {};
  Store.prototype.emitChange = function () { D.emitted = (D.emitted || []).concat("${name}"); if (D.view && "${name}" === "MessageStore") D.view.update(); };
  var P = Store.prototype;
  ${body}
  module.exports = new Store();`;

/** A module Discord names by its source file, as "path:…" finds it. */
export const atPath = (id, path, code) => ({ id, code: `var t = require(4999); ${code}; t.fileFinishedImporting(${JSON.stringify(path)});` });

export const DISCORD_MODULES = [
  { id: 4999, code: "exports.fileFinishedImporting = function () {};" },
  { id: 5000, code: SETUP },
  { id: 5001, code: `${STATE}
    module.exports = {
      // Discord 357.17 reads options.nonce without looking whether there are options.
      sendMessage: function (channelId, message, wait, options) { if (!options) return Promise.reject(new TypeError("Cannot read property 'nonce' of undefined")); D.sent.push({ channelId: channelId, content: message.content, message: message, options: options }); return Promise.resolve({ body: { id: "9" } }); },
      receiveMessage: record("receiveMessage"),
      editMessage: function (channelId, id, message) { D.edited.push({ channelId: channelId, id: id, content: message.content }); return Promise.resolve({}); },
      deleteMessage: function (channelId, id, local) { D.deleted.push([channelId, id, local]); return Promise.resolve({}); },
      sendBotMessage: function (channelId, content) { D.local.push({ channelId: channelId, content: content }); },
      startEditMessage: record("startEditMessage"),
      fetchMessages: record("fetchMessages"),
      getSendMessageOptionsForReply: function (reply) { return reply ? { messageReference: { channel_id: reply.channel.id, message_id: reply.message.id } } : {}; },
      jumpToMessage: record("jumpToMessage"),
    };` },
  { id: 5002, code: `${STATE}
    function Dispatcher() { this._interceptors = []; this._subs = {}; }
    Dispatcher.prototype.dispatch = function (a) { D.dispatched.push(a); (this._subs[a.type] || []).slice().forEach(function (f) { f(a); }); if (D.view) D.view.event(a); return Promise.resolve(); };
    Dispatcher.prototype.subscribe = function (t, f) { (this._subs[t] = this._subs[t] || []).push(f); };
    Dispatcher.prototype.unsubscribe = function (t, f) { this._subs[t] = (this._subs[t] || []).filter(function (x) { return x !== f; }); };
    module.exports = new Dispatcher();
    D.flux = module.exports;` },
  { id: IDS.userStore, code: store("UserStore", `P.getCurrentUser = function () { return D.users[D.me]; }; P.getUser = function (id) { return D.users[id]; };`) },
  { id: 5003, code: store("ChannelStore", `P.getChannel = function (id) { return D.channels[id]; }; P.getDMFromUserId = function (id) { return id === "200" ? "20" : undefined; }; P.getMutableGuildChannelsForGuild = function (g) { var o = {}; Object.keys(D.channels).forEach(function (k) { if (D.channels[k].guild_id === g) o[k] = D.channels[k]; }); return o; }; P.getMutablePrivateChannels = function () { var o = {}; Object.keys(D.channels).forEach(function (k) { if (!D.channels[k].guild_id) o[k] = D.channels[k]; }); return o; };`) },
  { id: 5004, code: store("MessageStore", `P.hasPresent = function (c) { return !(D.notLoaded || {})[c]; }; P.getMessage = function (c, id) { return D.messages[id]; }; P.getMessages = function (c) { return { hasMoreAfter: !!D.scrolledUp, hasMoreBefore: !D.complete, _array: Object.keys(D.messages).map(function (k) { return D.messages[k]; }).filter(function (m) { return m.channel_id === c; }) }; };`) },
  { id: 5005, code: store("GuildStore", `P.getGuild = function (id) { return D.guilds[id]; }; P.getGuilds = function () { return D.guilds; };`) },
  { id: 5006, code: store("SelectedChannelStore", `P.getChannelId = function () { return D.channelId; }; P.getVoiceChannelId = function () { return D.voiceChannelId || null; };`) },
  { id: 5007, code: store("SelectedGuildStore", `P.getGuildId = function () { return D.guildId; };`) },
  { id: 5008, code: store("RelationshipStore", `P.getRelationshipType = function (id) { return D.friends[id] ? 1 : (D.relations || {})[id] || 0; }; P.isBlocked = function (id) { return !!D.blocked[id]; }; P.isIgnored = function (id) { return !!D.ignored[id]; }; P.isFriend = function (id) { return !!D.friends[id]; }; P.getSince = function (id) { return D.friends[id]; }; P.getFriendIDs = function () { return Object.keys(D.friends); }; P.getPendingCount = function () { return 3; }; P.getNickname = function (id) { return (D.friendNames || {})[id]; };`) },
  { id: 5009, code: store("GuildMemberStore", `P.getMember = function (g, u) { return D.members[g + ":" + u]; }; P.getMembers = function (g) { return Object.keys(D.members).filter(function (k) { return k.indexOf(g + ":") === 0; }).map(function (k) { return D.members[k]; }); }; P.getMemberIds = function (g) { return P.getMembers(g).map(function (m) { return m.userId; }); }; P.getNick = function (g, u) { var m = D.members[g + ":" + u]; return m && m.nick; };`) },
  { id: 5010, code: store("ReadStateStore", `P.hasUnread = function (id) { return !!D.unread[id]; }; P.lastMessageId = function (id) { return D.unread[id] || null; };`) },
  { id: 5011, code: store("GuildChannelStore", `P.getChannels = function (g) { return { SELECTABLE: Object.keys(D.channels).filter(function (k) { return D.channels[k].guild_id === g; }).map(function (k) { return { channel: D.channels[k] }; }), VOCAL: (D.vocal || []).map(function (c) { return { channel: c }; }) }; };`) },
  { id: 5012, code: store("MaskedLinkStore", `P.isTrustedDomain = function (u) { return false; }; P.isTrustedProtocol = function (u) { return false; };`) },
  { id: 5013, code: store("SpotifyStore", `P.getTrack = function () { return D.track || null; };`) },
  { id: 5014, code: store("UserProfileStore", `P.getUserProfile = function (id) { return (D.profiles || {})[id]; }; P.getGuildMemberProfile = function (u, g) { return (D.memberProfiles || {})[g + ":" + u]; };`) },
  { id: 5015, code: store("PermissionStore", `P.can = function () { return D.permissions; };`) },
  { id: 5016, code: store("DraftStore", `P.getDraft = function (id) { return D.drafts[id] || ""; };`) },
  { id: 5017, code: store("MessageRequestStore", `P.getMessageRequestsCount = function () { return 4; };`) },
  { id: 5018, code: store("VoiceStateStore", `P.getVoiceStatesForChannel = function (c) { var all = D.voice || {}, o = {}; Object.keys(all).forEach(function (id) { if (!all[id].channelId || all[id].channelId === c) o[id] = all[id]; }); return o; }; P.getVoiceStateForUser = function (id) { return (D.voice || {})[id]; };`) },
  { id: 5019, code: store("PresenceStore", `P.getClientStatus = function (id) { return (D.clients || {})[id]; }; P.getStatus = function (id) { return "online"; }; P.getActivities = function () { return []; };`) },
  { id: 5020, code: `${STATE}
    Object.defineProperty(exports, "__esModule", { value: true });
    function RowManager() {}
    RowManager.prototype.generate = function (data) {
      if (data.rowType !== 1) return { rowType: data.rowType, text: data.text };
      var m = data.message;
      var text = data.renderContentOnly ? "" : m.content;
      // Seen on Discord 357.17: a message grouped under the one above (noTime) has no time and no picture,
      // a system row like "joined the server" (type 7) no name and no time. "edited" is a word or "".
      var ref = m.messageReference && D.messages[m.messageReference.message_id];
      // A bot's tag; the server's news and messages of Discord itself have one of their own.
      var tag = m.flags & 2 ? "SERVER" : m.author.bot ? "APP" : undefined;
      return { rowType: 1, message: {
        tagText: tag, tagVerified: !!m.author.system, id: m.id, channelId: m.channel_id, authorId: m.author.id, username: m.type === 7 ? undefined : m.nick || m.author.globalName || m.author.username, usernameColor: -1, roleColor: m.colorString ? -65536 : undefined, referencedMessage: ref ? { message: { username: ref.author.globalName, authorId: ref.author.id } } : undefined, timestamp: m.noTime || m.type === 7 ? undefined : "Today at 12:00", edited: m.editedTimestamp ? "edited" : "",
        content: m.nodes || (text ? [{ type: "text", content: text }] : []), embeds: (m.embeds || []).slice(), attachments: (m.attachments || []).map(function (a) { var o = {}; for (var k in a) o[k] = a[k]; if (a.flags & 8) { o.isSpoiler = true; o.spoiler = "SPOILER"; } return o; }), reactions: (m.reactions || []).slice(), messageSnapshots: m.messageSnapshots && m.messageSnapshots.map(function (s) { return { message: { content: s.message.nodes || [{ type: "text", content: s.message.content }], attachments: (s.message.attachments || []).slice(), embeds: (s.message.embeds || []).slice() } }; }), avatarURL: m.noTime ? undefined : "https://cdn.discordapp.com/avatars/1/a_b.webp?size=480", state: "SENT",
      } };
    };
    exports.default = RowManager;
    D.RowManager = RowManager;` },
  // Discord's cache of a channel's messages: "update" makes a new list, "commit" puts it in place.
  { id: 5039, code: `${STATE}
    function ChannelMessages(channelId, list) { this.channelId = channelId; this._array = list; }
    var P = ChannelMessages.prototype;
    P.get = function (id) { return this._array.filter(function (m) { return m.id === id; })[0]; };
    P.has = function (id) { return !!this.get(id); };
    P.update = function (id, fn) { return new ChannelMessages(this.channelId, this._array.map(function (m) { return m.id === id ? fn(m) : m; })); };
    P.remove = function (id) { return new ChannelMessages(this.channelId, this._array.filter(function (m) { return m.id !== id; })); };
    ChannelMessages.get = function (c) { return new ChannelMessages(c, Object.keys(D.messages).map(function (k) { return D.messages[k]; }).filter(function (m) { return m.channel_id === c; })); };
    ChannelMessages.getOrCreate = ChannelMessages.get;
    ChannelMessages.commit = function (l) { D.commits = (D.commits || 0) + 1; Object.keys(D.messages).forEach(function (k) { if (D.messages[k].channel_id === l.channelId && !l.has(k)) delete D.messages[k]; }); l._array.forEach(function (m) { D.messages[m.id] = m; }); };
    module.exports = ChannelMessages;` },
  // What an open chat does on every change of its messages, as in Discord 357.17: each row is built, but
  // only those whose message is new, gone or different from the one drawn before go to the phone's list.
  { id: 5040, code: `${STATE}
    Object.defineProperty(exports, "__esModule", { value: true });
    var NOOP = 0, INSERT = 1, UPDATE = 2, REMOVE = 3;
    function ChatManager() { this._messages = null; this._rows = []; }
    var P = ChatManager.prototype;
    P.setup = function (messages) { this.messages = messages; this.rows = []; };
    P.determineChangeType = function (o) {
      if (!this._messages) return NOOP;
      var old = this._messages.filter(function (m) { return m.id === o.message.id; })[0];
      if (!old) return INSERT;
      return o.forceRender || JSON.stringify(old) !== JSON.stringify(o.message) ? UPDATE : NOOP;
    };
    P.createRow = function (row) { this.rows.push(row); };
    P.createChangeset = function () {
      var first = !this._messages, now = this.rows, out = first ? now : now.filter(function (r) { return r.changeType !== NOOP; });
      if (!first) this._rows.forEach(function (r) { if (!now.some(function (n) { return n.message.id === r.message.id; })) out.push({ changeType: REMOVE, message: { id: r.message.id } }); });
      this._messages = this.messages; this._rows = now;
      return out;
    };
    exports.default = ChatManager;
    D.ChatManager = ChatManager;` },
  // The phone's list: it gets the changed rows as JSON text, and some plugins change that.
  { id: 5041, code: `${STATE}
    module.exports = { getConstants: function () { return {}; }, updateRows: function (tag, rows) { if (D.shown) D.shown(JSON.parse(rows)); } };
    D.nativeList = module.exports;` },
  // The chat itself: a memo component that hands the phone's list what to do on taps. It stays on screen, so it is made once.
  atPath(5044, "modules/messages/native/MessagesRenderer.tsx", `${STATE}
    var React = require(${IDS.react}), handlers = {};
    ["onTapLink", "onTapImage", "onTapInlineCode", "onTapMessageReply"].forEach(function (k) { handlers[k] = function (e) { D.tapped.push([k, e.nativeEvent]); }; });
    D.tapped = [];
    function Messages(p) { return React.createElement("Fragment", null, [React.createElement("Chat", Object.assign({ key: "chat" }, handlers)), React.createElement("Tracker", { key: "t" })]); }
    exports.default = { type: Messages, compare: null };
    D.chatElement = function () { return D.drawnChat = exports.default.type({}).props.children[0]; }`),
  { id: 5021, code: `${STATE}
    module.exports = { openLazy: function (p, key, props) { D.sheet = { promise: p, key: key, props: props }; }, hideActionSheet: function (key) { D.calls.push(["hideActionSheet", key]); } };` },
  { id: 5022, code: `
    var React = require(${IDS.react});
    function ActionSheetRow(p) { return React.createElement("ActionSheetRow", p); }
    ActionSheetRow.Icon = function ActionSheetRowIcon(p) { return React.createElement("ActionSheetRowIcon", p); };
    function ActionSheetRowGroup(p) { return React.createElement("ActionSheetRowGroup", p); }
    ActionSheetRow.Group = ActionSheetRowGroup;
    module.exports = { ActionSheetRow: ActionSheetRow, ActionSheetRowGroup: ActionSheetRowGroup };` },
  { id: 5023, code: `module.exports = { getBuiltInCommands: function (type) { return [{ name: "shrug", type: 1 }]; } };` },
  { id: 5024, code: `${STATE} module.exports = { startTyping: function (c) { D.typing.push(c); }, stopTyping: function () {} };` },
  { id: 5025, code: `${STATE} module.exports = { createPendingReply: record("createPendingReply"), deletePendingReply: record("deletePendingReply") };` },
  { id: 5026, code: `${STATE}
    // "spoiler" is what makes a file a spoiler (is_spoiler in the request); its name decides nothing.
    function CloudUpload(file) { this.filename = file.filename; this.mimeType = file.mimeType; this.item = file; if (!file.old) this.spoiler = false; }
    CloudUpload.prototype.upload = function () { D.uploads.push(this.filename); D.uploaded = { filename: this.filename, spoiler: this.spoiler }; return Promise.resolve(); };
    module.exports = { CloudUpload: CloudUpload };` },
  { id: 5027, code: `${STATE} module.exports = { setString: function (s) { D.copied = s; }, getString: function () { return Promise.resolve(D.copied || ""); } };` },
  { id: 5028, code: `${STATE}
    function verb(name) { return function (o) { D.calls.push(["http." + name, o]); var r = D.http && D.http(name, o); return r instanceof Error ? Promise.reject(r) : Promise.resolve(r || { ok: true, status: 200, body: {} }); }; }
    module.exports = { getAPIBaseURL: function () { return "https://discord.com/api/v9"; }, get: verb("get"), post: verb("post"), put: verb("put"), patch: verb("patch"), del: verb("del") };
    // Discord's own code calls these, never the ones above.
    module.exports.HTTP = { get: verb("get"), post: verb("post"), put: verb("put"), patch: verb("patch"), del: verb("del") };` },
  { id: 5029, code: `${STATE} module.exports = { getBestActiveInputForChannelId: function (c) { return { insertText: function (t) { D.inserted.push([c, t]); } }; } };` },
  { id: 5030, code: `${STATE} module.exports = { transitionToGuild: record("transitionToGuild"), transitionToChannel: record("transitionToChannel") };` },
  { id: 5031, code: `${STATE} module.exports = { selectVoiceChannel: record("selectVoiceChannel"), selectChannel: record("selectChannel") };` },
  { id: 5032, code: `${STATE} module.exports = { call: record("call"), ring: record("ring"), stopRinging: record("stopRinging") };` },
  { id: 5033, code: `${STATE} module.exports = { updateGuildNotificationSettings: record("updateGuildNotificationSettings") };` },
  { id: 5034, code: `${STATE} module.exports = { fetchAssetIds: function (app, keys) { return Promise.resolve(keys.map(function (k) { return "mp:" + app + "/" + k; })); }, getAssetIds: function () { return []; } };` },
  { id: 5035, code: store("SlowmodeStore", `P.getSlowmodeCooldownGuess = function () { return D.cooldown || 0; }; P.isChannelOnCooldown = function () { return (D.cooldown || 0) > 0; };`) },
  { id: 5036, code: store("GuildAvailabilityStore", `P.isUnavailable = function (id) { return !!(D.unavailable || {})[id]; };`) },
  { id: 5037, code: `${STATE} module.exports = { toggleShowAllChannels: record("toggleShowAllChannels") };` },
  { id: 5043, code: store("PendingReplyStore", `P.getPendingReply = function (c) { return (D.replies || {})[c]; };`) },
  { id: 5042, code: `module.exports = { createBotMessage: function (o) { return { id: "-1", type: 0, flags: 64, channel_id: o.channelId, content: o.content, embeds: o.embeds || [], attachments: [], author: { id: "1", username: "Clyde", bot: true }, state: "SENT" }; } };` },
  { id: 5038, code: store("UserGuildSettingsStore", `P.isOptInEnabled = function () { return true; };`) },
];
const requires = (without = []) => DISCORD_MODULES.map((m) => m.id).filter((id) => !without.includes(id)).map((id) => `require(${id});`).join("");

const CHAT_VIEW = `
  var list = new D.ChatManager(), builder = new D.RowManager();
  D.shown = function (rows) { rows.forEach(function (r) { if (r.changeType === 3) delete chat.rows[r.message.id]; else chat.rows[r.message.id] = r; }); };
  function here() { return Object.keys(D.messages).map(function (k) { return D.messages[k]; }).filter(function (m) { return m.channel_id === channelId; }); }
  D.view = {
    update: function () {
      list.setup(here());
      here().forEach(function (m) {
        var type = list.determineChangeType({ message: m, updateMessageIds: new Set(), forceRender: false });
        list.createRow(Object.assign(builder.generate({ rowType: 1, message: m }), { changeType: type }));
      });
      var changed = list.createChangeset();
      if (!changed.length) return;
      chat.changes.push(changed.map(function (r) { return [r.changeType, r.message.id]; }));
      if (D.nativeList) D.nativeList.updateRows(1, JSON.stringify(changed), false);
      else D.shown(changed);
    },
    event: function (a) {
      var m = a.message;
      // A new message takes the place of one whose id is its nonce, as when your own was sent.
      if (a.type === "MESSAGE_CREATE" && m.nonce && D.messages[m.nonce]) delete D.messages[m.nonce];
      if (a.type === "MESSAGE_CREATE" || a.type === "MESSAGE_UPDATE") D.messages[m.id] = Object.assign({}, D.messages[m.id] || { type: 0, flags: 0, embeds: [], attachments: [], reactions: [], mentions: [] }, m);
      else if (a.type === "MESSAGE_DELETE") delete D.messages[a.id];
      else if (a.type === "MESSAGE_DELETE_BULK") a.ids.forEach(function (id) { delete D.messages[id]; });
      else return;
      D.view.update();
    },
  };
`;

export const libraryFile = (id) => join(repoRoot, "plugins", "library", id.slice(0, id.indexOf("-")), id.slice(id.indexOf("-") + 1) + ".js");

/**
 * A booted world with Discord's chat parts. `plugin(api)` registers a plugin
 * with that start function as "probe"; `library` loads that library plugin
 * (with `settings` as its saved settings) and turns it on. `also` turns on more
 * library plugins next to it: { id: settings }. `without`: modules left out, by number.
 * `vendetta`: plugin files of Vendetta plugins (helpers/vendetta.mjs, installed()).
 */
export async function discordWorld(o = {}) {
  const id = o.library || "probe";
  const also = o.also || {};
  const native = { ...DEFAULT_NATIVE, config: { ...DEFAULT_NATIVE.config, plugins: { disabled: [], enabled: [id, ...Object.keys(also)], settings: { [id]: o.settings || {}, ...also } } } };
  const w = createWorld({ native }).loadCore();
  if (o.library) {
    if (!w.fushicho.plugins.list().some((p) => p.id === id)) w.loadPlugin(libraryFile(id));
  } else {
    w.fushicho.plugins.register({ id: "probe", settings: o.page, start(api) { w.api = api; if (o.plugin) return o.plugin(api); } });
  }
  for (const other of Object.keys(also)) if (!w.fushicho.plugins.list().some((p) => p.id === other)) w.loadPlugin(libraryFile(other));
  for (const v of o.vendetta || []) w.run(v.text, v.file);
  if (o.fetch) w.T.fetch = o.fetch;
  const REQUIRES = requires(o.without);
  w.boot({ extraModules: [...DISCORD_MODULES.filter((m) => !(o.without || []).includes(m.id)), ...(o.modules || [])], mainExtra: (o.fetch ? "globalThis.fetch = __test.fetch;" : "") + (o.late ? "" : REQUIRES) + (o.modules || []).map((m) => `require(${m.id});`).join("") + (o.setup || "") });
  if (o.late) w.loadDiscord = () => w.run(REQUIRES.replace(/require/g, "__r"));
  await w.settle();
  const D = w.D = w.T.discord;
  w.find = (name) => D && w.run(`(function(){ return fushicho.metro.findByProps(${JSON.stringify(name)}); })()`);
  /** Sends a message as Discord's composer does. */
  w.send = async (content, options = {}, channelId = "10") => {
    const before = D.sent.length;
    const result = await w.find("sendMessage").sendMessage(channelId, { content, tts: false, invalidEmojis: [], validNonShortcutEmojis: [] }, undefined, options);
    await w.settle();
    w.sendResult = result;
    return D.sent.length > before ? D.sent[D.sent.length - 1].content : null;
  };
  w.edit = async (content, id2 = "501") => {
    await w.find("sendMessage").editMessage("10", id2, { content });
    await w.settle();
    return D.edited.length ? D.edited[D.edited.length - 1].content : null;
  };
  /** A message as Discord's store keeps it; also put in the store. */
  w.message = (m = {}) => {
    const { author, ...rest } = m;
    const msg = w.run("({})");
    Object.assign(msg, { id: "500", channel_id: "10", content: "hello", type: 0, flags: 0, embeds: [], attachments: [], reactions: [], mentions: [], timestamp: new Date("2024-03-05T14:07:09Z"), editedTimestamp: null }, rest);
    msg.author = typeof author === "object" ? author : D.users[author || "200"];
    D.messages[msg.id] = msg;
    return msg;
  };
  /**
   * Opens the channel's chat on screen. Returns what the phone's list shows, by message id:
   * `rows`, and `changes`, the updates it was sent. Events change the messages from then on.
   */
  w.openChat = (channelId = "10") => {
    w.run("(function (D, channelId, chat) {" + CHAT_VIEW + "})")(D, channelId, (w.chat = { rows: {}, changes: [] }));
    D.view.update();
    w.chat.changes.length = 0;
    return w.chat;
  };
  /** A tap in the chat, as the phone reports it: `prop` such as "onTapLink". Returns what reached Discord's own code. */
  w.tap = async (prop, nativeEvent) => {
    const before = D.tapped.length;
    (D.drawnChat || D.chatElement()).props[prop]({ nativeEvent });
    await w.settle();
    return Array.from(D.tapped).slice(before).map((t) => t[1]);
  };
  /** The chat row Discord would draw for a message. */
  w.row = (m, extra = {}) => new D.RowManager().generate({ rowType: 1, message: m.id ? m : w.message(m), ...extra });
  w.rowText = (m) => textOf(w.row(m).message.content);
  /** What Discord itself asks its API for. */
  w.request = (verb, request) => w.find("getAPIBaseURL").HTTP[verb](request);
  /** Lets an open chat draw what is due. */
  w.draw = async () => { for (let i = 0; i < 4; i++) { w.tick(100); await w.settle(); } };
  w.dispatch = (action) => { D.flux.dispatch(action); return w.settle(); };
  /** Runs a slash command; `args` by option name. Resolves to what was sent or shown; `cards` when there were any. */
  w.command = async (name, args = {}, channelId = "10") => {
    const c = w.find("getBuiltInCommands").getBuiltInCommands(1).find((x) => x.name === name);
    if (!c) throw new Error("no command /" + name);
    const sent = D.sent.length;
    const local = D.local.length;
    const calls = D.calls.length;
    c.execute(Object.keys(args).map((k) => ({ name: k, type: 3, value: args[k] })), { channel: D.channels[channelId], guild: D.guilds["1"] });
    await w.settle(12);
    const cards = Array.from(D.calls).slice(calls).filter((c) => c[0] === "receiveMessage").flatMap((c) => JSON.parse(JSON.stringify(c[2].embeds)));
    return { sent: Array.from(D.sent).slice(sent).map((s) => s.content), local: Array.from(D.local).slice(local).map((s) => s.content), ...(cards.length ? { cards } : {}) };
  };
  w.commands = () => [...w.find("getBuiltInCommands").getBuiltInCommands(1)].map((c) => c.name).filter((n) => n !== "shrug");
  /** Opens the long-press menu of a message; returns our rows by label. */
  w.menu = async (m, o2 = {}) => {
    const msg = m.id ? m : w.message(m);
    const Sheet = w.run(`(function () {
      var React = __r(${IDS.react}), S = __r(5022);
      function Inner(p) { return React.createElement("Sheet", null, [React.createElement(S.ActionSheetRowGroup, { key: "g" }, [React.createElement(S.ActionSheetRow, { key: "r", label: "Reply" })])]); }
      ${o2.deep ? "function Outer(p) { return React.createElement(Inner, p); } return { default: Outer };" : "return { default: Inner };"}
    })()`);
    w.find("openLazy").openLazy(w.run("(function (m) { return Promise.resolve(m); })")(Sheet), "MessageLongPressActionSheet", { message: msg });
    await w.settle();
    let tree = Sheet.default({ message: msg });
    while (tree && typeof tree.type === "function") tree = tree.type(tree.props);
    const rows = {};
    (function walk(n) {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return void n.forEach(walk);
      const name = n.type && (n.type.displayName || n.type.name);
      if (name === "ActionSheetRow") rows[n.props.label] = n.props;
      if (n.props) walk(n.props.children);
    })(tree);
    delete rows.Reply;
    w.press = async (label) => { if (!rows[label]) throw new Error("no menu row " + label + " in " + Object.keys(rows).join(", ")); rows[label].onPress(); await w.settle(8); };
    return rows;
  };
  w.alerts = () => w.T.alerts;
  w.answer = async (yes) => { const a = w.T.alerts[w.T.alerts.length - 1]; a.buttons[yes ? a.buttons.length - 1 : 0].onPress(); await w.settle(8); };
  w.toasts = () => Array.from(w.T.toasts);
  /** Lets `ms` pass, second by second, with what each second starts. */
  w.pass = async (ms) => { for (let t = 0; t < ms; t += 1000) { w.tick(1000); await w.settle(); } };
  /** The same with the phone's clock going along, which `pass` leaves alone. */
  w.wait = async (ms) => {
    w.run("(function (ms) { var was = Date.now; Date.now = function () { return was() + ms; }; })")(ms);
    await w.pass(ms);
  };
  w.stop = () => w.fushicho.plugins.stop(id);
  return w;
}

export function textOf(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(textOf).join("");
  return textOf(content.content);
}
