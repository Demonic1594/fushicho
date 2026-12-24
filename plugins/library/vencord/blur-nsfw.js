typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-blur-nsfw",
  name: "Blur NSFW",
  description: "Covers pictures in age-restricted channels until you tap them.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "BlurNSFW", by: ["Ven"], differs: "Uses Discord's spoiler cover instead of a blur." },
  start(api) {
    const d = api.discord;
    d.onRow((row, message) => {
      const channel = d.channel(message.channel_id);
      if (channel && (channel.nsfw_ || channel.nsfw === true)) d.spoilerMedia(row);
    }, true); // first: a plugin that uncovers spoilers comes after
  },
});
