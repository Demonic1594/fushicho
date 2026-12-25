typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-voice-rejoin",
  name: "Voice rejoin",
  description: "Takes you back into your call when Discord restarts.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "VoiceRejoin", by: ["omaw", "keircn"] },
  settings: {
    items: [
      { type: "number", key: "delay", title: "Wait before joining", description: "Seconds", min: 1, max: 30, step: 1, default: 2 },
      { type: "number", key: "timeout", title: "Not after", description: "Seconds since you were last in the call", min: 15, max: 600, step: 15, default: 30 },
      { type: "switch", key: "empty", title: "Also when nobody is in the call any more", default: false },
      { type: "switch", key: "dms", title: "Only calls in direct messages and groups", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    const NOTE_MS = 10000;
    const current = () => { const s = d.store("SelectedChannelStore"); return s && s.getVoiceChannelId(); };
    const note = (channelId) => api.storage.set("call", { channelId: channelId, at: Date.now() });
    d.on("VOICE_STATE_UPDATES", (event) => {
      const mine = (event.voiceStates || []).filter((s) => s.userId === (d.me() || {}).id)[0];
      if (!mine) return;
      const now = current(); // null for a call on your computer
      if (now) note(now);
      else if (!mine.channelId) api.storage.remove("call"); // you left
    });
    // How long ago you were in it is counted from here, not from when you joined.
    d.every(NOTE_MS, () => { const call = api.storage.get("call"); if (call && current() === call.channelId) note(call.channelId); });
    d.on("CONNECTION_OPEN", () => {
      const call = api.storage.get("call");
      if (!call || current() || Date.now() - call.at > api.settings.get("timeout") * 1000) return;
      d.later(api.settings.get("delay") * 1000, () => {
        const channel = d.channel(call.channelId);
        const voice = d.props("selectVoiceChannel", "selectChannel");
        const states = d.store("VoiceStateStore");
        const others = Object.keys((states && states.getVoiceStatesForChannel(call.channelId)) || {}).filter((id) => id !== d.me().id);
        if (!channel || !voice || current() || (channel.guild_id && api.settings.get("dms")) || (!others.length && !api.settings.get("empty"))) return api.storage.remove("call");
        return voice.selectVoiceChannel(call.channelId);
      });
    });
  },
});
