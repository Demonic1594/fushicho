typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-message-link-embeds",
  name: "Message link embeds",
  description: "Shows the message behind a link to a message.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "MessageLinkEmbeds", by: ["The Sun", "Ven", "Ryan Cao"], differs: "A card with the text and the first picture. Without the small AutoMod style." },
  settings: {
    items: [
      { type: "select", key: "mode", title: "The IDs below", options: ["Leave them out", "Only these"], default: "Leave them out" },
      { type: "text", key: "ids", title: "Servers, channels and people", description: "IDs with commas between them", default: "" },
      { type: "text", key: "color", title: "Colour", description: "The bar at the card's edge", default: "#5865f2", maxLength: 7 },
    ],
  },
  start(api) {
    const d = api.discord;
    const LINK = /https?:\/\/(?:\w+\.)?discord(?:app)?\.com\/channels\/(\d{15,20}|\d{1,20}|@me)\/(\d{1,20})\/(\d{15,20})/g;
    const MOST = 5;
    const PAUSE_MS = 500;
    const VIEW_AND_READ = 1024 + 65536;
    const known = new Map(); // message ID -> the message, or null while it's asked for or when it's gone
    const queue = [];
    let running = false;
    function next() {
      const job = queue.shift();
      running = !!job;
      if (!job) return;
      d.http().get({ url: "/channels/" + job.channelId + "/messages", query: { limit: 1, around: job.id }, retries: 2 }).then((r) => {
        const m = (r.body || [])[0];
        if (!m || m.id !== job.id) return;
        known.set(job.id, m);
        d.redraw(job.from.channel_id, job.from.id);
      }, () => {}).then(() => d.later(PAUSE_MS, next));
    }
    function wanted(guildId, channelId, authorId) {
      const ids = d.ids(api.settings.get("ids"));
      const listed = [guildId, channelId, authorId].some((id) => ids.indexOf(id) !== -1);
      return api.settings.get("mode") === "Only these" ? listed : !listed;
    }
    function linked(from, channelId, id) {
      const loaded = d.message(channelId, id);
      if (loaded) return loaded;
      if (!known.has(id)) {
        known.set(id, null);
        queue.push({ channelId: channelId, id: id, from: from });
        if (!running) next();
      }
      return known.get(id);
    }
    function card(m, channel) {
      const user = d.user(m.author.id) || m.author;
      const guild = channel.guild_id && d.guild(channel.guild_id);
      const avatar = user.avatar ? "https://cdn.discordapp.com/avatars/" + user.id + "/" + user.avatar + ".png?size=64" : "https://cdn.discordapp.com/embed/avatars/" + (d.idTime(user.id) % 6 || 0) + ".png";
      const picture = (m.attachments || []).filter((a) => a.width && a.height && /^image\//.test(a.content_type || a.contentType || "image/"))[0];
      const inside = (m.embeds || [])[0] || {};
      const files = (m.attachments || []).length;
      const e = {
        id: "fushicho-" + m.id, type: "rich", fields: [], color: parseInt(String(api.settings.get("color")).replace("#", ""), 16) || 0x5865f2,
        author: { name: d.nameOf(user), iconURL: avatar, iconProxyURL: avatar },
        rawDescription: m.content || inside.rawDescription || inside.description || inside.rawTitle || inside.title || (files ? files + (files === 1 ? " file" : " files") : "(no text)"),
        footer: { text: (guild ? guild.name + " \u00b7 #" + channel.name : channel.name || "Direct messages") + " \u00b7 " + d.formatDate(m.timestamp, "YYYY-MM-DD HH:mm") },
      };
      if (picture) e.image = { url: picture.url, proxyURL: picture.proxy_url || picture.proxyURL || picture.url, width: picture.width, height: picture.height, srcIsAnimated: false, flags: 0 };
      return e;
    }
    d.beforeRow((data) => {
      const m = data.message;
      if (!m.content || m.content.indexOf("/channels/") === -1) return;
      const cards = [];
      const seen = {};
      let hit;
      LINK.lastIndex = 0;
      while ((hit = LINK.exec(m.content)) && cards.length < MOST) {
        const channel = d.channel(hit[2]);
        if (seen[hit[3]] || !channel || (channel.guild_id && !d.can(VIEW_AND_READ, channel))) continue;
        seen[hit[3]] = true;
        if (!wanted(channel.guild_id, channel.id, m.author.id)) continue;
        const target = linked(m, hit[2], hit[3]);
        const relations = d.store("RelationshipStore");
        if (target && !(relations && relations.isBlocked(target.author.id))) cards.push(card(target, channel));
      }
      if (cards.length) data.message = Object.assign(Object.create(Object.getPrototypeOf(m)), m, { embeds: (m.embeds || []).concat(cards) });
    });
  },
});
