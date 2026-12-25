typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-cancel-friend-request",
  name: "Cancel friend request",
  description: "Takes back a friend request you sent, from the menu of that person's message.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "CancelFriendRequest", by: ["omaw"], differs: "In a message's menu instead of on the profile." },
  start(api) {
    const d = api.discord;
    const SENT = 4; // a request from you that waits
    d.addMessageAction({
      label: "Cancel friend request", icon: "UserMinusIcon", danger: true,
      show: (m) => { const r = d.store("RelationshipStore"); return !!(m.author && r && r.getRelationshipType && r.getRelationshipType(m.author.id) === SENT); },
      run(m) {
        const actions = d.props("cancelFriendRequest", "addRelationship");
        if (!actions) return api.ui.toast("Can't do that: Discord's friend requests were not found");
        return Promise.resolve(actions.cancelFriendRequest(m.author.id, { location: "ContextMenu" })).then(() => api.ui.toast("Your request to " + d.nameOf(m.author) + " is taken back"));
      },
    });
  },
});
