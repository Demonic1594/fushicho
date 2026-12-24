typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-reveal-all-spoilers",
  name: "Reveal all spoilers",
  description: "Uncovers every spoiler in a message at once, from its menu.",
  version: "1.0.2",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "RevealAllSpoilers", by: ["whqwert"], differs: "A row in the long-press menu instead of a click with Ctrl held." },
  start(api) {
    const d = api.discord;
    const SPOILER = 8; // in an attachment's flags
    const open = new Set();
    const isCovered = (m) => /\|\|[\s\S]+?\|\|/.test(m.content || "") || (m.attachments || []).concat(m.embeds || []).some((x) => x.spoiler || x.isSpoiler || (x.flags & SPOILER) || /^SPOILER_/.test(x.filename || ""));
    const anyCovered = (m) => isCovered(m) || (m.messageSnapshots || []).some((s) => !!s && !!s.message && isCovered(s.message)); // forwarded
    d.addMessageAction({
      label: "Reveal spoilers", icon: "EyeIcon", show: (m) => !open.has(m.id) && anyCovered(m),
      run(m) {
        open.add(m.id);
        d.redraw(m.channel_id, m.id);
      },
    });
    d.onRow((row, message) => { if (open.has(message.id)) d.revealSpoilers(row); });
  },
});
