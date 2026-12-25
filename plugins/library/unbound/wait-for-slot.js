typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-wait-for-slot",
  name: "Wait for slot",
  description: "Joins a full voice channel as soon as somebody leaves it, after /wait-for-slot.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Wait For Slot", by: ["adrian"] },
  start(api) {
    const d = api.discord;
    const VOICE = 2;
    let waiting = null; // a channel's ID
    const nameOf = (id) => (d.channel(id) || {}).name || "that channel";
    const limitOf = (id) => (d.channel(id) || {}).userLimit || 0;
    function join() {
      const states = d.store("VoiceStateStore");
      const actions = d.props("selectVoiceChannel", "selectChannel");
      if (!waiting || !states || !actions || Object.keys(states.getVoiceStatesForChannel(waiting) || {}).length >= limitOf(waiting)) return false;
      const id = waiting;
      waiting = null;
      actions.selectVoiceChannel(id);
      return true;
    }
    d.on("VOICE_STATE_UPDATES", () => {
      const id = waiting;
      if (id && join()) api.ui.toast("A slot is free: joining " + nameOf(id));
    });
    d.addCommand({
      name: "wait-for-slot", description: "Joins a full voice channel once there is room", options: [{ name: "channel", description: "The voice channel", type: "channel", required: true }],
      run(args) {
        const channel = d.channel(args.channel);
        if (!channel || channel.type !== VOICE) return { local: "Choose a voice channel." };
        if (!limitOf(channel.id)) return { local: channel.name + " has no limit, you can join it at any time." };
        waiting = channel.id;
        return { local: join() ? "There is room in " + channel.name + ": joining." : "You join " + channel.name + " once somebody leaves. /stop-waiting ends this." };
      },
    });
    d.addCommand({
      name: "stop-waiting", description: "No longer waits for room in a voice channel",
      run() {
        const id = waiting;
        waiting = null;
        return { local: id ? "No longer waiting for " + nameOf(id) + "." : "You aren't waiting for a channel." };
      },
    });
  },
});
