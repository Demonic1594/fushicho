typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-i-remember-you",
  name: "I remember you",
  description: "Keeps a list of the people you answered or mentioned, by server, in case you lose touch.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "IRememberYou", by: ["zoodogood", "keircn", "tt"], differs: "/remembered shows the list, instead of a page in the settings. It stays on this phone." },
  start(api) {
    const d = api.discord;
    const DMS = "dm";
    const LONGEST = 1900;
    const day = (at) => d.formatDate(at, "YYYY-MM-DD");
    d.onSend((message, channelId, options) => {
      const people = [];
      const ref = options && options.messageReference;
      const answered = ref && d.message(ref.channel_id, ref.message_id);
      if (answered) people.push(answered.author);
      message.content.replace(/<@!?(\d{3,20})>/g, (all, id) => { people.push(d.user(id)); return all; });
      const me = d.me().id;
      const new_ = people.filter((u) => u && !u.bot && u.id !== me);
      if (!new_.length) return;
      const channel = d.channel(channelId) || {};
      const guild = channel.guild_id && d.guild(channel.guild_id);
      const all = Object.assign({}, api.storage.get("people"));
      const key = guild ? guild.id : DMS;
      const group = { name: guild ? guild.name : "Direct messages", users: Object.assign({}, (all[key] || {}).users) };
      new_.forEach((u) => { group.users[u.id] = { name: u.username, at: Date.now() }; });
      all[key] = group;
      api.storage.set("people", all);
    });
    d.addCommand({
      name: "remembered", description: "People you answered or mentioned",
      options: [{ name: "search", description: "Part of a name or a server's name" }, { name: "forget", description: "Empty the list", type: "switch" }],
      run(args) {
        if (args.forget) {
          api.storage.remove("people");
          return { local: "The list is empty." };
        }
        const all = api.storage.get("people") || {};
        const search = (args.search || "").toLowerCase();
        let out = "";
        const groups = Object.keys(all).map((key) => {
          const whole = all[key].name.toLowerCase().indexOf(search) !== -1;
          return { name: all[key].name, users: Object.keys(all[key].users).map((id) => Object.assign({ id: id }, all[key].users[id])).filter((u) => whole || u.name.toLowerCase().indexOf(search) !== -1).sort((a, b) => b.at - a.at) };
        }).filter((g) => g.users.length).sort((a, b) => b.users.length - a.users.length);
        groups.some((g) => ["**" + g.name + "**"].concat(g.users.map((u) => u.name + " `" + u.id + "` " + day(u.at))).some((line) => {
          if (out.length + line.length > LONGEST) { out += "\n\u2026 search for a name to see more"; return true; }
          out += (out ? "\n" : "") + line;
          return false;
        }));
        return { local: out || "Nobody" + (search ? " with that name." : " yet: answer or mention someone.") };
      },
    });
  },
});
