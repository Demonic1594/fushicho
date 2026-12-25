typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-permissions-viewer",
  name: "Permissions viewer",
  description: "/permissions shows what someone or a role may do in this server, and which role gives it.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "PermissionsViewer", by: ["Nuckyz", "Ven"], differs: "A command. For the whole server, without the changes that single channels make." },
  settings: {
    items: [{ type: "select", key: "order", title: "When several roles give it, name the", options: ["Highest role", "Lowest role"], default: "Highest role" }],
  },
  start(api) {
    const d = api.discord;
    // By bit; empty where Discord has none.
    const NAMES = ("Create Invite,Kick Members,Ban Members,Administrator,Manage Channels,Manage Server,Add Reactions,View Audit Log,Priority Speaker,Video,View Channels,Send Messages,Send TTS Messages,Manage Messages," +
      "Embed Links,Attach Files,Read Message History,Mention Everyone,Use External Emoji,View Server Insights,Connect,Speak,Mute Members,Deafen Members,Move Members,Use Voice Activity,Change Nickname,Manage Nicknames,Manage Roles," +
      "Manage Webhooks,Manage Expressions,Use App Commands,Request to Speak,Manage Events,Manage Threads,Create Public Threads,Create Private Threads,Use External Stickers,Send Messages in Threads,Use Activities,Time Out Members," +
      "View Monetization Insights,Use Soundboard,Create Expressions,Create Events,Use External Sounds,Send Voice Messages,,Set Voice Channel Status,Create Polls,Use External Apps,Pin Messages,Bypass Slowmode").split(",");
    const ADMINISTRATOR = 3;
    const LONGEST = 1950;
    const has = (role, bit) => (BigInt(role.permissions || 0) & BigInt(Math.pow(2, bit))) !== BigInt(0);
    d.addCommand({
      name: "permissions", description: "What someone may do in this server",
      options: [{ name: "user", description: "Who. Left out: you", type: "user" }, { name: "role", description: "Or a role", type: "role" }],
      run(args, at) {
        const guild = at.channel && at.channel.guild_id && d.guild(at.channel.guild_id);
        if (!guild) return { local: "Use this in a server." };
        const roles = d.roles(guild.id);
        const everyone = roles[guild.id];
        const id = args.user || d.me().id;
        const member = d.member(guild.id, id);
        if (!args.role && !member) return { local: d.nameOf(d.user(id)) + " isn't loaded as a member of this server. Open their profile, then try again." };
        const held = (args.role ? [roles[args.role]] : member.roles.map((x) => roles[x])).concat(everyone).filter(Boolean).sort((a, b) => b.position - a.position);
        if (api.settings.get("order") === "Lowest role") held.reverse();
        const title = "**" + (args.role ? (roles[args.role] || {}).name : d.nameOf(d.user(id))) + "** in " + guild.name;
        const from = (bit) => held.filter((r) => has(r, bit))[0];
        if (!args.role && guild.ownerId === id) return { local: title + "\nOwns this server and may do everything." };
        const admin = from(ADMINISTRATOR);
        const lines = NAMES.map((name, bit) => { const role = name && from(bit); return role ? "**" + name + "**: " + role.name : ""; }).filter(Boolean);
        const out = title + (admin ? "\nMay do everything: **Administrator** comes from " + admin.name : "") + "\n" + (lines.join("\n") || "No permissions.");
        return { local: out.length > LONGEST ? out.slice(0, out.lastIndexOf("\n", LONGEST)) + "\n\u2026" : out };
      },
    });
  },
});
