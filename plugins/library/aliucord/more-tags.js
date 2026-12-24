typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-more-tags",
  name: "More tags",
  description: "Shows WEBHOOK, SYSTEM, OWNER, ADMIN, STAFF, MOD and VOICE MOD next to names in the chat.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "MoreTags", by: ["Cloudburst"], differs: "In the chat only, not in the member list, on profiles and in calls." },
  settings: {
    items: [
      { type: "switch", key: "colorize", title: "In the colour of their role", default: true },
      { type: "switch", key: "webhook", title: "WEBHOOK", description: "In place of APP", default: true },
      { type: "switch", key: "system", title: "SYSTEM", description: "In place of APP, for messages of Discord itself", default: true },
      { type: "switch", key: "botOnly", title: "Only APP for bots", description: "Off: APP · ADMIN", default: false },
      { type: "switch", key: "roleName", title: "The role's name instead", description: "The name of the role that makes them an admin, staff or a moderator", default: false },
      { type: "switch", key: "allRoles", title: "A tag for every role", description: "Not only for admins, staff and moderators", default: false },
      { type: "switch", key: "owner", title: "OWNER", default: true },
      { type: "switch", key: "admin", title: "ADMIN", default: true },
      { type: "switch", key: "staff", title: "STAFF", description: "May manage the server, channels or roles", default: true },
      { type: "switch", key: "mod", title: "MOD", description: "May remove messages, kick, ban or time out", default: true },
      { type: "switch", key: "voice", title: "VOICE MOD", description: "May mute, deafen or move people in calls", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    const get = api.settings.get;
    const CROSSPOSTED = 2; // in a message's flags: news of another server, which Discord calls SERVER
    // Discord's permission numbers.
    const KICK = 2, BAN = 4, ADMIN = 8, CHANNELS = 16, SERVER = 32, MESSAGES = 8192, MUTE = Math.pow(2, 22), DEAFEN = Math.pow(2, 23), MOVE = Math.pow(2, 24), ROLES = Math.pow(2, 28), TIMEOUT = Math.pow(2, 40);
    const KINDS = [["ADMIN", "admin", BigInt(ADMIN)], ["STAFF", "staff", BigInt(SERVER + CHANNELS + ROLES)], ["MOD", "mod", BigInt(MESSAGES + KICK + BAN + TIMEOUT)], ["VOICE MOD", "voice", BigInt(MUTE + DEAFEN + MOVE)]];
    const NONE = BigInt(0);
    /** What someone is here: [the tag, its colour or undefined], or null. */
    function tagOf(message) {
      const channel = d.channel(message.channel_id) || {};
      const id = message.author.id;
      const guild = channel.guild_id && d.guild(channel.guild_id);
      const member = guild && d.member(guild.id, id);
      const roles = guild ? d.roles(guild.id) : {};
      const held = member ? member.roles.map((r) => roles[r]).filter(Boolean).sort((a, b) => b.position - a.position) : [];
      const colored = held.filter((r) => r.color)[0];
      const color = get("colorize") && colored ? "#" + ("00000" + colored.color.toString(16)).slice(-6) : undefined;
      if (get("owner") && (guild ? guild.ownerId : channel.ownerId) === id) return ["OWNER", color];
      for (let i = 0; i < KINDS.length; i++) {
        if (!get(KINDS[i][1])) continue;
        const role = held.filter((r) => (BigInt(r.permissions || 0) & KINDS[i][2]) !== NONE)[0];
        if (role) return [get("roleName") ? role.name.toUpperCase() : KINDS[i][0], color];
      }
      const listed = get("allRoles") && ((member && roles[member.hoistRoleId]) || held[0]);
      return listed ? [listed.name.toUpperCase(), color] : null;
    }
    function rename(row, text) {
      if (row.tagText) row.tagText = text;
      else d.addTag(row, text);
    }
    // Dark letters on a light role colour.
    const letters = (hex) => (parseInt(hex.slice(1, 3), 16) * 0.3 + parseInt(hex.slice(3, 5), 16) * 0.59 + parseInt(hex.slice(5, 7), 16) * 0.11 > 150 ? "#000000" : "#ffffff");
    d.onRow((row, message) => {
      const author = message.author;
      if (author.system) return void (get("system") && rename(row, "SYSTEM"));
      // A bot's answer to a command has a webhookId too; only real webhooks have the number 0000.
      if (message.webhookId && (author.discriminator || "0000") === "0000") return void (get("webhook") && !(message.flags & CROSSPOSTED) && rename(row, "WEBHOOK"));
      if (row.tagText && get("botOnly")) return undefined;
      const tag = tagOf(message);
      return void (tag && d.addTag(row, tag[0], tag[1], tag[1] && letters(tag[1])));
    });
  },
});
