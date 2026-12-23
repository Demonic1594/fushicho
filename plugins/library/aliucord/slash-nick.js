typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-slash-nick",
  name: "Slash nick",
  description: "/nick changes your nickname in this server.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "SlashNick", by: ["rushii"] },
  start(api) {
    const d = api.discord;
    d.addCommand({
      name: "nick", description: "Change your nickname in this server",
      options: [{ name: "nickname", description: "Leave out to reset it" }],
      run(args, at) {
        const guild = at.channel && at.channel.guild_id && d.guild(at.channel.guild_id);
        if (!guild) return { local: "You only have nicknames in a server." };
        const permissions = d.store("PermissionStore");
        if (permissions && !permissions.can(BigInt(1 << 26), guild)) return { local: "You aren't allowed to change your nickname in this server." };
        const nick = args.nickname || "";
        return d.http().patch({ url: "/guilds/" + guild.id + "/members/@me", body: { nick: nick } }).then(() => ({ local: nick ? "Your nickname here is now **" + nick + "**." : "Your nickname here is reset." }));
      },
    });
  },
});
