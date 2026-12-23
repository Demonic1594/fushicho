typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-gnuify",
  name: "Gnuify",
  description: "/gnuify puts GNU/ before every word.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "Gnuify", by: ["Xinto"] },
  start(api) {
    api.discord.addCommand({
      name: "gnuify", description: "GNU/ before every word",
      options: [{ name: "sentence", description: "Your sentence", required: true }],
      run: (args) => String(args.sentence).split(/\s+/).filter(Boolean).map((word) => "GNU/" + word).join(" "),
    });
  },
});
