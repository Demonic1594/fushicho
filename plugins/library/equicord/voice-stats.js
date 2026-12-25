typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-voice-stats",
  name: "Voice stats",
  description: "/voicetime shows how long you have been in calls with people.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "VoiceStats", by: ["Moowi"], differs: "A command, with a list of the people you talked with longest, instead of a line on the profile." },
  start(api) {
    const d = api.discord;
    const SAVE_MS = 30000;
    const totals = Object.assign({}, api.storage.get("totals")); // seconds by person
    const since = new Map(); // who is in the call with you, and from when
    let here = null;
    function count() {
      const now = Date.now();
      since.forEach((from, id) => {
        const s = Math.floor((now - from) / 1000);
        if (s <= 0) return;
        totals[id] = (totals[id] || 0) + s;
        since.set(id, from + s * 1000);
      });
    }
    const save = () => { if (since.size) { count(); api.storage.set("totals", totals); } };
    function enter(channelId) {
      save();
      since.clear();
      here = channelId || null;
      const states = here && d.store("VoiceStateStore");
      Object.keys((states && states.getVoiceStatesForChannel(here)) || {}).forEach((id) => { if (id !== (d.me() || {}).id) since.set(id, Date.now()); });
    }
    d.on("VOICE_STATE_UPDATES", (event) => {
      const me = (d.me() || {}).id;
      (event.voiceStates || []).forEach((s) => {
        if (s.userId === me) {
          if ((s.channelId || null) !== here) enter(s.channelId);
        } else if (here && s.channelId === here) {
          if (!since.has(s.userId)) since.set(s.userId, Date.now());
        } else if (since.has(s.userId)) {
          save();
          since.delete(s.userId);
        }
      });
    });
    const selected = d.store("SelectedChannelStore");
    if (selected && selected.getVoiceChannelId()) enter(selected.getVoiceChannelId());
    d.every(SAVE_MS, save);
    api.onStop(save);
    const duration = (s) => (s >= 3600 ? Math.floor(s / 3600) + "h " : "") + (s >= 60 ? Math.floor((s % 3600) / 60) + "m " : "") + (s % 60) + "s";
    d.addCommand({
      name: "voicetime", description: "How long you were in calls with people",
      options: [{ name: "user", description: "One person. Left out: those you talked with longest", type: "user" }],
      run(args) {
        count();
        if (args.user) return { local: totals[args.user] ? "You have been in calls with " + d.nameOf(d.user(args.user)) + " for " + duration(totals[args.user]) + "." : "You have not been in a call with " + d.nameOf(d.user(args.user)) + " since this plugin runs." };
        const list = Object.keys(totals).sort((a, b) => totals[b] - totals[a]).slice(0, 10);
        return { local: list.length ? list.map((id, i) => (i + 1) + ". " + (d.user(id) ? d.nameOf(d.user(id)) : "<@" + id + ">") + ": " + duration(totals[id])).join("\n") : "You have not been in a call since this plugin runs." };
      },
    });
  },
});
