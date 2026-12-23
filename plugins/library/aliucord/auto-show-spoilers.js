typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-auto-show-spoilers",
  name: "Auto show spoilers",
  description: "Shows all spoilers uncovered.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "AutoShowSpoilers", by: ["Nyako"] },
  start(api) {
    api.discord.onRow((row) => api.discord.revealSpoilers(row));
  },
});
