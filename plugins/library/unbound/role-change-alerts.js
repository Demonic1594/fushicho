typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-role-change-alerts",
  name: "Role change alerts",
  description: "Tells you when you get or lose a role.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Role Change Alerts", by: ["adrian"], differs: "As a short note at the bottom of the screen." },
  settings: {
    items: [
      { type: "switch", key: "gained", title: "New roles", default: true },
      { type: "switch", key: "lost", title: "Roles you lose", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    d.intercept(["GUILD_MEMBER_UPDATE"], (event) => { // before Discord takes it over, so the old roles are still known
      const me = d.me();
      const before = me && event.user && event.user.id === me.id && Array.isArray(event.roles) && (d.member(event.guildId, me.id) || {}).roles;
      if (!Array.isArray(before)) return;
      const tell = (ids, verb) => ids.forEach((id) => api.ui.toast("You " + verb + " the role " + (d.roles(event.guildId)[id] || { name: id }).name + " in " + (d.guild(event.guildId) || { name: "a server" }).name));
      if (api.settings.get("gained")) tell(event.roles.filter((id) => before.indexOf(id) === -1), "got");
      if (api.settings.get("lost")) tell(before.filter((id) => event.roles.indexOf(id) === -1), "lost");
    });
  },
});
