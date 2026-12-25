typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-reply-jump-back",
  name: "Reply jump back",
  description: "After you tap the message an answer is about, Discord's arrow takes you back to the answer.",
  version: "1.0.0",
  api: 3,
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Reply Jump Back", by: ["adrian"] },
  start(api) {
    const d = api.discord;
    const SOON_MS = 5000;
    let tapped = null;
    d.onTap("reply", (event) => { if (event.originId) tapped = { id: event.originId, channelId: d.channelId(), at: Date.now() }; });
    d.replace(["sendMessage", "receiveMessage"], "jumpToMessage", (args, original) => {
      const from = tapped;
      const o = args[0];
      tapped = null;
      if (!from || !o || o.returnMessageId || o.channelId !== from.channelId || o.messageId === from.id || Date.now() - from.at > SOON_MS) return original(...args);
      return original(Object.assign({}, o, { returnMessageId: from.id }));
    });
  },
});
