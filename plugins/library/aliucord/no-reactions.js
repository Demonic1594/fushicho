typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-no-reactions",
  name: "No reactions",
  description: "Hides the reactions under messages.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "NoReactions", by: ["HalalKing"] },
  start(api) {
    api.discord.onRow((row) => { row.reactions = []; });
  },
});
