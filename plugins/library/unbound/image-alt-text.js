typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-image-alt-text",
  name: "Image alt text",
  description: "Shows the descriptions people give their pictures in the message, without a tap on ALT.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Image Alt Text", by: ["adrian"] },
  start(api) {
    const d = api.discord;
    const MOST = 500;
    d.onRow((row, message) => {
      const texts = (message.attachments || []).map((a) => String(a.description || "").trim()).filter(Boolean);
      if (!texts.length) return;
      const had = Array.isArray(row.content) ? row.content : [];
      const lines = [];
      texts.forEach((text, i) => {
        if (had.length || i) lines.push({ type: "text", content: "\n" });
        lines.push({ type: "em", content: [{ type: "text", content: "Alt text: " + (text.length > MOST ? text.slice(0, MOST) + "…" : text) }] });
      });
      row.content = had.concat(lines);
    });
  },
});
