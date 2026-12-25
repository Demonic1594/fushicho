typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-member-count",
  name: "Member count",
  description: "/membercount shows how many people are online, in the server and in its voice channels.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "MemberCount", by: ["Ven", "Commandtechno", "Apexo"], differs: "A command instead of a line over the member list." },
  start(api) {
    const d = api.discord;
    const count = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, "\u202f");
    function talking(guildId) {
      const channels = d.store("GuildChannelStore");
      const states = d.store("VoiceStateStore");
      const list = channels && states ? (channels.getChannels(guildId) || {}).VOCAL || [] : [];
      return list.reduce((sum, c) => sum + Object.keys(states.getVoiceStatesForChannel(c.channel.id) || {}).length, 0);
    }
    d.addCommand({
      name: "membercount", description: "How many people are here",
      run(args, at) {
        const guild = at.channel && at.channel.guild_id && d.guild(at.channel.guild_id);
        if (!guild) return { local: "Use this in a server." };
        const text = (online, all) => ({ local: "**" + guild.name + "**\n" + (typeof online === "number" ? "\u{1F7E2} " + count(online) + " online \u00b7 " : "") + "\u{1F465} " + count(all) + " members \u00b7 \u{1F50A} " + count(talking(guild.id)) + " in voice" });
        return d.http().get({ url: "/guilds/" + guild.id, query: { with_counts: true } }).then((r) => text(r.body.approximate_presence_count, r.body.approximate_member_count)).then(undefined, () => {
          const known = d.store("GuildMemberCountStore");
          return known && known.getMemberCount(guild.id) ? text(undefined, known.getMemberCount(guild.id)) : { local: "Couldn't count. Try again later." };
        });
      },
    });
  },
});
