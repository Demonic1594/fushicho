typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-blur-nsfw",
  name: "Blur NSFW",
  description: "Covers pictures in age-restricted channels until you tap them.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "BlurNSFW", by: ["Ven"], differs: "Uses Discord's spoiler cover instead of a blur." },
  settings: {
    items: [{ type: "text", key: "except", title: "Not in these channels", description: "IDs of channels or categories", default: "", placeholder: "123, 456" }],
  },
  start(api) {
    const d = api.discord;
    d.onRow((row, message) => {
      const channel = d.channel(message.channel_id);
      if (!channel || !(channel.nsfw_ || channel.nsfw === true)) return;
      const except = d.ids(api.settings.get("except"));
      if (except.indexOf(channel.id) === -1 && except.indexOf(channel.parent_id) === -1) d.spoilerMedia(row);
    }, true); // first: a plugin that uncovers spoilers comes after
  },
});
