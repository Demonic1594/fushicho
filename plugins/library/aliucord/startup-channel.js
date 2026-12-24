typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-startup-channel",
  name: "Startup channel",
  description: "/startupchannel makes Discord open in a channel you pick.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "StartupChannel", by: ["Nyako"], differs: "A slash command instead of a row in the channel's menu." },
  start(api) {
    const d = api.discord;
    let started = false;
    d.on("CONNECTION_OPEN", () => {
      const id = api.storage.get("channel");
      const first = !started;
      started = true; // also without a channel: one picked later is for the next start, not for the next connection
      if (!first || !id) return;
      d.later(500, () => { if (d.channelId() !== id) d.openChannel(id); });
    });
    d.addCommand({
      name: "startupchannel", description: "Open Discord in this channel, or stop that",
      run(args, at) {
        const set = api.storage.get("channel") !== at.channelId;
        api.storage.set("channel", set ? at.channelId : "");
        return { local: set ? "Discord opens here from now on. Use /startupchannel here again to stop that." : "Discord no longer opens here." };
      },
    });
  },
});
