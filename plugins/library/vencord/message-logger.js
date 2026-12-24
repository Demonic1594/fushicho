// Discord learns of deletions through MESSAGE_DELETE events. Those are kept
// from it, and the message's row is drawn again in red. Edits arrive as
// MESSAGE_UPDATE; the text from before is remembered and shown above the new,
// and files that were taken out are put back in.
// All of it lives in memory: a restart of Discord forgets it.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-message-logger",
  name: "Message logger",
  description: "Keeps deleted messages in the chat, in red, and shows what edited ones said before.",
  version: "1.2.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "MessageLogger", by: ["rushii", "Ven", "AutumnVN", "Nickyux", "Kyuuhachi"], differs: "Only messages this phone had already loaded can be kept. Only the last 20 texts of a message are kept." },
  settings: {
    items: [
      { type: "switch", key: "deletes", title: "Keep deleted messages", default: true },
      { type: "select", key: "style", title: "Deleted messages have", default: "text", options: [
        { label: "Red text", value: "text" },
        { label: "A red background", value: "background" },
      ] },
      { type: "switch", key: "edits", title: "Show earlier versions", default: true },
      { type: "switch", key: "files", title: "Keep files taken out of a message", default: true },
      { type: "section", title: "Whose messages" },
      { type: "switch", key: "self", title: "Your own", default: true },
      { type: "switch", key: "bots", title: "Bots", default: false },
      { type: "text", key: "users", title: "Never from these people", description: "User IDs", default: "", placeholder: "123, 456" },
      { type: "text", key: "places", title: "Never in these places", description: "IDs of channels, categories or servers", default: "", placeholder: "123, 456" },
    ],
  },
  start(api) {
    const d = api.discord;
    const LIMIT = 2000;
    const MOST_TEXTS = 20; // some bots edit one message for hours
    const deleted = new Map(); // message id -> channel id
    const earlier = new Map(); // message id -> texts before each edit
    const files = new Map(); // message id -> { channelId, ids } of files taken out of it
    function remember(map, id, value) {
      map.set(id, value);
      if (map.size > LIMIT) map.delete(map.keys().next().value);
    }
    function wanted(message) {
      // 64: only this user sees it, like the answer to a slash command
      if (!message || !message.author || (message.flags & 64) || (message.state && message.state !== "SENT")) return false;
      const me = d.me();
      if (message.author.bot && !api.settings.get("bots")) return false;
      if (me && message.author.id === me.id && !api.settings.get("self")) return false;
      if (d.ids(api.settings.get("users")).indexOf(message.author.id) !== -1) return false;
      const places = d.ids(api.settings.get("places"));
      const channel = d.channel(message.channel_id) || {};
      return ![message.channel_id, channel.parent_id, channel.guild_id].some((id) => id && places.indexOf(id) !== -1);
    }
    function keep(channelId, id) {
      if (deleted.has(id)) return true;
      if (!api.settings.get("deletes") || !wanted(d.message(channelId, id))) return false;
      remember(deleted, id, channelId);
      d.redraw(channelId, id);
      return true;
    }
    function keepFiles(next, before) {
      if (!Array.isArray(next.attachments) || !api.settings.get("files") || !wanted(before)) return;
      const find = (list, id) => list.filter((a) => a.id === id)[0];
      const old = before.attachments || [];
      const gone = old.filter((a) => !find(next.attachments, a.id)).map((a) => a.id);
      if (!gone.length) return;
      next.attachments = old.map((a) => find(next.attachments, a.id) || a).concat(next.attachments.filter((a) => !find(old, a.id)));
      remember(files, next.id, { channelId: next.channel_id, ids: gone });
      d.redraw(next.channel_id, next.id); // to Discord the message is as before
    }
    function dropFiles(id) {
      const kept = files.get(id);
      const m = kept && d.message(kept.channelId, id);
      files.delete(id);
      if (m) d.redraw(kept.channelId, id, { attachments: m.attachments.filter((a) => kept.ids.indexOf(a.id) === -1) });
    }
    // Turned off, the plugin leaves nothing that isn't there for others.
    this.undo = () => {
      const channels = new Map();
      deleted.forEach((channelId, id) => channels.set(channelId, (channels.get(channelId) || []).concat(id)));
      deleted.clear();
      channels.forEach((ids, channelId) => d.dispatch({ type: "MESSAGE_DELETE_BULK", channelId: channelId, ids: ids }));
      Array.from(files.keys()).forEach(dropFiles);
    };
    d.intercept(["MESSAGE_CREATE"], (event) => {
      // A new message takes the place of one whose ID is its nonce. Only for one's own is that meant to be.
      const m = event.message;
      if (!m || !m.nonce || !m.author || m.author.id === (d.me() || {}).id) return true;
      const old = d.message(m.channel_id, m.nonce);
      if (old && old.id !== m.id && (!old.state || old.state === "SENT")) delete m.nonce;
      return true;
    });
    d.intercept(["MESSAGE_DELETE", "MESSAGE_DELETE_BULK", "MESSAGE_UPDATE"], (event) => {
      if (event.type === "MESSAGE_DELETE") return !keep(event.channelId, event.id);
      if (event.type === "MESSAGE_DELETE_BULK") {
        event.ids = event.ids.filter((id) => !keep(event.channelId, id));
        return event.ids.length > 0;
      }
      const next = event.message;
      if (!next) return true;
      keepFiles(next, d.message(next.channel_id, next.id));
      if (!next.edited_timestamp || typeof next.content !== "string" || !api.settings.get("edits")) return true;
      const before = d.message(next.channel_id, next.id);
      if (wanted(before) && before.content !== next.content) remember(earlier, next.id, (earlier.get(next.id) || []).concat(before.content).slice(-MOST_TEXTS));
      return true;
    });
    d.onRow((row, message, whole) => {
      const texts = earlier.get(message.id);
      if (texts) d.addSmallText(row, texts.map((t) => t + " (edited)").join("\n"));
      if (files.has(message.id)) d.addLabel(row, "file deleted");
      if (!deleted.has(message.id)) return;
      d.addLabel(row, "deleted");
      if (api.settings.get("style") === "background") d.highlight(whole, "#f23f4326", "#f23f43");
      else row.textColor = d.color("#f23f42");
    });
    d.addMessageAction({
      label: "Remove logged message", icon: "TrashIcon", danger: true,
      show: (message) => deleted.has(message.id) || earlier.has(message.id) || files.has(message.id),
      run(message) {
        earlier.delete(message.id);
        dropFiles(message.id);
        if (deleted.delete(message.id)) d.dispatch({ type: "MESSAGE_DELETE", id: message.id, channelId: message.channel_id });
        else d.redraw(message.channel_id, message.id);
      },
    });
  },
  stop() {
    if (this.undo) this.undo();
    this.undo = null;
  },
});
