typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-show-hidden-channels",
  name: "Show hidden channels",
  description: "/hiddenchannels lists the channels of a server that you can't open.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ShowHiddenChannels", by: ["BigDuck", "AverageReactEnjoyer", "D3SOX", "Ven", "Nuckyz", "Nickyux", "Rini"], differs: "A list from a command, not among the other channels. As with the original, only names and what Discord sends along: never messages." },
  settings: {
    items: [{ type: "select", key: "which", title: "Show", options: ["All hidden channels", "Voice channels", "Voice channels with people"], default: "All hidden channels" }],
  },
  start(api) {
    const d = api.discord;
    const VIEW = 1024;
    const CATEGORY = 4;
    const SIGNS = { 2: "\u{1F50A} ", 5: "\u{1F4E3} #", 13: "\u{1F3AD} ", 15: "\u{1F4AC} #", 16: "\u{1F4AC} #" };
    const LONGEST = 1850;
    d.addCommand({
      name: "hiddenchannels", description: "Channels of this server that you can't open",
      run(args, at) {
        const guild = at.channel && at.channel.guild_id && d.guild(at.channel.guild_id);
        const channels = d.store("ChannelStore");
        const states = d.store("VoiceStateStore");
        if (!guild || !channels) return { local: "Use this in a server." };
        const all = channels.getMutableGuildChannelsForGuild(guild.id) || {};
        const which = api.settings.get("which");
        const inside = (c) => Object.keys((states && states.getVoiceStatesForChannel(c.id)) || {});
        const hidden = Object.keys(all).map((id) => all[id]).filter((c) => c.type !== CATEGORY && !d.can(VIEW, c)).filter((c) => which === "All hidden channels" || ((c.type === 2 || c.type === 13) && (which === "Voice channels" || inside(c).length))).sort((a, b) => (a.position || 0) - (b.position || 0));
        if (!hidden.length) return { local: "There are no hidden channels like that in " + guild.name + "." };
        let out = "**" + hidden.length + (hidden.length === 1 ? " hidden channel" : " hidden channels") + "** in " + guild.name;
        let left = hidden.length;
        hidden.some((c) => {
          const topic = String(c.topic || "").replace(/\s+/g, " ");
          const people = inside(c).map((id) => d.nameOf(d.user(id)));
          const line = "\n" + (SIGNS[c.type] || "#") + c.name + (c.lastMessageId ? " \u00b7 <t:" + Math.floor(d.idTime(c.lastMessageId) / 1000) + ":R>" : "") + (people.length ? " \u00b7 " + people.join(", ") : "") + (topic ? "\n-# " + (topic.length > 90 ? topic.slice(0, 90) + "\u2026" : topic) : "");
          if (out.length + line.length > LONGEST) return true;
          out += line;
          left--;
          return false;
        });
        return { local: out + (left ? "\n\u2026 and " + left + " more" : "") };
      },
    });
  },
});
