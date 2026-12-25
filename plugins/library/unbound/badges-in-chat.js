typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-badges-in-chat",
  name: "Badges in chat",
  description: "Shows a person's profile badge next to their name in chat.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Badges In Chat", by: ["Inbestigator", "krystalskullofficial", "adrian"] },
  settings: {
    items: [
      { type: "text", key: "hidden", title: "Badges to leave out", description: "Their IDs, with commas between them", default: "legacy_username, quest_completed, orb_profile_badge" },
      { type: "switch", key: "over", title: "In place of role icons", description: "Discord has room for one of them", default: false },
      { type: "info", title: "Whose", description: "People whose profile Discord has loaded, for example because you opened it." },
    ],
  },
  start(api) {
    const d = api.discord;
    d.on("USER_PROFILE_FETCH_SUCCESS", (event) => {
      const id = ((event.userProfile || {}).user || {}).id;
      const channelId = d.channelId();
      if (channelId && id) d.loaded(channelId).forEach((m) => { if (m.author && m.author.id === id) d.redraw(channelId, m.id); });
    });
    d.onRow((row, message) => {
      const profiles = d.store("UserProfileStore");
      if (!row.username || !profiles || (row.roleIcon && !api.settings.get("over"))) return;
      const hidden = d.ids(api.settings.get("hidden"));
      const badge = ((profiles.getUserProfile(message.author.id) || {}).badges || []).filter((b) => b.icon && hidden.indexOf(b.id) === -1)[0];
      if (!badge) return;
      const name = badge.description || badge.id;
      row.roleIcon = { source: "https://cdn.discordapp.com/badge-icons/" + badge.icon + ".png", name: name, size: 18, alt: name };
    });
  },
});
