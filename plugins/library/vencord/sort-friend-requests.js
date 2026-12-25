typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-sort-friend-requests",
  name: "Sort friend requests",
  description: "/friendrequests lists friend requests with their dates, the newest first.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "SortFriendRequests", by: ["Megu"], differs: "A list from a command; Discord's own page keeps its order." },
  start(api) {
    const d = api.discord;
    const RECEIVED = 3;
    const SENT = 4;
    const SHOWN = 30;
    const who = (id) => { const u = d.user(id); return !u ? "<@" + id + ">" : d.nameOf(u) + (d.nameOf(u) === u.username ? "" : " (" + u.username + ")"); };
    d.addCommand({
      name: "friendrequests", description: "Friend requests, the newest first",
      options: [{ name: "sent", description: "Those that you sent", type: "switch" }],
      run(args) {
        const relations = d.store("RelationshipStore");
        const all = relations && relations.getMutableRelationships && relations.getMutableRelationships();
        if (!all) return { local: "Can't do that: Discord's list was not found in this version." };
        const wanted = args.sent ? SENT : RECEIVED;
        const ids = typeof all.forEach === "function" ? Array.from(all.keys()).filter((id) => all.get(id) === wanted) : Object.keys(all).filter((id) => all[id] === wanted);
        const list = ids.map((id) => ({ id: id, at: new Date(relations.getSince(id) || 0).getTime() })).sort((a, b) => b.at - a.at);
        if (!list.length) return { local: args.sent ? "None of your requests are waiting." : "There are no friend requests." };
        return { local: "**" + list.length + (list.length === 1 ? " request" : " requests") + "**" + list.slice(0, SHOWN).map((x) => "\n" + who(x.id) + (x.at ? " \u00b7 <t:" + Math.floor(x.at / 1000) + ":d>" : "")).join("") + (list.length > SHOWN ? "\n\u2026" : "") };
      },
    });
  },
});
