typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-necro-reply-warning",
  name: "Necro reply warning",
  description: "Asks before you reply to an old message.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Necro Reply Warning", by: ["adrian"] },
  settings: {
    items: [
      { type: "number", key: "days", title: "Old from how many days", default: 30, min: 1, max: 3650 },
    ],
  },
  start(api) {
    const d = api.discord;
    d.onReply((reply) => {
      if (!reply.message) return undefined;
      const days = Math.floor((Date.now() - +new Date(+reply.message.timestamp)) / 86400000);
      if (!(days >= api.settings.get("days"))) return undefined;
      return d.confirm({ title: "Reply to an old message?", body: "It is " + days + " days old.", confirm: "Reply" });
    });
  },
});
