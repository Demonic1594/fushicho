typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-hide-messages",
  name: "Hide messages",
  description: "Takes a message off your screen until you restart Discord.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "HideMessages", by: ["rushii"] },
  start(api) {
    const d = api.discord;
    d.addMessageAction({
      label: "Hide message", icon: "EyeSlashIcon",
      run(m) { d.dispatch({ type: "MESSAGE_DELETE", id: m.id, channelId: m.channel_id }); },
    });
  },
});
