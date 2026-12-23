typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-channel-stats",
  name: "Channel stats",
  description: "/channelstats tells who writes most here and when, from the messages you have loaded.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Channel Stats", by: ["adrian"] },
  start(api) {
    const d = api.discord;
    const most = (counts, n) => Object.keys(counts).sort((a, b) => counts[b] - counts[a] || (a < b ? -1 : 1)).slice(0, n);
    d.addCommand({
      name: "channelstats", description: "Who writes most here, and when",
      run(args, at) {
        const store = d.store("MessageStore");
        const messages = (store && store.getMessages(at.channelId)._array) || [];
        if (!messages.length) return { local: "There are no messages loaded here." };
        const people = {};
        const names = {};
        const hours = {};
        let first = Infinity;
        let last = 0;
        messages.forEach((m) => {
          const time = +new Date(+m.timestamp);
          const hour = new Date(time).getHours();
          people[m.author.id] = (people[m.author.id] || 0) + 1;
          names[m.author.id] = d.nameOf(m.author);
          hours[hour] = (hours[hour] || 0) + 1;
          first = Math.min(first, time);
          last = Math.max(last, time);
        });
        const days = Math.max(1, (last - first) / 86400000);
        return { local: [
          "**" + messages.length + " messages** loaded, since <t:" + Math.floor(first / 1000) + ":f>, about " + Math.round(messages.length / days) + " a day",
          most(people, 5).map((id, i) => (i + 1) + ". " + names[id] + ": " + people[id] + " (" + Math.round(people[id] * 100 / messages.length) + "%)").join("\n"),
          "Busiest: " + most(hours, 3).map((h) => (h < 10 ? "0" : "") + h + ":00 (" + hours[h] + ")").join(", "),
          "Scroll up first to count more.",
        ].join("\n") };
      },
    });
  },
});
