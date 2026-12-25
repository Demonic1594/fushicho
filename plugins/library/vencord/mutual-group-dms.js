typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-mutual-group-dms",
  name: "Mutual group DMs",
  description: "/mutualgroups lists the groups that you and someone are both in.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "MutualGroupDMs", by: ["amia"], differs: "A command instead of a tab on the profile." },
  start(api) {
    const d = api.discord;
    const GROUP = 3;
    d.addCommand({
      name: "mutualgroups", description: "Groups that you share with someone",
      options: [{ name: "user", description: "Who", type: "user", required: true }],
      run(args) {
        const channels = d.store("ChannelStore");
        const all = (channels && channels.getMutablePrivateChannels()) || {};
        const groups = Object.keys(all).map((id) => all[id]).filter((c) => c.type === GROUP && (c.recipients || []).indexOf(args.user) !== -1);
        const name = (c) => c.name || c.recipients.map((id) => d.nameOf(d.user(id))).join(", ");
        if (!groups.length) return { local: "You share no groups with " + d.nameOf(d.user(args.user)) + "." };
        return { local: "**" + groups.length + (groups.length === 1 ? " group" : " groups") + " with " + d.nameOf(d.user(args.user)) + "**" + groups.map((c) => "\n[" + name(c).replace(/[[\]]/g, "") + "](https://discord.com/channels/@me/" + c.id + ")").join("").slice(0, 1850) };
      },
    });
  },
});
