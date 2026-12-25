typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-rich-magnet-links",
  name: "Rich magnet links",
  description: "Shows the file's name instead of a long magnet link.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "RichMagnetLinks", by: ["cassie", "mochienya", "secp192k1"], differs: "Also a row in the message's menu to copy the link." },
  start(api) {
    const d = api.discord;
    const LINK = /(magnet:\?\S+)/;
    function nameOf(link) {
      const m = /[?&]dn=([^&]*)/.exec(link);
      try {
        return (m && decodeURIComponent(m[1].replace(/\+/g, " "))) || "unknown file";
      } catch (e) {
        return "unknown file";
      }
    }
    d.onRow((row) => {
      if (!Array.isArray(row.content) || !row.content.some((n) => n && n.type === "text" && LINK.test(n.content))) return;
      row.content = [].concat.apply([], row.content.map((n) => {
        if (!n || n.type !== "text" || typeof n.content !== "string") return [n];
        return n.content.split(LINK).map((part, i) => (i % 2 ? { type: "link", target: part, content: [{ type: "text", content: "\u{1F9F2} " + nameOf(part) }] } : { type: "text", content: part })).filter((x) => x.content !== "");
      }));
    });
    d.addMessageAction({ label: "Copy magnet link", icon: "LinkIcon", show: (m) => LINK.test(m.content || ""), run: (m) => d.copy(LINK.exec(m.content)[1]) });
  },
});
