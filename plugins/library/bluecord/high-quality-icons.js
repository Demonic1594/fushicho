typeof fushicho === "object" && fushicho.plugins.register({
  id: "bluecord-high-quality-icons",
  name: "High quality icons",
  description: "Loads profile pictures in the chat in a higher quality.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "bluecord", plugin: "High Quality Icons", by: ["Blue"], differs: "Profile pictures in the chat, not server icons. It uses more data." },
  start(api) {
    api.discord.onRow((row) => {
      if (typeof row.avatarURL === "string") row.avatarURL = row.avatarURL.replace(/([?&]size=)(\d+)/, (all, name, size) => name + Math.max(256, Number(size)));
    });
  },
});
