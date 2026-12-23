typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-quoter",
  name: "Quoter",
  description: "Puts a message into your message box as a quote.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "Quoter", by: ["Nyako"], differs: "The quote goes in where the cursor is." },
  settings: {
    items: [
      { type: "switch", key: "mention", title: "Mention who wrote it", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    d.addMessageAction({
      label: "Quote", icon: "QuoteIcon", show: (m) => !!m.content,
      run(m) {
        d.insertText(m.channel_id, m.content.split("\n").map((line) => "> " + line).join("\n") + "\n" + (api.settings.get("mention") ? "<@" + m.author.id + "> " : ""));
      },
    });
  },
});
