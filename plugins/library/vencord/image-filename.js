typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-image-filename",
  name: "Image filename",
  description: "Shows the names of pictures and GIFs under them.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ImageFilename", by: ["Ven"], differs: "Small text in the message; there is no mouse to hover with." },
  settings: {
    items: [{ type: "switch", key: "full", title: "Show the whole link", description: "Always for GIF sites, where the name says nothing", default: false }],
  },
  start(api) {
    const d = api.discord;
    const PICTURE = /\.(png|jpe?g|gif|webp|avif)$/i;
    const GIFS = /^https?:\/\/(?:[\w-]+\.)*(?:tenor|giphy|imgur)\.com\//i;
    function name(url) {
      const plain = String(url || "").split(/[?#]/)[0];
      if (GIFS.test(plain)) return plain;
      if (!PICTURE.test(plain)) return "";
      return api.settings.get("full") ? plain : plain.slice(plain.lastIndexOf("/") + 1);
    }
    d.onRow((row, message) => {
      const files = (message.attachments || []).map((a) => name(a.url));
      const links = (message.embeds || []).filter((e) => e.type === "image" || e.type === "gifv").map((e) => name(e.url));
      const names = files.concat(links).filter((n, i, all) => n && all.indexOf(n) === i);
      if (names.length) d.addSmallText(row, names.join("\n"), true);
    });
  },
});
