typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-user-messages-pronouns",
  name: "User messages pronouns",
  description: "Shows people's pronouns next to the time of their messages.",
  version: "1.1.2",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "UserMessagesPronouns", by: ["Tyman", "TheKodeToad", "Ven", "Elvyra"], differs: "Only for people whose profile Discord has loaded, for example because you opened it once; it doesn't load profiles by itself." },
  settings: {
    items: [
      { type: "switch", key: "lower", title: "In small letters", default: true },
      { type: "switch", key: "self", title: "Yours too", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    const AUTOMOD = 24;
    // You opened a profile: that person's messages on screen show it now.
    d.on("USER_PROFILE_FETCH_SUCCESS", (event) => {
      const channelId = d.channelId();
      const id = ((event.userProfile || {}).user || {}).id;
      if (channelId && id) d.loaded(channelId).forEach((m) => { if (m.author && m.author.id === id) d.redraw(channelId, m.id); });
    });
    d.onRow((row, message) => {
      const profiles = d.store("UserProfileStore");
      const me = d.me();
      if (!row.timestamp || !profiles || message.author.bot || message.author.system || message.type === AUTOMOD || (me && message.author.id === me.id && !api.settings.get("self"))) return;
      const guildId = (d.channel(message.channel_id) || {}).guild_id;
      const here = guildId && profiles.getGuildMemberProfile && profiles.getGuildMemberProfile(message.author.id, guildId);
      const pronouns = String((here && here.pronouns) || (profiles.getUserProfile(message.author.id) || {}).pronouns || "").replace(/\s+/g, " ").trim();
      if (pronouns) row.timestamp += " · " + (api.settings.get("lower") ? pronouns.toLowerCase() : pronouns);
    });
  },
});
