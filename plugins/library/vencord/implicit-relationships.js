typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-implicit-relationships",
  name: "Implicit relationships",
  description: "/implicitfriends lists people you are often in touch with who aren't your friends.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ImplicitRelationships", by: ["Dolfies"], differs: "A command instead of a tab on the friends page. Discord decides who is on the list." },
  start(api) {
    const d = api.discord;
    const SHOWN = 30;
    const who = (id) => { const u = d.user(id); return !u ? "<@" + id + ">" : d.nameOf(u) + (d.nameOf(u) === u.username ? "" : " (" + u.username + ")"); };
    d.addCommand({
      name: "implicitfriends", description: "People you are often in touch with, without being friends",
      run() {
        const store = d.store("UserAffinitiesV2Store");
        const relations = d.store("RelationshipStore");
        if (!store || !relations) return { local: "Can't do that: Discord's list was not found in this version." };
        const list = (store.getUserAffinities() || []).filter((a) => !relations.getRelationshipType(a.otherUserId)).sort((a, b) => (b.communicationRank || 0) - (a.communicationRank || 0));
        if (!list.length) return { local: "Nobody is on the list. Discord loads it some time after it starts." };
        return { local: "**" + list.length + (list.length === 1 ? " person" : " people") + "**" + list.slice(0, SHOWN).map((a) => "\n" + who(a.otherUserId)).join("") + (list.length > SHOWN ? "\n\u2026" : "") };
      },
    });
  },
});
