typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-mention-haptics",
  name: "Mention haptics",
  description: "Your phone gives a short tap when somebody mentions you or writes to you while Discord is open.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Mention Haptics", by: ["adrian"] },
  settings: {
    items: [
      { type: "select", key: "strength", title: "Strength", options: ["Light", "Medium", "Heavy"], default: "Medium" },
      { type: "switch", key: "direct", title: "For every direct message", default: true },
      { type: "switch", key: "open", title: "Also in the channel you are looking at", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    const DIRECT = [1, 3];
    function mentioned(m, me) {
      const mentions = d.props("isRawMessageMentioned");
      const settings = m.guild_id && d.store("UserGuildSettingsStore");
      const quiet = (name) => !!settings && typeof settings[name] === "function" && !!settings[name](m.guild_id);
      return !!mentions && mentions.isRawMessageMentioned({ rawMessage: m, userId: me.id, suppressEveryone: quiet("isSuppressEveryoneEnabled"), suppressRoles: quiet("isSuppressRolesEnabled") });
    }
    d.on("MESSAGE_CREATE", (event) => {
      const m = event.message;
      const me = d.me();
      if (event.optimistic || !m || !me || !m.author || m.author.id === me.id) return;
      if (m.channel_id === d.channelId() && !api.settings.get("open")) return;
      const direct = api.settings.get("direct") && DIRECT.indexOf((d.channel(m.channel_id) || {}).type) !== -1;
      if (!direct && !mentioned(m, me)) return;
      const haptics = d.props("triggerHapticFeedback");
      const kinds = (haptics && haptics.HapticFeedbackTypes) || {};
      const kind = kinds["IMPACT_" + api.settings.get("strength").toUpperCase()];
      if (haptics) haptics.triggerHapticFeedback(kind === undefined ? 1 : kind);
    });
  },
});
