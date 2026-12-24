typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-reverse-image-search",
  name: "Reverse image search",
  description: "Looks a picture in a message up on an image search site.",
  version: "1.0.2",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ReverseImageSearch", by: ["Ven", "Nuckyz"], differs: "Takes the first picture of the message, and the site you chose in the settings." },
  settings: {
    items: [
      { type: "select", key: "engine", title: "Search with", default: "google", options: [
        { label: "Google Lens", value: "google" }, { label: "Yandex", value: "yandex" }, { label: "SauceNAO", value: "saucenao" },
        { label: "IQDB", value: "iqdb" }, { label: "Bing", value: "bing" }, { label: "TinEye", value: "tineye" }, { label: "ImgOps", value: "imgops" },
      ] },
      { type: "info", text: "The site gets the picture's address and loads it from Discord." },
    ],
  },
  start(api) {
    const d = api.discord;
    const SITES = {
      google: "https://lens.google.com/uploadbyurl?url=", yandex: "https://yandex.com/images/search?rpt=imageview&url=", saucenao: "https://saucenao.com/search.php?url=",
      iqdb: "https://iqdb.org/?url=", bing: "https://www.bing.com/images/search?view=detailv2&iss=sbi&q=imgurl:", tineye: "https://www.tineye.com/search?url=", imgops: "https://imgops.com/start?url=",
    };
    function pictures(m) {
      const files = (m.attachments || []).filter((a) => /^image\//.test(a.content_type || "") || /\.(png|jpe?g|webp|gif|avif)$/i.test(a.filename || "")).map((a) => a.url);
      const embeds = (m.embeds || []).map((e) => { const i = e.image || e.thumbnail; return i && (i.url || i.proxyURL); }).filter(Boolean);
      return (m.messageSnapshots || []).reduce((all, s) => all.concat(s && s.message ? pictures(s.message) : []), files.concat(embeds)); // forwarded ones too
    }
    d.addMessageAction({
      label: "Search image", icon: "MagnifyingGlassIcon", show: (m) => pictures(m).length > 0,
      run(m) { d.openUrl(SITES[api.settings.get("engine")] + encodeURIComponent(pictures(m)[0])); },
    });
  },
});
