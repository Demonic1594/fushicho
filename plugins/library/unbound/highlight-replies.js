typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-highlight-replies",
  name: "Highlight replies",
  description: "Marks answers to your messages like mentions, even without a ping.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Highlight Replies", by: ["mantikafasi", "adrian"], differs: "In a colour you pick, and for answers to messages Discord has loaded." },
  settings: {
    items: [
      { type: "text", key: "color", title: "Colour", default: "#f0b232", maxLength: 7 },
    ],
  },
  start(api) {
    const d = api.discord;
    const REPLY = 19; // forwards and notes about pins refer to a message too
    d.onRow((row, message, whole) => {
      const reference = message.messageReference;
      const me = d.me();
      if (message.type !== REPLY || !reference || !me || message.author.id === me.id) return;
      const answered = d.message(message.channel_id, reference.message_id);
      const color = String(api.settings.get("color")).trim();
      if (answered && answered.author.id === me.id) d.highlight(whole, (/^#[0-9a-f]{6}$/i.test(color) ? color : "#f0b232") + "1a", /^#[0-9a-f]{6}$/i.test(color) ? color : "#f0b232");
    });
  },
});
