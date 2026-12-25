typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-big-download-warning",
  name: "Big download warning",
  description: "Asks before a big picture, video or file opens while you are on mobile data.",
  version: "1.0.0",
  api: 3,
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Big Download Warning", by: ["adrian"] },
  settings: { items: [{ type: "number", key: "limit", title: "Ask from (MB)", default: 20, min: 5, max: 500, step: 5 }] },
  start(api) {
    const d = api.discord;
    const MB = 1024 * 1024;
    const bare = (url) => String(url || "").split("?")[0];
    function ask(file) {
      const network = d.store("NetworkStore");
      if (!file || !(file.size >= api.settings.get("limit") * MB) || !network || network.getType() !== "cellular") return undefined;
      const size = file.size / MB;
      return d.confirm({ title: "Big download", body: (size < 10 ? size.toFixed(1) : Math.round(size)) + " MB over mobile data. Open it anyway?", confirm: "Open", cancel: "Cancel" });
    }
    d.onTap("image", (event) => {
      const m = event.type === "attachment" && d.message(d.channelId(), event.id);
      return ask(m && (m.attachments || [])[event.index || 0]);
    });
    d.onTap("link", (event) => {
      const url = bare((event.data || {}).url);
      if (!/\/attachments\//.test(url)) return undefined;
      let hit;
      d.loaded(d.channelId()).forEach((m) => (m.attachments || []).forEach((a) => { if (bare(a.url) === url || bare(a.proxy_url || a.proxyURL) === url) hit = a; }));
      return ask(hit);
    });
  },
});
