typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-show-timeout-duration",
  name: "Show timeout duration",
  description: "Shows next to people who were timed out how much longer it lasts.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ShowTimeoutDuration", by: ["Ven", "Sqaaakoi"], differs: "As it was when the message was drawn; it doesn't count down." },
  start(api) {
    const d = api.discord;
    const MINUTE = 60000;
    function text(ms) {
      const m = Math.ceil(ms / MINUTE);
      const parts = [[Math.floor(m / 1440), "d"], [Math.floor((m % 1440) / 60), "h"], [m % 60, "m"]].filter((p) => p[0]);
      return parts.slice(0, 2).map((p) => p[0] + p[1]).join(" ");
    }
    d.onRow((row, message) => {
      const guildId = row.username && (d.channel(message.channel_id) || {}).guild_id;
      const member = guildId && d.member(guildId, message.author.id);
      const left = member && member.communicationDisabledUntil ? new Date(member.communicationDisabledUntil).getTime() - Date.now() : 0;
      if (left > 0) row.username += " \u23F3 " + text(left);
    });
  },
});
