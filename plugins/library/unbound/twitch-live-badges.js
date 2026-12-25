typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-twitch-live-badges",
  name: "Twitch live badges",
  description: "Shows on the preview of a Twitch link whether the channel is live, and since when.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Twitch Live Badges", by: ["adrian"] },
  settings: { items: [{ type: "info", title: "Where it comes from", description: "decapi.me is asked about each linked channel, every 2 minutes at most." }] },
  start(api) {
    const d = api.discord;
    const FRESH_MS = 2 * 60000;
    const MOST = 300;
    const PAGES = new Set("directory downloads jobs p search settings subscriptions turbo videos wallet inventory drops".split(" "));
    const seen = new Map(); // channel -> { at, text }
    function channelOf(embed) {
      const m = /^https?:\/\/(?:www\.|m\.)?twitch\.tv\/(\w{3,25})(?:[/?#]|$)/i.exec((embed && embed.url) || "");
      const name = m && m[1].toLowerCase();
      return name && !PAGES.has(name) && /^Twitch/.test((embed.provider || {}).name || "") ? name : null;
    }
    function read(answer) {
      if (/ is offline\s*$/i.test(answer)) return "Offline";
      const parts = [];
      answer.replace(/(\d+) (day|hour|minute)s?/g, (all, n, unit) => { parts.push(n + " " + { day: "d", hour: "h", minute: "min" }[unit]); return all; });
      return parts.length ? "Live for " + parts.slice(0, 2).join(" ") : /\d+ seconds?/.test(answer) ? "Live" : "";
    }
    function stateOf(name, m) {
      const had = seen.get(name);
      if (had && Date.now() - had.at < FRESH_MS) return had.text;
      seen.set(name, { at: Date.now(), text: had ? had.text : "" });
      if (seen.size > MOST) seen.delete(seen.keys().next().value);
      d.fetchText("https://decapi.me/twitch/uptime/" + name).then((answer) => {
        const text = read(answer);
        seen.set(name, { at: Date.now(), text: text });
        if (text !== (had ? had.text : "")) d.redraw(m.channel_id, m.id);
      }).then(undefined, (e) => api.log.warn(name + " could not be looked up:", e.message));
      return had ? had.text : "";
    }
    d.beforeRow((data) => {
      const m = data.message;
      if (!Array.isArray(m.embeds) || !m.embeds.some(channelOf)) return;
      const embeds = m.embeds.map((e) => {
        const name = channelOf(e);
        const text = name && stateOf(name, m);
        return text ? Object.assign(Object.create(Object.getPrototypeOf(e)), e, { provider: Object.assign({}, e.provider, { name: "Twitch · " + text }) }) : e;
      });
      data.message = Object.assign(Object.create(Object.getPrototypeOf(m)), m, { embeds: embeds });
    });
  },
});
