typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-last-message-date",
  name: "Last message date",
  description: "Shows when somebody last wrote in this server or to you, and goes there.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Last Message Date", by: ["fres", "adrian"], differs: "In the menu of their messages and with /last-message, in place of the profile." },
  start(api) {
    const d = api.discord;
    const UNITS = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
    function ago(at) {
      const seconds = Math.max(0, (Date.now() - at) / 1000);
      const unit = UNITS.filter((u) => seconds >= u[1])[0];
      const n = unit && Math.floor(seconds / unit[1]);
      return unit ? n + " " + unit[0] + (n === 1 ? "" : "s") + " ago" : "just now";
    }
    const newest = (place, id) => d.http().get({ url: place + "/messages/search", query: { author_id: id, limit: 1 }, retries: 1 }).then((r) => {
      const m = (((r.body || {}).messages || [])[0] || [])[0];
      const at = m && Date.parse(m.timestamp);
      return at ? { id: m.id, channel: m.channel_id, at: at } : null;
    });
    function find(id, guildId) {
      const channels = d.store("ChannelStore");
      const dm = channels && typeof channels.getDMFromUserId === "function" ? channels.getDMFromUserId(id) : null;
      const places = [guildId && "/guilds/" + guildId, dm && "/channels/" + dm].filter(Boolean);
      return Promise.all(places.map((p) => newest(p, id))).then((all) => all.filter(Boolean).sort((a, b) => b.at - a.at)[0]);
    }
    const where = (hit) => { const c = d.channel(hit.channel) || {}; return c.guild_id ? "in #" + c.name : "in your direct messages"; };
    d.addMessageAction({
      label: "Last message", icon: "ClockIcon", show: (m) => !!m.author && !m.webhookId,
      run: (m) => find(m.author.id, (d.channel(m.channel_id) || {}).guild_id).then((hit) => {
        const name = d.nameOf(m.author);
        if (!hit) return api.ui.toast("Discord found no message of " + name + " here");
        return d.confirm({ title: name, body: "Last wrote " + ago(hit.at) + " " + where(hit) + ", on " + d.formatDate(hit.at, "D MMM YYYY HH:mm") + ".", confirm: "Show it", cancel: "Close" }).then((yes) => { if (yes) d.jump(hit.channel, hit.id); });
      }),
    });
    d.addCommand({
      name: "last-message", description: "When somebody last wrote here", options: [{ name: "user", description: "Who", type: "user", required: true }],
      run: (args, at) => find(args.user, (at.channel || {}).guild_id).then((hit) => {
        const name = d.nameOf(d.user(args.user));
        const guildId = hit && (d.channel(hit.channel) || {}).guild_id;
        return { local: hit ? name + " last wrote " + ago(hit.at) + " " + where(hit) + ": https://discord.com/channels/" + (guildId || "@me") + "/" + hit.channel + "/" + hit.id : "Discord found no message of " + name + " here." };
      }),
    });
  },
});
