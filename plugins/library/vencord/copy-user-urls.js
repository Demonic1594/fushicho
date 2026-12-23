typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-copy-user-urls",
  name: "Copy user URLs",
  description: "Copies the link to someone's profile from their message's menu.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "CopyUserURLs", by: ["castdrian"], differs: "In the menu of messages instead of that of people." },
  start(api) {
    const d = api.discord;
    d.addMessageAction({
      label: "Copy user URL", icon: "LinkIcon", show: (m) => !m.webhookId,
      run(m) { d.copy("https://discord.com/users/" + m.author.id); },
    });
  },
});
