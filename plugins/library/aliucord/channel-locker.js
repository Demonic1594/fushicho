typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-channel-locker",
  name: "Channel locker",
  description: "/lockchannel keeps you from sending messages in a channel by accident.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "ChannelLocker", by: ["Nyako"], differs: "You can still type; sending is what is stopped." },
  start(api) {
    const d = api.discord;
    const locked = () => api.storage.get("channels") || [];
    d.onSend((message, channelId) => {
      if (locked().indexOf(channelId) === -1) return undefined;
      api.ui.toast("You locked this channel. /lockchannel unlocks it");
      return false;
    });
    d.addCommand({
      name: "lockchannel", description: "Lock or unlock this channel for yourself",
      run(args, at) {
        const lock = locked().indexOf(at.channelId) === -1;
        api.storage.set("channels", lock ? locked().concat(at.channelId) : locked().filter((id) => id !== at.channelId));
        return { local: lock ? "Locked. What you send here comes back to the message box until you use /lockchannel again." : "Unlocked." };
      },
    });
  },
});
