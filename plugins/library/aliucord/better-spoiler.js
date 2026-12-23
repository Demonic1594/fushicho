typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-better-spoiler",
  name: "Better spoiler",
  description: "Covers pictures from people, channels and servers you list like spoilers.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "BetterSpoiler", by: ["Ushie"], differs: "The lists are IDs in the settings instead of rows in Discord's menus." },
  settings: {
    items: [
      { type: "text", key: "users", title: "People", description: "User IDs", default: "", placeholder: "123, 456" },
      { type: "text", key: "channels", title: "Channels", description: "Channel IDs", default: "", placeholder: "123, 456" },
      { type: "text", key: "servers", title: "Servers", description: "Server IDs", default: "", placeholder: "123, 456" },
      { type: "switch", key: "nsfw", title: "Every age-restricted channel", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    const listed = (key, id) => !!id && d.ids(api.settings.get(key)).indexOf(id) !== -1;
    d.onRow((row, message) => {
      const channel = d.channel(message.channel_id) || {};
      if (listed("users", message.author.id) || listed("channels", message.channel_id) || listed("servers", channel.guild_id) || (api.settings.get("nsfw") && channel.nsfw_)) d.spoilerMedia(row);
    });
  },
});
