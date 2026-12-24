typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-whois",
  name: "Whois",
  description: "/whois looks up a user by mention or ID: when they signed up, their badges, and their roles here.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "Whois", by: ["catsoft"], differs: "Text instead of a card, and without permissions or mutual servers." },
  start(api) {
    const d = api.discord;
    const BADGES = [[1, "Discord staff"], [2, "Partner"], [4, "HypeSquad Events"], [8, "Bug hunter"], [64, "Bravery"], [128, "Brilliance"], [256, "Balance"], [512, "Early supporter"], [16384, "Gold bug hunter"], [131072, "Early verified bot developer"], [262144, "Moderator programs alumni"], [4194304, "Active developer"]];
    const day = (ms) => "<t:" + Math.floor(ms / 1000) + ":F>";
    d.addCommand({
      name: "whois", description: "Look up a user",
      options: [{ name: "user", description: "By mention", type: "user" }, { name: "id", description: "By ID" }],
      run(args, at) {
        const id = String(args.user || args.id || "").trim();
        if (!args.user && !/^\d{16,20}$/.test(id)) return { local: "Give a user, or the ID of one (16 to 20 digits)." };
        const guildId = at.channel && at.channel.guild_id;
        return d.http().get({ url: "/users/" + id }).then((r) => {
          const u = r.body;
          const flags = u.public_flags || u.flags || 0;
          const badges = BADGES.filter((b) => flags & b[0]).map((b) => b[1]);
          const member = guildId && d.member(guildId, id);
          const roles = guildId ? d.roles(guildId) : {};
          return { local: [
            "**" + d.nameOf(u) + "** (" + u.username + ")" + (u.bot ? " · bot" : "") + (u.system ? " · system" : ""),
            "ID: " + u.id,
            "Signed up: " + day(d.idTime(u.id)),
            badges.length ? "Badges: " + badges.join(", ") : null,
            u.avatar ? "Avatar: <https://cdn.discordapp.com/avatars/" + u.id + "/" + u.avatar + (u.avatar.indexOf("a_") === 0 ? ".gif" : ".png") + "?size=1024>" : null,
            member && member.nick ? "Nickname: " + member.nick : null,
            member && member.joinedAt ? "Joined: " + day(new Date(member.joinedAt).getTime()) : null,
            member && member.roles.length ? "Roles: " + member.roles.map((role) => (roles[role] ? roles[role].name : role)).join(", ") : null,
          ].filter(Boolean).join("\n") };
        }, (e) => ({ local: e && e.status === 404 ? "There is no user with the ID " + id + "." : "Discord couldn't be asked" + (e && e.status ? " (status " + e.status + ")" : "") + ". Try again later." }));
      },
    });
  },
});
