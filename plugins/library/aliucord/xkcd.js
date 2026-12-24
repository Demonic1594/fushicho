typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-xkcd",
  name: "xkcd",
  description: "/xkcd shows a comic from xkcd.com.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "xkcd", by: ["Nyako"] },
  start(api) {
    const d = api.discord;
    d.addCommand({
      name: "xkcd", description: "A comic from xkcd.com",
      options: [{ name: "num", description: "Its number; the newest if left out", type: "number" }],
      run: (args) => d.fetchJson("https://xkcd.com/" + (args.num ? Math.floor(Number(args.num)) + "/" : "") + "info.0.json").then((c) => (!c || !c.img ? { local: "That comic couldn't be loaded." } : {
        local: "**" + c.safe_title + "** · <https://xkcd.com/" + c.num + "> · " + c.year + "-" + c.month + "-" + c.day + "\n" + c.alt + "\n" + c.img,
      }), () => ({ local: "That comic couldn't be loaded." })),
    });
  },
});
