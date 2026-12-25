typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-user-voice-show",
  name: "User voice show",
  description: "Shows a speaker next to people in the chat who are in a voice channel, and takes you there.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "UserVoiceShow", by: ["Nuckyz", "LordElias"], differs: "In the chat only, as it was when the message was drawn. The channel's name is in the message's menu." },
  start(api) {
    const d = api.discord;
    const CONNECT = 1048576;
    const VIEW = 1024;
    function where(id) {
      const states = d.store("VoiceStateStore");
      const state = states && states.getVoiceStateForUser && states.getVoiceStateForUser(id);
      const channel = state && state.channelId && d.channel(state.channelId);
      return channel && (!channel.guild_id || d.can(VIEW, channel)) ? channel : null;
    }
    d.onRow((row, message) => {
      const channel = row.username && where(message.author.id);
      if (channel) row.username += channel.guild_id && !d.can(CONNECT, channel) ? " \u{1F512}" : " \u{1F50A}";
    });
    d.addMessageAction({
      label: (m) => "In voice: " + (where(m.author.id).name || "a call"), icon: "VoiceNormalIcon", show: (m) => !!(m.author && where(m.author.id)),
      run: (m) => { d.openChannel(where(m.author.id).id); },
    });
  },
});
