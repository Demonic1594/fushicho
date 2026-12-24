typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-image-link",
  name: "Image link",
  description: "Keeps the link visible when a message is only a link to a picture.",
  version: "1.0.1",
  api: 2,
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ImageLink", by: ["Kyuuhachi", "Sqaaakoi"] },
  start(api) {
    api.discord.changesChat();
    // Discord hides the text of a message for which this is true.
    api.discord.replace(["hasOnlySimpleEmbed", "isSingleLinkContent"], "hasOnlySimpleEmbed", () => false);
  },
});
