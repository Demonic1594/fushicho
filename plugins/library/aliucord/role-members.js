typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-role-members",
  name: "Role members",
  description: "/rolemembers lists who has a role.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "RoleMembers", by: ["Nyako"], differs: "An answer in the chat instead of a page of its own." },
  start(api) {
    const d = api.discord;
    const MOST = 100; // Discord names no more
    const SHOWN = 50;
    // Discord sends people this phone doesn't have when it is asked for them; waits for that a moment.
    function load(guildId, ids) {
      const unknown = () => ids.filter((id) => !d.user(id));
      if (!unknown().length) return Promise.resolve();
      d.dispatch({ type: "GUILD_MEMBERS_REQUEST", guildIds: [guildId], userIds: unknown(), presences: false });
      return new Promise((resolve) => {
        (function look(left) {
          if (!left || !unknown().length) return resolve();
          return d.later(250, () => look(left - 1));
        })(12);
      });
    }
    d.addCommand({
      name: "rolemembers", description: "Who has a role",
      options: [{ name: "role", description: "The role", type: "role", required: true }],
      run(args, at) {
        const guildId = at.channel && at.channel.guild_id;
        const role = guildId && d.roles(guildId)[args.role];
        if (!role) return { local: "Pick a role of this server." };
        const everyone = role.id === guildId;
        const known = () => d.store("GuildMemberStore").getMembers(guildId).filter((m) => everyone || m.roles.indexOf(role.id) !== -1).map((m) => m.userId);
        const asked = everyone ? Promise.resolve(null) : d.http().get({ url: "/guilds/" + guildId + "/roles/" + role.id + "/member-ids" }).then((r) => (Array.isArray(r.body) ? r.body : null), () => null);
        return asked.then((ids) => (ids ? load(guildId, ids.slice(0, SHOWN)) : Promise.resolve()).then(() => {
          const names = (ids || known()).map((id) => {
            const user = d.user(id);
            const nick = (d.member(guildId, id) || {}).nick;
            return nick ? nick + " (" + (user ? user.username : id) + ")" : user ? user.username : id;
          });
          const shown = ids ? names.slice(0, SHOWN).sort() : names.sort().slice(0, SHOWN); // only the first ones were asked for
          const count = ids ? names.length + (names.length >= MOST ? " or more" : "") : names.length + " loaded";
          return { local: "**" + role.name + "** · " + count + "\n" + (shown.join("\n") || (ids ? "Nobody." : "Nobody this phone knows of.")) + (names.length > shown.length ? "\n… and " + (names.length - shown.length) + " more" : "") };
        }));
      },
    });
  },
});
