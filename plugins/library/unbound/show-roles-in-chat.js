typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-show-roles-in-chat",
  name: "Show roles in chat",
  description: "Shows everybody's highest role as a tag next to their name in chat, in the role's color.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Show Roles In Chat", by: ["adrian"] },
  settings: { items: [{ type: "switch", key: "colored", title: "Only roles with a color", default: false }] },
  start(api) {
    const d = api.discord;
    const PLAIN = 0x4e5058;
    const solid = (rgb) => (0xff000000 | rgb) | 0;
    d.onRow((row, message) => {
      const guildId = (d.channel(message.channel_id) || {}).guild_id;
      if (!row.username || !guildId || row.connectionsRoleTag || !message.author) return; // a linked role keeps its tag
      const roles = d.roles(guildId);
      let top = null;
      ((d.member(guildId, message.author.id) || {}).roles || []).forEach((id) => {
        const r = roles[id];
        if (r && r.name && (r.color || !api.settings.get("colored")) && (!top || r.position > top.position)) top = r;
      });
      if (!top) return;
      const color = solid(top.color || PLAIN);
      row.connectionsRoleTag = { id: top.id, name: top.name, backgroundColor: color, iconColor: color };
    });
    // A tap on such a tag opens Discord's page about linked roles, which has nothing to say about others.
    d.hold(["openLazy", "hideActionSheet"], "openLazy", (args) => {
      const p = args[2] || {};
      const role = args[1] === "ConnectionsRoleMessageBadgeActionSheet" && p.guildId ? d.roles(p.guildId)[p.roleId] : null;
      return !role || (role.tags || {}).guild_connections !== undefined;
    });
  },
});
