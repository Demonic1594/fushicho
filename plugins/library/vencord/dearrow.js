typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-dearrow",
  name: "Dearrow",
  description: "Shows calmer titles and pictures for YouTube videos, picked by people who watched them.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "Dearrow", by: ["Ven"], differs: "The switch back to the original is in the message's menu instead of on the preview." },
  settings: {
    items: [
      { type: "info", text: "The IDs of the videos you see go to sponsor.ajay.app, the server of DeArrow." },
      { type: "select", key: "replace", title: "Change", options: ["Titles and pictures", "Only titles", "Only pictures"], default: "Titles and pictures" },
      { type: "switch", key: "start", title: "On from the start", description: "Off: only after \"Show calmer title\" in the message's menu", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    const found = new Map(); // video ID -> { title, picture }, or null
    const turned = new Set(); // messages that show the other one of the two
    const videoOf = (e) => { const m = e && e.provider && e.provider.name === "YouTube" && e.video && /youtube(?:-nocookie)?\.com\/embed\/([\w-]{11})/.exec(e.video.url || ""); return m ? m[1] : null; };
    const calm = (m) => api.settings.get("start") !== turned.has(m.id);
    function ask(id, m) {
      found.set(id, null);
      d.fetchJson("https://sponsor.ajay.app/api/branding?videoID=" + id).then((r) => {
        const title = (r.titles || [])[0];
        const picture = (r.thumbnails || [])[0];
        const o = {};
        if (title && title.votes >= 0 && !title.original) o.title = String(title.title).replace(/(^|\s)>(\S)/g, "$1$2");
        if (picture && picture.votes >= 0 && !picture.original) o.picture = "https://dearrow-thumb.ajay.app/api/v1/getThumbnail?videoID=" + id + "&time=" + picture.timestamp;
        if (!o.title && !o.picture) return;
        found.set(id, o);
        d.redraw(m.channel_id, m.id);
      }, () => {}); // nobody picked one for this video
    }
    function changed(e) {
      const o = found.get(videoOf(e));
      const what = api.settings.get("replace");
      if (!o) return e;
      const out = Object.assign({}, e);
      if (o.title && what !== "Only pictures") out.rawTitle = o.title;
      ["thumbnail", "image"].forEach((k) => { if (o.picture && e[k] && what !== "Only titles") out[k] = Object.assign({}, e[k], { url: o.picture, proxyURL: o.picture }); });
      return out;
    }
    d.beforeRow((data) => {
      const m = data.message;
      const videos = (m.embeds || []).map(videoOf).filter(Boolean);
      if (!videos.length) return;
      videos.forEach((id) => { if (!found.has(id)) ask(id, m); });
      if (calm(m) && videos.some((id) => found.get(id))) data.message = Object.assign(Object.create(Object.getPrototypeOf(m)), m, { embeds: m.embeds.map(changed) });
    });
    d.addMessageAction({
      label: (m) => (calm(m) ? "Show original title" : "Show calmer title"), icon: "RefreshIcon",
      show: (m) => (m.embeds || []).some((e) => found.get(videoOf(e))),
      run(m) {
        if (!turned.delete(m.id)) turned.add(m.id);
        d.redraw(m.channel_id, m.id);
      },
    });
  },
});
