typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-hide-messages",
  name: "Hide messages",
  description: "Takes a message off your screen until you restart Discord.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "HideMessages", by: ["rushii"] },
  start(api) {
    const d = api.discord;
    const hidden = new Set(); // Discord loads a channel's messages again after a while without a connection
    d.dropMessages((m) => hidden.has(m.id));
    d.addMessageAction({
      label: "Hide message", icon: "EyeSlashIcon",
      run(m) {
        hidden.add(m.id);
        d.dispatch({ type: "MESSAGE_DELETE", id: m.id, channelId: m.channel_id });
      },
    });
  },
});
