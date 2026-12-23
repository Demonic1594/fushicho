// Discord tells the others that you type through startTyping(channelId).
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-silent-typing",
  name: "Silent typing",
  description: "Nobody sees that you are typing.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "SilentTyping", by: ["Ven", "Rini", "ImBanana"], differs: "Switched with /silenttype or in its settings; there is no button by the message box." },
  settings: {
    items: [
      { type: "switch", key: "hide", title: "Hide that you are typing", default: true },
      { type: "text", key: "channels", title: "Still show it in these channels", description: "Channel IDs", default: "", placeholder: "123, 456" },
    ],
  },
  start(api) {
    const d = api.discord;
    d.hold(["startTyping", "stopTyping"], "startTyping", (args) =>
      !api.settings.get("hide") || d.ids(api.settings.get("channels")).indexOf(args[0]) !== -1);
    d.addCommand({
      name: "silenttype", description: "Hide or show that you are typing",
      options: [{ name: "hide", description: "Leave out to switch", type: "switch" }],
      run(args) {
        const hide = typeof args.hide === "boolean" ? args.hide : !api.settings.get("hide");
        api.settings.set("hide", hide);
        return { local: hide ? "Nobody sees that you are typing now." : "People can see that you are typing again." };
      },
    });
  },
});
