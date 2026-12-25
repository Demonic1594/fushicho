typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-gif-paste",
  name: "GIF paste",
  description: "Puts the link of a GIF you pick into the text box, so that you can write something with it.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "GIF Paste", by: ["V", "adrian"] },
  start(api) {
    const d = api.discord;
    const KEEP_MS = 2000; // picking a GIF ends the reply right after
    let kept = null;
    const keeps = (channelId) => !!kept && kept.channelId === channelId && Date.now() < kept.until;
    d.onSend((message, channelId, options) => {
      const picked = (options || {}).location === "gif_reply";
      const inputs = picked && d.props("getBestActiveInputForChannelId");
      const input = inputs && inputs.getBestActiveInputForChannelId(channelId);
      if (!input || typeof input.insertText !== "function") {
        if (kept && kept.channelId === channelId) kept = null;
        return undefined;
      }
      const replies = d.store("PendingReplyStore");
      if (replies && replies.getPendingReply(channelId)) kept = { channelId: channelId, until: Date.now() + KEEP_MS };
      input.insertText(message.content + " ");
      if (typeof input.closeCustomKeyboard === "function") input.closeCustomKeyboard();
      return "taken";
    });
    d.hold(["createPendingReply"], "deletePendingReply", (args) => !keeps(args[0]));
    d.intercept(["DELETE_PENDING_REPLY"], (event) => (keeps(event.channelId) ? false : undefined));
  },
});
