typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-sticker-blocker",
  name: "Sticker blocker",
  description: "Hides stickers you don't want to see.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "StickerBlocker", by: ["Samwich"], differs: "Shows a line of small text in place of the sticker, no picture of a cat. You block stickers in a message's menu, not in the sticker picker." },
  settings: {
    items: [
      { type: "switch", key: "tell", title: "Say that a sticker was blocked", default: true },
      { type: "text", key: "blocked", title: "Blocked stickers", description: "Their IDs; a message's menu adds and removes them", default: "" },
    ],
  },
  start(api) {
    const d = api.discord;
    const stickers = (m) => m.stickerItems || m.sticker_items || [];
    const blocked = () => d.ids(api.settings.get("blocked"));
    d.onRow((row, message) => {
      const list = stickers(message);
      if (!list.length) return;
      const ids = blocked();
      const gone = list.filter((s) => ids.indexOf(String(s.id)) !== -1);
      if (!gone.length) return;
      if (Array.isArray(row.stickers)) row.stickers = row.stickers.filter((s) => ids.indexOf(String(s.id)) === -1);
      if (api.settings.get("tell")) d.addSmallText(row, "Blocked sticker: " + gone.map((s) => s.name).join(", "), true);
    });
    d.addMessageAction({
      label: (m) => (stickers(m).every((s) => blocked().indexOf(String(s.id)) !== -1) ? "Allow sticker" : "Block sticker"), icon: "StickerIcon", show: (m) => stickers(m).length > 0,
      run(m) {
        const ids = stickers(m).map((s) => String(s.id));
        const list = blocked();
        const allow = ids.every((id) => list.indexOf(id) !== -1);
        api.settings.set("blocked", (allow ? list.filter((id) => ids.indexOf(id) === -1) : list.concat(ids.filter((id) => list.indexOf(id) === -1))).join(", "));
      },
    });
  },
});
