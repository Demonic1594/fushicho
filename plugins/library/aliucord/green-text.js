typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-green-text",
  name: "Green text",
  description: "Messages of >lines like this one turn green.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "GreenText", by: ["Link"], differs: "A message has one text colour here, so only messages in which every line starts with > turn green." },
  settings: {
    items: [
      { type: "text", key: "color", title: "Colour", default: "#789922", maxLength: 7 },
    ],
  },
  start(api) {
    const d = api.discord;
    const isGreen = (text) => text.split("\n").every((line) => /^>[^\s>]/.test(line) || !line.trim()) && /\S/.test(text);
    d.onRow((row, message) => {
      const color = String(api.settings.get("color")).trim();
      if (message.content && isGreen(message.content)) row.textColor = d.color(/^#[0-9a-f]{6}$/i.test(color) ? color : "#789922");
    }, true);
  },
});
