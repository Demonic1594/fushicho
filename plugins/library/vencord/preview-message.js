typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-preview-message",
  name: "Preview message",
  description: "/preview shows how a message will look before you send it.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "PreviewMessage", by: ["Aria"], differs: "A slash command instead of a button by the message box, and text only, without attachments." },
  start(api) {
    api.discord.addCommand({
      name: "preview", description: "Show a message only to yourself",
      options: [{ name: "message", description: "The message", required: true }],
      run: (args) => ({ local: String(args.message).replace(/\\n/g, "\n") }),
    });
  },
});
