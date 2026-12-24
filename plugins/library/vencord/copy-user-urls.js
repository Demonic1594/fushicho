typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-copy-user-urls",
  name: "Copy user URLs",
  description: "Copies the link to someone's profile from their message's menu.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "CopyUserURLs", by: ["castdrian"], differs: "In the menu of messages instead of that of people." },
  start(api) {
    const d = api.discord;
    // A bot's answer to a command has a webhookId too; only real webhooks have the number 0000.
    const isWebhook = (m) => !!m.webhookId && (m.author.discriminator || "0000") === "0000";
    d.addMessageAction({
      label: "Copy user URL", icon: "LinkIcon", show: (m) => !isWebhook(m),
      run(m) { d.copy("<https://discord.com/users/" + m.author.id + ">"); }, // in <>: no preview where it is pasted
    });
  },
});
