// Discord forgets the messages when it loads the channel again, and so does this.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "bluecord-anti-message-delete",
  name: "Anti message delete",
  description: "Deleted messages stay in the chat, in a colour you pick.",
  version: "1.1.0",
  api: 2,
  authors: ["Fushicho"],
  origin: { client: "bluecord", plugin: "Anti Message Delete", by: ["Blue"], differs: "Deleted messages aren't saved to a file." },
  settings: {
    items: [
      { type: "text", key: "color", title: "Colour of deleted messages", default: "#e00404", maxLength: 7 },
    ],
  },
  start(api) {
    const d = api.discord;
    const MOST = 2000;
    const deleted = new Map(); // message id -> channel id
    function keep(channelId, id) {
      const m = d.message(channelId, id);
      // 64: an answer only this user sees. One that was never sent is thrown away, not deleted.
      if (!m || (m.flags & 64) || (m.state && m.state !== "SENT")) return false;
      deleted.set(id, channelId);
      if (deleted.size > MOST) deleted.delete(deleted.keys().next().value);
      d.redraw(channelId, id);
      return true;
    }
    d.intercept(["MESSAGE_DELETE", "MESSAGE_DELETE_BULK"], (event) => {
      if (event.type === "MESSAGE_DELETE") return !keep(event.channelId, event.id);
      event.ids = event.ids.filter((id) => !keep(event.channelId, id));
      return event.ids.length > 0;
    });
    d.on("LOAD_MESSAGES_SUCCESS", (event) => {
      if (event.isBefore || event.isAfter) return; // older or newer ones added to the same view
      deleted.forEach((channelId, id) => { if (channelId === event.channelId) deleted.delete(id); });
    });
    // Turned off, the plugin leaves nothing that isn't there for others.
    this.undo = () => {
      const channels = new Map();
      deleted.forEach((channelId, id) => channels.set(channelId, (channels.get(channelId) || []).concat(id)));
      deleted.clear();
      channels.forEach((ids, channelId) => d.dispatch({ type: "MESSAGE_DELETE_BULK", channelId: channelId, ids: ids }));
    };
    d.onRow((row, message) => {
      if (!deleted.has(message.id)) return;
      if (!message.content) d.addLabel(row, "deleted"); // no text to colour
      const color = api.settings.get("color");
      row.textColor = d.color(/^#[0-9a-f]{6}$/i.test(color) ? color : "#e00404");
    });
  },
  stop() {
    if (this.undo) this.undo();
    this.undo = null;
  },
});
