typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-status-while-active",
  name: "Status while active",
  description: "Changes your status while you are in a call, and back afterwards.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "StatusWhileActive", by: ["smuki"], differs: "Only for calls on this phone." },
  settings: {
    items: [{ type: "select", key: "status", title: "Status in a call", options: [{ label: "Online", value: "online" }, { label: "Idle", value: "idle" }, { label: "Do Not Disturb", value: "dnd" }, { label: "Invisible", value: "invisible" }], default: "dnd" }],
  },
  start(api) {
    const d = api.discord;
    const setting = () => (d.props("StatusSetting") || {}).StatusSetting;
    function look(inCall) {
      const status = setting();
      if (!status) return;
      const before = api.storage.get("before");
      const wanted = api.settings.get("status");
      if (inCall && !before && status.getSetting() !== wanted) {
        api.storage.set("before", status.getSetting()); // kept, should Discord close in the call
        status.updateSetting(wanted);
      } else if (!inCall && before) {
        api.storage.remove("before");
        status.updateSetting(before);
      }
    }
    const now = () => { const s = d.store("SelectedChannelStore"); return !!(s && s.getVoiceChannelId()); };
    d.on("VOICE_STATE_UPDATES", (event) => {
      if ((event.voiceStates || []).some((s) => s.userId === (d.me() || {}).id)) look(now()); // not for a call on your computer
    });
    d.on("CONNECTION_OPEN", () => d.later(5000, () => look(now())));
    if (now()) look(true);
    api.onStop(() => look(false));
  },
});
