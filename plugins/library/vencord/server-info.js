typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-server-info",
  name: "Server info",
  description: "/serverinfo tells who owns this server, how old it is, and how many members, channels and roles it has.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ServerInfo", by: ["Ven", "Nuckyz"], differs: "A slash command that answers in the chat, only to you, instead of a window. It doesn't list friends and blocked people in the server." },
  start(api) {
    const d = api.discord;
    d.addCommand({
      name: "serverinfo", description: "About this server",
      run(args, at) {
        const guild = at.channel && at.channel.guild_id && d.guild(at.channel.guild_id);
        if (!guild) return { local: "This isn't a server." };
        const channels = d.store("ChannelStore").getMutableGuildChannelsForGuild(guild.id);
        const counts = d.store("GuildMemberCountStore");
        const members = counts && counts.getMemberCount(guild.id);
        const online = counts && counts.getOnlineCount && counts.getOnlineCount(guild.id);
        const owner = d.user(guild.ownerId);
        const joined = guild.joinedAt && Math.round(new Date(guild.joinedAt).getTime() / 1000);
        const image = (kind, hash) => "https://cdn.discordapp.com/" + kind + "/" + guild.id + "/" + hash + (hash.indexOf("a_") === 0 ? ".gif" : ".png") + "?size=1024";
        return { local: [
          "**" + guild.name + "** (" + guild.id + ")",
          guild.description,
          "Owner: " + (owner ? d.nameOf(owner) + " (" + owner.username + ")" : guild.ownerId || "unknown"),
          "Made: <t:" + Math.floor(d.idTime(guild.id) / 1000) + ":D>" + (joined ? " · You joined: <t:" + joined + ":D>" : ""),
          members ? "Members: " + members + (online ? ", " + online + " online" : "") : null,
          "Channels: " + Object.keys(channels || {}).length,
          "Roles: " + Object.keys(d.roles(guild.id)).filter((id) => id !== guild.id).length,
          "Boost level: " + (guild.premiumTier || 0) + (guild.premiumSubscriberCount ? ", " + guild.premiumSubscriberCount + " boosts" : ""),
          guild.preferredLocale ? "Language: " + guild.preferredLocale : null,
          "Verification level: " + (["None", "Low", "Medium", "High", "Highest"][guild.verificationLevel || 0] || "unknown"),
          guild.vanityURLCode ? "Link: https://discord.gg/" + guild.vanityURLCode : null,
          guild.icon ? "Icon: <" + image("icons", guild.icon) + ">" : null,
          guild.banner ? "Banner: <" + image("banners", guild.banner) + ">" : null,
        ].filter(Boolean).join("\n") };
      },
    });
  },
});
