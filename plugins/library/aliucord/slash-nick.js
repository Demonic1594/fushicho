typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-slash-nick",
  name: "Slash nick",
  description: "/nick changes your nickname in this server.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "SlashNick", by: ["rushii"], differs: "Only where Discord has no /nick of its own; Discord 357 has one." },
  start(api) {
    const d = api.discord;
    const remove = d.addCommand({
      name: "nick", description: "Change your nickname in this server",
      options: [{ name: "nickname", description: "Leave out to reset it" }],
      run(args, at) {
        const guild = at.channel && at.channel.guild_id && d.guild(at.channel.guild_id);
        if (!guild) return { local: "You only have nicknames in a server." };
        if (!d.can(1 << 26, guild)) return { local: "You aren't allowed to change your nickname in this server." };
        const nick = args.nickname || "";
        return d.http().patch({ url: "/guilds/" + guild.id + "/members/@me", body: { nick: nick } }).then(() => ({ local: nick ? "Your nickname here is now **" + nick + "**." : "Your nickname here is reset." }));
      },
    });
    // Discord's own list, before the commands of plugins are added to it.
    d.replace(["getBuiltInCommands"], "getBuiltInCommands", (args, original) => {
      const list = original(...args);
      if (Array.isArray(list) && list.some((c) => c && (c.untranslatedName || c.name) === "nick")) remove();
      return list;
    });
  },
});
