typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-at-someone",
  name: "@someone",
  description: "@someone in what you send becomes a random member.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "AtSomeone", by: ["Joona"], differs: "@someone isn't in the list Discord shows while you type; write it out." },
  start(api) {
    const d = api.discord;
    d.onSend((message, channelId) => {
      if (message.content.indexOf("@someone") === -1) return;
      const channel = d.channel(channelId) || {};
      const members = d.store("GuildMemberStore");
      const people = channel.guild_id ? (members ? members.getMembers(channel.guild_id) : []).map((m) => m.userId) : channel.recipients || [];
      if (!people.length) return;
      message.content = d.outsideCode(message.content, (text) => text.replace(/@someone\b/g, () => "<@" + people[Math.floor(Math.random() * people.length)] + ">"));
    });
  },
});
