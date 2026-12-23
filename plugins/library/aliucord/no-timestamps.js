typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-no-timestamps",
  name: "No timestamps",
  description: "Hides the time next to names in the chat.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "NoTimestamps", by: ["rushii"] },
  start(api) {
    api.discord.onRow((row) => { row.timestamp = ""; });
  },
});
