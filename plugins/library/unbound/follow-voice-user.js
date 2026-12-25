typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-follow-voice-user",
  name: "Follow voice user",
  description: "Moves you to the voice channel a friend joins, after /follow.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Follow Voice User", by: ["TheArmagan", "adrian"], differs: "Follows until you use /unfollow or close Discord." },
  settings: {
    items: [
      { type: "switch", key: "inVoice", title: "Only while you are in a call", default: false },
      { type: "switch", key: "leave", title: "Leave when they leave", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    let who = null;
    let last; // the channel they were in when last looked at
    const mine = () => { const s = d.store("SelectedChannelStore"); return (s && s.getVoiceChannelId()) || null; };
    function theirs() {
      const s = d.store("VoiceStateStore");
      const state = s && typeof s.getVoiceStateForUser === "function" ? s.getVoiceStateForUser(who) : null;
      return (state && state.channelId) || null;
    }
    function go(channelId) {
      const actions = d.props("selectVoiceChannel", "selectChannel");
      const now = mine();
      if (!actions || channelId === now) return;
      if (channelId ? api.settings.get("inVoice") && !now : !api.settings.get("leave") || !now) return;
      actions.selectVoiceChannel(channelId);
    }
    d.on("VOICE_STATE_UPDATES", (event) => {
      if (!who) return;
      (event.voiceStates || []).forEach((s) => {
        const at = s.channelId || null;
        if (s.userId !== who || at === last) return; // muted, for example
        last = at;
        go(at);
      });
    });
    d.addCommand({
      name: "follow", description: "Follows a friend from one voice channel to the next", options: [{ name: "user", description: "The friend", type: "user", required: true }],
      run(args) {
        const relations = d.store("RelationshipStore");
        const name = d.nameOf(d.user(args.user));
        if (!relations || !relations.isFriend(args.user)) return { local: "You can only follow friends." };
        who = args.user;
        last = theirs();
        if (last) go(last);
        api.ui.toast("Following " + name);
        return undefined;
      },
    });
    d.addCommand({
      name: "unfollow", description: "Stops following your friend in voice channels",
      run() {
        api.ui.toast(who ? "No longer following " + d.nameOf(d.user(who)) : "You follow nobody");
        who = null;
      },
    });
  },
});
