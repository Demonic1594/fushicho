typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-more-tags",
  name: "More tags",
  description: "Shows WEBHOOK, OWNER, ADMIN, STAFF and MOD next to names in the chat.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "MoreTags", by: ["Cloudburst"], differs: "In the chat only, without role names as tags." },
  settings: {
    items: [
      { type: "switch", key: "webhook", title: "WEBHOOK", default: true },
      { type: "switch", key: "owner", title: "OWNER", default: true },
      { type: "switch", key: "admin", title: "ADMIN", default: true },
      { type: "switch", key: "staff", title: "STAFF", description: "May manage the server, channels or roles", default: true },
      { type: "switch", key: "mod", title: "MOD", description: "May remove messages, kick, ban or time out", default: true },
      { type: "switch", key: "colorize", title: "In the colour of their role", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    // Discord's permission numbers.
    const KICK = 2, BAN = 4, ADMIN = 8, CHANNELS = 16, SERVER = 32, MESSAGES = 8192, ROLES = Math.pow(2, 28), TIMEOUT = Math.pow(2, 40);
    const KINDS = [["ADMIN", "admin", [ADMIN]], ["STAFF", "staff", [SERVER, CHANNELS, ROLES]], ["MOD", "mod", [MESSAGES, KICK, BAN, TIMEOUT]]];
    function tagOf(message) {
      const get = api.settings.get;
      const channel = d.channel(message.channel_id) || {};
      const id = message.author.id;
      if (message.webhookId) return get("webhook") ? ["WEBHOOK"] : null;
      const guild = channel.guild_id && d.guild(channel.guild_id);
      if ((guild ? guild.ownerId : channel.ownerId) === id) return get("owner") ? ["OWNER"] : null;
      const member = guild && d.member(guild.id, id);
      if (!member) return null;
      const roles = d.roles(guild.id);
      const held = member.roles.map((r) => roles[r]).filter(Boolean);
      const has = (bit) => held.some((r) => r.permissions !== undefined && (BigInt(String(r.permissions)) & BigInt(bit)) !== BigInt(0));
      const kind = KINDS.filter((k) => get(k[1]) && k[2].some(has))[0];
      if (!kind) return null;
      const color = held.filter((r) => r.color).sort((a, b) => b.position - a.position)[0];
      return [kind[0], get("colorize") && color ? "#" + ("00000" + color.color.toString(16)).slice(-6) : undefined];
    }
    // Dark letters on a light role colour.
    const letters = (hex) => (parseInt(hex.slice(1, 3), 16) * 0.3 + parseInt(hex.slice(3, 5), 16) * 0.59 + parseInt(hex.slice(5, 7), 16) * 0.11 > 150 ? "#000000" : "#ffffff");
    d.onRow((row, message) => {
      const tag = tagOf(message);
      if (tag) d.addTag(row, tag[0], tag[1], tag[1] && letters(tag[1]));
    });
  },
});
