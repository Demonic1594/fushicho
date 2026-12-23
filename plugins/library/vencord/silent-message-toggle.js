// Discord sends a message without a notification when it starts with "@silent ".
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-silent-message-toggle",
  name: "Silent message toggle",
  description: "/silent sends your next message, or all of them, without a notification.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "SilentMessageToggle", by: ["Nuckyz", "CatNoir"], differs: "A slash command instead of a button by the message box. It is off again after a restart." },
  settings: {
    items: [{ type: "switch", key: "once", title: "Only the next message", description: "Turns itself off after one message", default: true }],
  },
  start(api) {
    const d = api.discord;
    let on = false;
    d.onSend((message) => {
      if (!on) return;
      if (api.settings.get("once")) on = false;
      if (message.content.indexOf("@silent ") !== 0) message.content = "@silent " + message.content;
    });
    d.addCommand({
      name: "silent", description: "Send without a notification, on or off",
      run() {
        on = !on;
        return { local: !on ? "Messages notify people again." : api.settings.get("once") ? "Your next message won't notify anyone." : "Your messages won't notify anyone until you use /silent again." };
      },
    });
  },
});
