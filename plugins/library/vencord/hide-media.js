typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-hide-media",
  name: "Hide media",
  description: "Hides the pictures, videos and embeds of a message you pick.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "HideMedia", by: ["Ven", "c0nnorgg"], differs: "A row in the long-press menu instead of a button on the message." },
  start(api) {
    const d = api.discord;
    const MOST = 500;
    const hidden = new Set(api.storage.get("hidden") || []);
    d.addMessageAction({
      label: (m) => (hidden.has(m.id) ? "Show media" : "Hide media"), icon: "ImageIcon",
      show: (m) => (m.attachments || []).length + (m.embeds || []).length + (m.stickerItems || []).length > 0,
      run(m) {
        if (!hidden.delete(m.id)) hidden.add(m.id);
        api.storage.set("hidden", Array.from(hidden).slice(-MOST));
        d.redraw(m.channel_id, m.id);
      },
    });
    d.onRow((row, message) => {
      if (!hidden.has(message.id)) return;
      row.attachments = [];
      row.embeds = [];
      if (row.stickers) row.stickers = [];
      d.addText(row, (message.content ? "\n" : "") + "(media hidden)");
    });
  },
});
