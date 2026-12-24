typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-highlight-own-messages",
  name: "Highlight own messages",
  description: "Gives your own messages a background or a text colour.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "HighlightOwnMessages", by: ["Cloudburst"], differs: "Without moving your messages to the right side." },
  settings: {
    items: [
      { type: "text", key: "background", title: "Background", description: "A colour like #5865f220, the last two digits are how strong; empty for none", default: "#5865f220", maxLength: 9 },
      { type: "text", key: "text", title: "Text", description: "A colour like #00ff00; empty for none", default: "", maxLength: 9 },
    ],
  },
  start(api) {
    const d = api.discord;
    const color = (key) => { const v = String(api.settings.get(key)).trim(); return /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v) ? v : ""; };
    d.onRow((row, message, whole) => {
      const me = d.me();
      if (!me || message.author.id !== me.id) return;
      const background = color("background");
      if (background) d.highlight(whole, background, background.slice(0, 7));
      if (color("text")) row.textColor = d.color(color("text"));
    }, true); // first: colours that mean something stay on top
  },
});
