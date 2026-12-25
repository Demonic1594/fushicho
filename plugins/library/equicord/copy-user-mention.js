typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-copy-user-mention",
  name: "Copy user mention",
  description: "Adds \"Copy user mention\" to a message's menu.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "CopyUserMention", by: ["Cortex", "castdrian"], differs: "In a message's menu, for the person who wrote it." },
  start(api) {
    const d = api.discord;
    d.addMessageAction({ label: "Copy user mention", icon: "AtIcon", show: (m) => !!m.author, run: (m) => d.copy("<@" + m.author.id + ">") });
  },
});
