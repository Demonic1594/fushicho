typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-message-burst",
  name: "Message burst",
  description: "Adds what you send right after your last message to that message, in place of a new one.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Message Burst", by: ["port", "adrian"] },
  settings: {
    items: [
      { type: "number", key: "seconds", title: "Within this many seconds", default: 3, min: 1, max: 60 },
      { type: "switch", key: "space", title: "On the same line", description: "With a space between, in place of a new line", default: false },
      { type: "switch", key: "files", title: "Also when your last message has files", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    function longest() {
      const lengths = d.props("getMaxMessageLength");
      return (lengths && lengths.getMaxMessageLength()) || 2000;
    }
    d.onSend((message, channelId, options) => {
      const o = options || {};
      const list = d.loaded(channelId);
      const last = list[list.length - 1];
      const me = d.me();
      if (!last || !me || !last.author || last.author.id !== me.id || last.state !== "SENT" || (last.type !== 0 && last.type !== 19)) return undefined;
      if (!message.content.trim() || o.messageReference || (o.stickerIds || []).length) return undefined;
      if (Date.now() - new Date(last.timestamp) > api.settings.get("seconds") * 1000) return undefined;
      if ((last.attachments || []).length && !api.settings.get("files")) return undefined;
      const whole = last.content ? last.content + (api.settings.get("space") ? " " : "\n") + message.content : message.content;
      return whole.length <= longest() && d.edit(channelId, last.id, whole) ? "taken" : undefined;
    });
  },
});
