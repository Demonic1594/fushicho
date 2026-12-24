typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-preview-message",
  name: "Preview message",
  description: "/preview shows how a message will look before you send it.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "PreviewMessage", by: ["Aria"], differs: "A slash command instead of a button by the message box, and text only, without attachments." },
  start(api) {
    const d = api.discord;
    // As your own message, or, where Discord's function for that is gone, as an answer like that of any command.
    function show(channelId, text) {
      const bot = d.props("createBotMessage");
      const messages = d.props("sendMessage", "receiveMessage");
      const me = d.me();
      if (!bot || !messages || !me) return { local: text };
      const message = bot.createBotMessage({ channelId: channelId, content: text, embeds: [] });
      message.author = { id: me.id, username: me.username, global_name: me.globalName, discriminator: me.discriminator, avatar: me.avatar, bot: false };
      messages.receiveMessage(channelId, message);
      return undefined;
    }
    d.addCommand({
      name: "preview", description: "Show a message only to yourself",
      options: [{ name: "message", description: "The message", required: true }],
      run: (args, at) => show(at.channelId, String(args.message).replace(/\\n/g, "\n")),
    });
  },
});
