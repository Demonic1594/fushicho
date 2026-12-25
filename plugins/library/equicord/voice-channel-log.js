typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-voice-channel-log",
  name: "Voice channel log",
  description: "/voicelog shows who joined, left or did something in your call.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "VoiceChannelLog", by: ["Sqaaakoi", "thororen", "nyx", "Moxxie", "Fres", "amy"], differs: "A command instead of a window. Sounds are named, not played again; activities aren't listed. The log is empty after a restart, like the original's." },
  settings: {
    items: [
      { type: "switch", key: "joins", title: "Joining and leaving", default: true },
      { type: "switch", key: "sounds", title: "Sounds from the soundboard", default: true },
      { type: "switch", key: "mutes", title: "Being muted by the server", default: true },
      { type: "switch", key: "video", title: "Camera", default: true },
      { type: "switch", key: "streams", title: "Sharing the screen", default: true },
      { type: "switch", key: "blocked", title: "Leave out people I blocked", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    const MOST = 300; // lines per channel
    const SHOWN = 25;
    const logs = new Map();
    const known = new Map(); // how each person in the channel was last
    let here = null; // the channel you're in
    let last = null; // or were in last
    const placeName = (id) => (d.channel(id) || {}).name || "another channel";
    function add(kind, userId, text) {
      const relations = d.store("RelationshipStore");
      if (!api.settings.get(kind) || (api.settings.get("blocked") && relations && relations.isBlocked(userId))) return;
      if (!logs.has(here)) logs.set(here, []);
      const list = logs.get(here);
      list.push({ at: Date.now(), userId: userId, text: text });
      if (list.length > MOST) list.shift();
    }
    const keep = (s) => known.set(s.userId, { channelId: s.channelId || null, mute: !!s.mute, deaf: !!s.deaf, selfVideo: !!s.selfVideo, selfStream: !!s.selfStream });
    function enter(channelId) {
      here = channelId || null;
      if (!here) return;
      last = here;
      const states = d.store("VoiceStateStore");
      const there = states ? states.getVoiceStatesForChannel(here) || {} : {};
      Object.keys(there).forEach((id) => keep(Object.assign({ channelId: here }, there[id], { userId: id })));
    }
    function look(s) {
      const me = (d.me() || {}).id;
      const was = known.get(s.userId) || {};
      const from = was.channelId !== undefined ? was.channelId : s.oldChannelId || null;
      const to = s.channelId || null;
      if (s.userId === me) {
        if (to !== here) {
          if (here) add("joins", me, to ? "moved to " + placeName(to) : "left");
          known.clear();
          enter(to);
          if (to) add("joins", me, "joined");
        }
      } else if (here && to === here && from !== here) {
        add("joins", s.userId, from ? "came from " + placeName(from) : "joined");
      } else if (here && from === here && to !== here) {
        add("joins", s.userId, to ? "moved to " + placeName(to) : "left");
      }
      if (here && to === here && was.channelId === here) {
        if (!!s.mute !== was.mute) add("mutes", s.userId, s.mute ? "was muted by the server" : "is no longer muted by the server");
        if (!!s.deaf !== was.deaf) add("mutes", s.userId, s.deaf ? "was deafened by the server" : "is no longer deafened by the server");
        if (!!s.selfVideo !== was.selfVideo) add("video", s.userId, s.selfVideo ? "turned on the camera" : "turned off the camera");
        if (!!s.selfStream !== was.selfStream) add("streams", s.userId, s.selfStream ? "started sharing the screen" : "stopped sharing the screen");
      }
      if (to === here || s.userId === me) keep(s);
      else known.delete(s.userId);
    }
    d.on("VOICE_STATE_UPDATES", (event) => (event.voiceStates || []).forEach(look));
    d.on("VOICE_CHANNEL_EFFECT_SEND", (event) => {
      if (event.soundId && event.channelId === here) add("sounds", event.userId, "played a sound" + (event.emoji && event.emoji.name ? " " + event.emoji.name : ""));
    });
    const selected = d.store("SelectedChannelStore");
    if (selected && selected.getVoiceChannelId()) enter(selected.getVoiceChannelId()); // turned on in a call
    d.addCommand({
      name: "voicelog", description: "What happened in your call",
      options: [{ name: "channel", description: "Another voice channel you were in", type: "channel" }, { name: "clear", description: "Empty the log", type: "switch" }],
      run(args) {
        const id = args.channel || here || last;
        const list = logs.get(id) || [];
        if (args.clear) logs.delete(id);
        if (args.clear) return { local: "The log is empty." };
        if (!list.length) return { local: "Nothing is in the log yet. It starts when you join a call." };
        const name = (userId) => (userId === d.me().id ? d.nameOf(d.me()) : d.nameOf(d.user(userId)));
        return { local: "**" + placeName(id) + "**" + (list.length > SHOWN ? ", the last " + SHOWN + " of " + list.length : "") + list.slice(-SHOWN).map((e) => "\n<t:" + Math.floor(e.at / 1000) + ":T> **" + name(e.userId) + "** " + e.text).join("") };
      },
    });
  },
});
