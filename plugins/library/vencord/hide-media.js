typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-hide-media",
  name: "Hide media",
  description: "Hides the pictures, videos and embeds of a message you pick.",
  version: "1.0.2",
  api: 2,
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "HideMedia", by: ["Ven", "c0nnorgg"], differs: "A row in the long-press menu instead of a button on the message. It remembers the last 500 messages." },
  start(api) {
    const d = api.discord;
    const MOST = 500;
    const hidden = new Set(api.storage.get("hidden") || []);
    // The message itself and what is forwarded in it.
    const parts = (m) => [m].concat((m.messageSnapshots || []).map((s) => (s && s.message) || {}));
    const hasMedia = (m) => (m.attachments || []).length + (m.embeds || []).length + (m.stickerItems || []).length + (m.components || []).length > 0;
    d.addMessageAction({
      label: (m) => (hidden.has(m.id) ? "Show media" : "Hide media"), icon: "ImageIcon",
      show: (m) => parts(m).some(hasMedia),
      run(m) {
        if (!hidden.delete(m.id)) hidden.add(m.id);
        api.storage.set("hidden", Array.from(hidden).slice(-MOST));
        d.redraw(m.channel_id, m.id);
      },
    });
    d.onRow((row, message) => {
      if (!hidden.has(message.id)) return;
      parts(row).forEach((part) => {
        part.attachments = [];
        part.embeds = [];
        if (part.stickers) part.stickers = [];
        if (part.components) part.components = [];
      });
      d.addLabel(row, "media hidden");
    });
  },
});
