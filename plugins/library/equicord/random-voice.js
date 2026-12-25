typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-random-voice",
  name: "Random voice",
  description: "/randomvoice joins a random voice channel in one of your servers.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "RandomVoice", by: ["xijexo", "omaw", "thororen"], differs: "A command instead of a button. Filters by how many people are there; without the filters for free places, camera and mute." },
  settings: {
    items: [
      { type: "select", key: "compare", title: "People in it", options: ["At least", "At most", "Exactly"], default: "At least" },
      { type: "number", key: "people", title: "How many", min: 0, max: 99, step: 1, default: 1 },
      { type: "text", key: "servers", title: "Only in these servers", description: "Server IDs with commas between them. Empty: all", default: "" },
      { type: "switch", key: "friends", title: "Where a friend is, if there is such a channel", default: false },
      { type: "switch", key: "stages", title: "Also stages", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    const VOICE = 2;
    const CONNECT = 1048576 + 1024; // and see it
    function fits(channel, guild, there) {
      const n = there.length;
      const people = api.settings.get("people");
      const compare = api.settings.get("compare");
      if (channel.type !== VOICE && !api.settings.get("stages")) return false;
      if (channel.id === guild.afkChannelId || (channel.userLimit > 0 && n >= channel.userLimit)) return false;
      return (compare === "At least" ? n >= people : compare === "At most" ? n <= people : n === people) && d.can(CONNECT, channel);
    }
    d.addCommand({
      name: "randomvoice", description: "Join a random voice channel",
      run() {
        const guilds = d.store("GuildStore");
        const channels = d.store("GuildChannelStore");
        const states = d.store("VoiceStateStore");
        const relations = d.store("RelationshipStore");
        const selected = d.store("SelectedChannelStore");
        const voice = d.props("selectVoiceChannel", "selectChannel");
        if (!guilds || !channels || !states || !voice) return { local: "Can't do that: a part of Discord was not found in this version." };
        const only = d.ids(api.settings.get("servers"));
        const now = selected && selected.getVoiceChannelId();
        let found = [];
        Object.keys(guilds.getGuilds()).filter((id) => !only.length || only.indexOf(id) !== -1).forEach((id) => {
          const list = channels.getChannels(id) || {};
          (list.VOCAL || []).forEach((c) => {
            const there = Object.keys(states.getVoiceStatesForChannel(c.channel.id) || {});
            if (c.channel.id !== now && fits(c.channel, guilds.getGuild(id), there)) found.push({ channel: c.channel, guild: guilds.getGuild(id), friend: there.some((u) => relations && relations.isFriend(u)) });
          });
        });
        if (api.settings.get("friends") && found.some((x) => x.friend)) found = found.filter((x) => x.friend);
        if (!found.length) return { local: "No voice channel fits right now. This plugin's settings say which do." };
        const one = found[Math.floor(Math.random() * found.length)];
        voice.selectVoiceChannel(one.channel.id);
        return { local: "Joining <#" + one.channel.id + "> in " + one.guild.name };
      },
    });
  },
});
