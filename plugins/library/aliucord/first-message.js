typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-first-message",
  name: "First message",
  description: "/firstmessage finds the first message of a server, a channel or a person.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "FirstMessage", by: ["rushii"] },
  start(api) {
    const d = api.discord;
    const JOINED = 7; // "… joined the server" is no message of theirs
    const written = (m) => !!m && m.type !== JOINED;
    const older = (a, b) => a.id.length - b.id.length || (a.id < b.id ? -1 : 1);
    d.addCommand({
      name: "firstmessage", description: "The first message of this server, a channel or someone",
      options: [
        { name: "user", description: "The first message of this person", type: "user" },
        { name: "channel", description: "The first message in this channel", type: "channel" },
        { name: "send", description: "Send the link", type: "switch" },
      ],
      run(args, at) {
        const channel = (args.channel && d.channel(args.channel)) || at.channel;
        const guildId = channel.guild_id;
        const answer = (m) => {
          const link = "https://discord.com/channels/" + (guildId || "@me") + "/" + m.channel_id + "/" + m.id;
          return args.send ? link : { local: link };
        };
        if (channel.type >= 10 && channel.type <= 12 && !args.user) return answer({ channel_id: channel.id, id: channel.id }); // a thread starts with its own ID
        let ask;
        if (args.user || (guildId && !args.channel)) {
          const query = { sort_by: "timestamp", sort_order: "asc", offset: 0, include_nsfw: true };
          if (args.user) query.author_id = args.user;
          else query.min_id = "0"; // Discord doesn't search without any condition
          if (guildId && args.channel) query.channel_id = args.channel;
          ask = d.http().get({ url: (guildId ? "/guilds/" + guildId : "/channels/" + channel.id) + "/messages/search", query: query })
            .then((r) => (r.body.messages ? [].concat.apply([], r.body.messages).filter(written)[0] : "later"));
        } else {
          ask = d.http().get({ url: "/channels/" + channel.id + "/messages", query: { after: "0", limit: 50 } }).then((r) => (r.body || []).filter(written).sort(older)[0]);
        }
        return ask.then((m) => {
          if (m === "later") return { local: "Discord isn't ready to search here yet. Try again in a moment." }; // it answers 202 while it builds the index
          return m ? answer(m) : { local: "There is no message by " + (args.user ? "them" : "anyone") + " here." };
        });
      },
    });
  },
});
