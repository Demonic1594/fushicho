typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-ghosted",
  name: "Ghosted",
  description: "/ghosted lists the direct messages that wait for your answer.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "Ghosted", by: ["vei", "sadan", "justjxke", "iamme"], differs: "A command instead of a button with a number. /unghost takes someone off the list until they write again." },
  settings: {
    items: [
      { type: "switch", key: "bots", title: "Leave out bots", default: true },
      { type: "number", key: "days", title: "Only from the last days", min: 1, max: 365, step: 1, default: 30 },
      { type: "text", key: "exempt", title: "Never list these", description: "Ids of people or chats, with commas between them", default: "" },
    ],
  },
  start(api) {
    const d = api.discord;
    const DAY = 86400000;
    const ASK_AT_MOST = 15; // chats this phone hasn't loaded yet
    const newer = (a, b) => b.length - a.length || (a < b ? 1 : a > b ? -1 : 0);
    const cleared = () => api.storage.get("cleared") || {};
    function chats() {
      const store = d.store("ChannelStore");
      const all = store && store.getMutablePrivateChannels ? store.getMutablePrivateChannels() : {};
      const exempt = d.ids(api.settings.get("exempt"));
      const read = d.store("ReadStateStore");
      return Object.keys(all).map((id) => all[id]).filter((c) => {
        const user = c.type === 1 && d.user((c.recipients || [])[0]);
        return user && !(api.settings.get("bots") && user.bot) && exempt.indexOf(c.id) === -1 && exempt.indexOf(user.id) === -1;
      }).map((c) => {
        const here = d.loaded(c.id);
        const last = here[here.length - 1];
        const known = String((read && read.lastMessageId(c.id)) || c.lastMessageId || "0");
        return { id: c.id, user: d.user(c.recipients[0]), last: last && newer(known, last.id) >= 0 ? last : null, lastId: last && newer(known, last.id) >= 0 ? last.id : known };
      }).sort((a, b) => newer(a.lastId, b.lastId));
    }
    d.addCommand({
      name: "ghosted", description: "Direct messages that wait for your answer",
      run() {
        const from = Date.now() - api.settings.get("days") * DAY;
        const off = cleared();
        const open = chats().filter((c) => (c.last || d.idTime(c.lastId) >= from) && off[c.id] !== c.lastId);
        let asked = 0;
        return open.reduce((before, c) => before.then((list) => {
          if (c.last || asked >= ASK_AT_MOST) return list.concat(c);
          asked++;
          return d.http().get({ url: "/channels/" + c.id + "/messages", query: { limit: 1 } }).then((r) => list.concat(Object.assign({}, c, { last: r.body[0] })), () => list.concat(c));
        }), Promise.resolve([])).then((list) => {
          const waiting = list.filter((c) => c.last && c.last.author && c.last.author.id !== d.me().id);
          if (!waiting.length) return { local: "Nobody is waiting for your answer." };
          return {
            local: (waiting.length === 1 ? "1 person waits" : waiting.length + " people wait") + " for your answer" + waiting.slice(0, 12).map((c) => {
              const text = String(c.last.content || "a file, sticker or call").replace(/\s+/g, " ");
              return "\n**" + d.nameOf(c.user) + "** https://discord.com/channels/@me/" + c.id + "\n> " + (text.length > 80 ? text.slice(0, 80) + "\u2026" : text);
            }).join("") + (waiting.length > 12 ? "\nand " + (waiting.length - 12) + " more" : ""),
          };
        });
      },
    });
    d.addCommand({
      name: "unghost", description: "Take someone off the list in /ghosted",
      options: [{ name: "user", description: "Everyone, if left out", type: "user" }],
      run(args) {
        const next = Object.assign({}, cleared());
        const taken = chats().filter((c) => !args.user || c.user.id === args.user);
        taken.forEach((c) => { next[c.id] = c.lastId; });
        api.storage.set("cleared", next);
        return { local: !taken.length ? "You have no chat with them." : (args.user ? d.nameOf(taken[0].user) + " is" : "Everyone is") + " off the list until they write again." };
      },
    });
  },
});
