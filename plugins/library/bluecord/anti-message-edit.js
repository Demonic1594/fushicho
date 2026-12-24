typeof fushicho === "object" && fushicho.plugins.register({
  id: "bluecord-anti-message-edit",
  name: "Anti message edit",
  description: "Shows what an edited message said before.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "bluecord", plugin: "Anti Message Edit", by: ["Blue"], differs: "Earlier texts aren't saved to a file, and only the last 20 of a message are kept." },
  start(api) {
    const d = api.discord;
    const MOST = 2000;
    const MOST_TEXTS = 20; // some bots edit one message for hours
    const earlier = new Map();
    d.intercept(["MESSAGE_UPDATE"], (event) => {
      const next = event.message;
      if (!next || !next.edited_timestamp || typeof next.content !== "string") return true;
      const before = d.message(next.channel_id, next.id);
      if (!before || !before.content || before.content === next.content) return true;
      earlier.set(next.id, (earlier.get(next.id) || []).concat(before.content).slice(-MOST_TEXTS));
      if (earlier.size > MOST) earlier.delete(earlier.keys().next().value);
      return true;
    });
    d.onRow((row, message) => {
      const texts = earlier.get(message.id);
      if (texts) d.addText(row, texts.map((t) => t + " → \n").join(""), true);
    });
  },
});
