typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-first-message",
  name: "First message",
  description: "/firstmessage finds the first message in a channel or from a person.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "FirstMessage", by: ["rushii"] },
  start(api) {
    const d = api.discord;
    d.addCommand({
      name: "firstmessage", description: "The first message here, or of someone",
      options: [
        { name: "user", description: "The first message of this person", type: "user" },
        { name: "channel", description: "The first message in this channel", type: "channel" },
        { name: "send", description: "Send the link", type: "switch" },
      ],
      run(args, at) {
        const channel = (args.channel && d.channel(args.channel)) || at.channel;
        const guildId = channel.guild_id;
        let ask;
        if (args.user) {
          const query = { author_id: args.user, sort_by: "timestamp", sort_order: "asc", offset: 0, include_nsfw: true };
          if (guildId && args.channel) query.channel_id = args.channel;
          ask = d.http().get({ url: (guildId ? "/guilds/" + guildId : "/channels/" + channel.id) + "/messages/search", query: query }).then((r) => (r.body.messages ? (r.body.messages[0] || [])[0] : "later"));
        } else {
          ask = d.http().get({ url: "/channels/" + channel.id + "/messages", query: { after: "0", limit: 1 } }).then((r) => (r.body || [])[0]);
        }
        return ask.then((m) => {
          if (m === "later") return { local: "Discord isn't ready to search here yet. Try again in a moment." }; // it answers 202 while it builds the index
          if (!m) return { local: "There is no message by " + (args.user ? "them" : "anyone") + " here." };
          const link = "https://discord.com/channels/" + (guildId || "@me") + "/" + m.channel_id + "/" + m.id;
          return args.send ? link : { local: link };
        });
      },
    });
  },
});
