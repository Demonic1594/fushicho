typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-pause-invites-forever",
  name: "Pause invites forever",
  description: "/pauseinvites pauses a server's invites until you turn them on again.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "PauseInvitesForever", by: ["Dolfies", "amia"], differs: "A command instead of a button in the server's settings." },
  start(api) {
    const d = api.discord;
    const MANAGE_SERVER = 32;
    const PAUSED = "INVITES_DISABLED";
    d.addCommand({
      name: "pauseinvites", description: "Pause this server's invites, or let them work again",
      run(args, at) {
        const guild = at.channel && at.channel.guild_id && d.guild(at.channel.guild_id);
        if (!guild) return { local: "Use this in a server." };
        if (!d.can(MANAGE_SERVER, guild)) return { local: "You may not change this server's settings." };
        const features = Array.from(guild.features || []);
        const paused = features.indexOf(PAUSED) !== -1;
        return d.http().patch({ url: "/guilds/" + guild.id, body: { features: paused ? features.filter((f) => f !== PAUSED) : features.concat(PAUSED) } }).then(
          () => ({ local: paused ? "Invites to " + guild.name + " work again." : "Invites to " + guild.name + " are paused until you use /pauseinvites again." }),
          (e) => ({ local: "Discord didn't allow it: " + ((e && e.body && e.body.message) || "try again later") }));
      },
    });
  },
});
