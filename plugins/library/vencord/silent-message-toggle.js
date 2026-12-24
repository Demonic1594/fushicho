// Discord sends a message without a notification when it starts with "@silent ".
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-silent-message-toggle",
  name: "Silent message toggle",
  description: "/silent sends your next message, or all of them, without a notification.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "SilentMessageToggle", by: ["Nuckyz", "CatNoir"], differs: "A slash command instead of a button by the message box. It is off again after a restart." },
  settings: {
    items: [
      { type: "switch", key: "once", title: "Only the next message", description: "Turns itself off after one message", default: true },
      { type: "switch", key: "everywhere", title: "Also after changing the channel", description: "Off: only in the channel where you turned it on, until you leave it", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    let on = false;
    let where = ""; // the channel it was turned on in
    const here = (channelId) => on && (api.settings.get("everywhere") || channelId === where);
    d.on("CHANNEL_SELECT", (event) => { if (!here(event.channelId)) on = false; });
    d.onSend((message, channelId) => {
      if (!here(channelId)) return;
      if (api.settings.get("once")) on = false;
      if (message.content.indexOf("@silent ") !== 0) message.content = "@silent " + message.content;
    });
    d.addCommand({
      name: "silent", description: "Send without a notification, on or off",
      run(args, at) {
        on = !here(at.channelId);
        where = at.channelId;
        return { local: !on ? "Messages notify people again." : api.settings.get("once") ? "Your next message won't notify anyone." : "Your messages won't notify anyone until you use /silent again" + (api.settings.get("everywhere") ? "." : " or leave this channel.") };
      },
    });
  },
});
