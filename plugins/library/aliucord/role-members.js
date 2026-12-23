typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-role-members",
  name: "Role members",
  description: "/rolemembers lists who has a role.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "RoleMembers", by: ["Nyako"], differs: "Lists the members this phone has loaded; it doesn't ask Discord for the others." },
  start(api) {
    const d = api.discord;
    d.addCommand({
      name: "rolemembers", description: "Who has a role",
      options: [{ name: "role", description: "The role", type: "role", required: true }],
      run(args, at) {
        const guildId = at.channel && at.channel.guild_id;
        const role = guildId && d.roles(guildId)[args.role];
        if (!role) return { local: "Pick a role of this server." };
        const everyone = role.id === guildId;
        const names = d.store("GuildMemberStore").getMembers(guildId).filter((m) => everyone || m.roles.indexOf(role.id) !== -1).map((m) => {
          const user = d.user(m.userId);
          return m.nick ? m.nick + " (" + (user ? user.username : m.userId) + ")" : user ? user.username : m.userId;
        }).sort();
        const shown = names.slice(0, 50);
        return { local: "**" + role.name + "** · " + names.length + " loaded\n" + (shown.join("\n") || "Nobody this phone knows of.") + (names.length > shown.length ? "\n… and " + (names.length - shown.length) + " more" : "") };
      },
    });
  },
});
