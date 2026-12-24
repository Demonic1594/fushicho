typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-call-join-confirmation",
  name: "Call join confirmation",
  description: "Asks before you join a voice channel or call someone.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Call Join Confirmation", by: ["adrian"] },
  settings: {
    items: [
      { type: "switch", key: "voice", title: "Before joining a voice channel", default: true },
      { type: "switch", key: "calls", title: "Before calling someone", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    const ringing = new Set(); // calls waiting for an answer: taking one needs no question
    let calling = { id: "", until: 0 }; // calling somebody also joins the call: one question is enough
    function nameOf(channelId) {
      const channel = d.channel(channelId) || {};
      return channel.name || (channel.recipients || []).map((id) => d.nameOf(d.user(id))).join(", ") || "this channel";
    }
    function ring(event) {
      const me = (d.me() || {}).id;
      if ((event.ringing || []).indexOf(me) !== -1 || !!(event.ongoingRings && event.ongoingRings[me])) ringing.add(event.channelId);
      else ringing.delete(event.channelId);
    }
    d.on("CALL_CREATE", ring);
    d.on("CALL_UPDATE", ring);
    d.on("CALL_DELETE", (event) => ringing.delete(event.channelId));
    d.hold(["selectVoiceChannel", "selectChannel"], "selectVoiceChannel", (args) => {
      const id = args[0];
      const selected = d.store("SelectedChannelStore");
      if (!id || !api.settings.get("voice") || ringing.has(id) || (selected && selected.getVoiceChannelId() === id)) return undefined;
      if (calling.id === id && Date.now() < calling.until) return undefined;
      return d.confirm({ title: "Join " + nameOf(id) + "?", confirm: "Join" });
    });
    d.hold(["call", "ring", "stopRinging"], "call", (args) => {
      if (!args[0] || !api.settings.get("calls")) return undefined;
      return d.confirm({ title: (args[1] ? "Video call " : "Call ") + nameOf(args[0]) + "?", confirm: "Call" }).then((yes) => {
        if (yes) calling = { id: args[0], until: Date.now() + 5000 };
        return yes;
      });
    });
  },
});
