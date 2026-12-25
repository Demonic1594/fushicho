typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-voice-join-messages",
  name: "Voice join messages",
  description: "Shows a line in a friend's direct messages when they join a voice channel.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "VoiceJoinMessages", by: ["Sqaaakoi", "thororen"] },
  settings: {
    items: [
      { type: "switch", key: "members", title: "Say who else is there", default: true },
      { type: "switch", key: "count", title: "Say how many others are there", default: false },
      { type: "switch", key: "self", title: "Also when I am in the same channel", default: false },
      { type: "switch", key: "silent", title: "Silent", description: "Without a notification", default: false },
      { type: "text", key: "allowed", title: "Only these friends", description: "User IDs with commas between them", default: "" },
      { type: "text", key: "ignored", title: "Not these friends", description: "User IDs with commas between them", default: "" },
    ],
  },
  start(api) {
    const d = api.discord;
    const VIEW_CHANNEL = 1024;
    const ONLY_YOU = 64;
    const NO_NOTIFICATION = 4096;
    const MOST_NAMES = 10;
    function wanted(id) {
      const relations = d.store("RelationshipStore");
      if (!relations || !relations.isFriend(id) || relations.isBlocked(id)) return false;
      const allowed = d.ids(api.settings.get("allowed"));
      return d.ids(api.settings.get("ignored")).indexOf(id) === -1 && (!allowed.length || allowed.indexOf(id) !== -1);
    }
    function others(channelId, userId) {
      const states = d.store("VoiceStateStore");
      return Object.keys((states && states.getVoiceStatesForChannel(channelId)) || {}).filter((id) => id !== userId);
    }
    function say(channelId, userId, content) {
      const made = d.props("createBotMessage");
      const author = d.user(userId);
      if (!made || !author) return;
      const message = Object.assign(made.createBotMessage({ channelId: channelId, content: content, embeds: [] }), { author: author, flags: ONLY_YOU | (api.settings.get("silent") ? NO_NOTIFICATION : 0) });
      const store = d.store("MessageStore");
      const actions = d.props("sendMessage", "receiveMessage");
      // An unopened chat is loaded first, or loading it later would drop the line.
      const loaded = store && store.hasPresent && !store.hasPresent(channelId) && actions && actions.fetchMessages ? Promise.resolve(actions.fetchMessages({ channelId: channelId })) : Promise.resolve();
      const show = () => d.dispatch({ type: "MESSAGE_CREATE", channelId: channelId, message: message, optimistic: true, sendMessageOptions: {}, isPushNotification: false });
      loaded.then(show, show);
    }
    d.on("VOICE_STATE_UPDATES", (event) => (event.voiceStates || []).forEach((s) => {
      const me = (d.me() || {}).id;
      if (!s.channelId || s.oldChannelId || s.userId === me || !wanted(s.userId)) return;
      const channel = d.channel(s.channelId);
      const channels = d.store("ChannelStore");
      const dm = channels && channels.getDMFromUserId(s.userId);
      const selected = d.store("SelectedChannelStore");
      if (!channel || !dm || !d.can(VIEW_CHANNEL, channel)) return;
      if (!api.settings.get("self") && selected && selected.getVoiceChannelId() === s.channelId) return;
      const there = others(s.channelId, s.userId);
      let text = "Joined voice channel <#" + s.channelId + ">";
      if (api.settings.get("count") && there.length) text += " with " + there.length + " other member" + (there.length === 1 ? "" : "s");
      if (api.settings.get("members") && there.length) text += (api.settings.get("count") ? ": " : " with ") + there.slice(0, MOST_NAMES).map((id) => "<@" + id + ">").join(", ") + (there.length > MOST_NAMES ? " and others" : "");
      if ((api.settings.get("count") || api.settings.get("members")) && !there.length) text += ", nobody else is in the voice channel";
      say(dm, s.userId, text);
    }));
  },
});
