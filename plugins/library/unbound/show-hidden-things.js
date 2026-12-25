typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-show-hidden-things",
  name: "Show hidden things",
  description: "Shows who is timed out and that a server's invites are paused, also when you aren't a moderator.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Show Hidden Things", by: ["Dolfies", "adrian"] },
  settings: {
    items: [
      { type: "switch", key: "timeouts", title: "Timeouts", description: "Discord's mark next to the name in chat", default: true },
      { type: "switch", key: "invites", title: "Paused invites", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    d.onRow((row, message) => {
      const guildId = (d.channel(message.channel_id) || {}).guild_id;
      if (!guildId || !message.author || !api.settings.get("timeouts")) return;
      const until = (d.member(guildId, message.author.id) || {}).communicationDisabledUntil;
      if (until && new Date(until) > Date.now()) row.communicationDisabled = true;
    });
    d.replace(["useInvitesDisabledPermission"], "useInvitesDisabledPermission", (args, original) => {
      const allowed = original(...args); // a hook: always runs
      return api.settings.get("invites") || allowed;
    });
  },
});
