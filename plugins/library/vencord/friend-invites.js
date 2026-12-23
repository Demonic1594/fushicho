typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-friend-invites",
  name: "Friend invites",
  description: "/friendinvite makes a link that adds you as a friend, lists yours, or revokes them all.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "FriendInvites", by: ["afn", "Dziurwa"], differs: "One command with three choices instead of three commands." },
  start(api) {
    const d = api.discord;
    const show = (i) => "https://discord.gg/" + i.code + " · ends <t:" + Math.round(new Date(i.expires_at).getTime() / 1000) + ":R> · used " + (i.uses || 0) + " of " + i.max_uses;
    d.addCommand({
      name: "friendinvite", description: "Friend invite links",
      options: [{ name: "action", description: "create, if left out", choices: ["create", "view", "revoke"] }],
      run(args) {
        const invites = d.props("createFriendInvite");
        if (!invites) return { local: "Can't do that: Discord's friend invites were not found in this version." };
        if (args.action === "view") return invites.getAllFriendInvites().then((all) => ({ local: all && all.length ? all.map(show).join("\n") : "You have no active friend invites." }));
        if (args.action === "revoke") return invites.revokeFriendInvites().then(() => ({ local: "All your friend invites are revoked." }));
        return invites.createFriendInvite().then((invite) => ({ local: show(invite) }));
      },
    });
  },
});
