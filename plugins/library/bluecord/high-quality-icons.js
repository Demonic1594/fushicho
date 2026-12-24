typeof fushicho === "object" && fushicho.plugins.register({
  id: "bluecord-high-quality-icons",
  name: "High quality icons",
  description: "Loads profile pictures in the chat at up to 1024 pixels instead of Discord's 480.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "bluecord", plugin: "High Quality Icons", by: ["Blue"], differs: "Profile pictures in the chat, not server icons. The chat draws them small, so you will hardly see a difference, and it uses more data." },
  start(api) {
    api.discord.onRow((row) => {
      if (typeof row.avatarURL === "string") row.avatarURL = row.avatarURL.replace(/([?&]size=)(\d+)/, (all, name, size) => name + Math.max(1024, Number(size)));
    });
  },
});
