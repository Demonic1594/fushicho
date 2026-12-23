typeof fushicho === "object" && fushicho.plugins.register({
  id: "bluecord-do-not-add",
  name: "Do not add",
  description: "Leaves groups that others add you to.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "bluecord", plugin: "Do Not Add", by: ["Blue"], differs: "It leaves without the note others get, and works while Discord runs." },
  settings: {
    items: [
      { type: "switch", key: "keepFriends", title: "Stay in groups of your friends", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    const GROUP = 3;
    d.on("CHANNEL_CREATE", (event) => {
      const channel = event.channel || {};
      const owner = channel.ownerId || channel.owner_id;
      const me = d.me();
      if (channel.type !== GROUP || !me || !owner || owner === me.id) return;
      const relations = d.store("RelationshipStore");
      if (api.settings.get("keepFriends") && relations && relations.isFriend && relations.isFriend(owner)) return;
      d.later(0, () => {
        Promise.resolve(d.http().del({ url: "/channels/" + channel.id, query: { silent: true } })).then(
          () => api.ui.toast("Left the group " + (channel.name || "without a name")),
          (e) => api.log.warn("could not leave the group:", String(e && e.message)));
      });
    });
  },
});
