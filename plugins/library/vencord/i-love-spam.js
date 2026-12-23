typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-i-love-spam",
  name: "I love spam",
  description: "Shows messages Discord hides because it takes the sender for a spammer.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "iLoveSpam", by: ["botato", "Nyako"] },
  start(api) {
    const d = api.discord;
    d.replace("path:modules/messages/isSpam.tsx", "isSpam", () => false);
    d.replace("path:modules/messages/isSpam.tsx", "isSpammer", () => false);
  },
});
