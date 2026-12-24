typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-xkcd",
  name: "xkcd",
  description: "/xkcd shows a comic from xkcd.com.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "xkcd", by: ["Nyako"] },
  start(api) {
    const d = api.discord;
    const FAILED = "That comic couldn't be loaded.";
    // Discord draws a card's picture in the shape it is told: ask how big it is, but not for long.
    const sizeOf = (url) => new Promise((resolve) => {
      const Image = (d.props("Image", "View") || {}).Image;
      const unknown = () => resolve({ width: 1280, height: 720 });
      d.later(4000, unknown);
      try {
        Image.getSize(url, (width, height) => resolve({ width: width, height: height }), unknown);
      } catch (e) {
        unknown();
      }
    });
    function card(c) {
      const link = "https://xkcd.com/" + c.num;
      const title = c.title || c.safe_title;
      return sizeOf(c.img).then((size) => ({
        local: "**" + title + "** · <" + link + "> · " + c.year + "-" + c.month + "-" + c.day + "\n" + c.alt + "\n" + c.img,
        embeds: [{
          type: "rich", title: title, url: link, description: c.transcript || undefined, footer: { text: c.alt },
          image: Object.assign({ url: c.img, proxy_url: c.img }, size),
          timestamp: new Date(Date.UTC(c.year, c.month - 1, c.day, 12)).toISOString(),
        }],
      }));
    }
    d.addCommand({
      name: "xkcd", description: "A comic from xkcd.com",
      options: [{ name: "num", description: "Its number; the newest if left out", type: "number" }],
      run: (args) => d.fetchJson("https://xkcd.com/" + (args.num ? Math.floor(Number(args.num)) + "/" : "") + "info.0.json")
        .then((c) => (c && c.img ? card(c) : { local: FAILED })).then(undefined, () => ({ local: FAILED })),
    });
  },
});
