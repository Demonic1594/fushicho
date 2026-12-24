typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-i-love-spam",
  name: "I love spam",
  description: "No question before you jump to a message Discord takes for spam, and no spam mark on members.",
  version: "1.0.2",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "iLoveSpam", by: ["botato", "Nyako"], differs: "The original brings back messages that Discord hides in the chat. Discord on Android doesn't hide them there, so only the question and the mark are left to remove." },
  start(api) {
    const d = api.discord;
    d.replace("path:modules/messages/isSpam.tsx", "isSpam", () => false);
    d.replace("path:modules/messages/isSpam.tsx", "isSpammer", () => false);
  },
});
