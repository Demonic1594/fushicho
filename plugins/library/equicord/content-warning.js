typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-content-warning",
  name: "Content warning",
  description: "Covers messages that contain words you choose, until you tap them.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "ContentWarning", by: ["camila314"], differs: "Uses Discord's spoiler cover instead of a blur. Capitals don't matter." },
  settings: {
    items: [{ type: "text", key: "words", title: "Words", description: "One on each line", default: "", multiline: true }],
  },
  start(api) {
    const d = api.discord;
    const shown = new Set();
    const words = () => String(api.settings.get("words")).toLowerCase().split("\n").map((w) => w.trim()).filter(Boolean);
    const flagged = (m) => { const text = String(m.content || "").toLowerCase(); return !!text && words().some((w) => text.indexOf(w) !== -1); };
    d.onRow((row, message) => {
      if (!flagged(message) || shown.has(message.id)) return;
      if (Array.isArray(row.content) && row.content.length) row.content = [{ type: "spoiler", content: row.content }];
      d.spoilerMedia(row);
    });
    d.addMessageAction({
      label: (m) => (shown.has(m.id) ? "Cover it again" : "Show it"), icon: "EyeIcon", show: flagged,
      run(m) {
        if (!shown.delete(m.id)) shown.add(m.id);
        d.redraw(m.channel_id, m.id);
      },
    });
  },
});
