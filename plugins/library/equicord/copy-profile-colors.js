typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-copy-profile-colors",
  name: "Copy profile colors",
  description: "Copies the two colours of someone's profile.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "CopyProfileColors", by: ["Crxa", "Cortex", "Gir0fa"], differs: "In a message's menu instead of a person's." },
  start(api) {
    const d = api.discord;
    const hex = (n) => "#" + ("00000" + (n & 0xffffff).toString(16)).slice(-6);
    function copy(m, server) {
      const channel = d.channel(m.channel_id) || {};
      const query = { with_mutual_guilds: false };
      if (channel.guild_id) query.guild_id = channel.guild_id;
      return d.http().get({ url: "/users/" + m.author.id + "/profile", query: query }).then((r) => {
        const profile = (r.body && r.body[server ? "guild_member_profile" : "user_profile"]) || {};
        const colors = profile.theme_colors;
        if (!colors || colors.length < 2) return api.ui.toast((server ? "This server profile" : "This profile") + " has no colours");
        return d.copy("Primary-color " + hex(colors[0]) + ", Secondary-Color " + hex(colors[1]), "Profile colours copied");
      }, () => api.ui.toast("Couldn't read the profile. Try again later."));
    }
    const person = (m) => !!(m.author && !m.webhookId);
    d.addMessageAction({ label: "Copy profile colours", icon: "PaintPaletteIcon", show: person, run: (m) => copy(m, false) });
    d.addMessageAction({ label: "Copy server profile colours", icon: "PaintPaletteIcon", show: (m) => person(m) && !!(d.channel(m.channel_id) || {}).guild_id, run: (m) => copy(m, true) });
  },
});
