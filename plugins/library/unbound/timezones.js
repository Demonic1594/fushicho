typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-timezones",
  name: "Timezones",
  description: "Shows what time it was for the author next to their messages. /timezone tells and sets it.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Timezones", by: ["Syncxv", "creations", "adrian"], differs: "You see and set somebody's time zone with /timezone, in place of their profile." },
  settings: {
    items: [
      { type: "switch", key: "messages", title: "On messages", default: true },
      { type: "switch", key: "own", title: "On your own messages too", default: true },
      { type: "select", key: "clock", title: "Clock", options: ["Like Discord", "12 hours", "24 hours"], default: "Like Discord" },
      { type: "switch", key: "database", title: "Look time zones up", description: "At timezone.creations.works, where people enter their own. It gets the user IDs of people whose messages you see.", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    const PAUSE_MS = 250;
    const RETRY_MS = 60000;
    const looked = new Map(); // user ID -> zone, or null
    const queue = new Set();
    const formats = new Map();
    let busy = false;
    let quietUntil = 0; // after the site couldn't be reached
    let twelve = false; // what Discord's own times look like
    const chosen = () => api.storage.get("zones") || {};
    function redrawOf(id) {
      const channelId = d.channelId();
      if (channelId) d.loaded(channelId).forEach((m) => { if (m.author && m.author.id === id) d.redraw(channelId, m.id); });
    }
    function next() {
      const id = queue.values().next().value;
      busy = !!id;
      if (!busy) return;
      queue.delete(id);
      looked.set(id, null);
      d.fetchJson("https://timezone.creations.works/get?id=" + encodeURIComponent(id)).then((v) => {
        if (typeof v.timezone !== "string" || !v.timezone) return;
        looked.set(id, v.timezone);
        redrawOf(id);
      }).then(undefined, (e) => {
        if (/status 4\d\d/.test(e.message)) return; // most people aren't in it
        quietUntil = Date.now() + RETRY_MS;
        looked.delete(id);
        queue.clear();
      }).then(() => d.later(PAUSE_MS, next));
    }
    function zoneOf(id) {
      const own = chosen()[id];
      if (own) return own;
      if (!api.settings.get("database")) return null;
      if (looked.has(id)) return looked.get(id);
      if (Date.now() < quietUntil) return null;
      queue.add(id);
      if (!busy) { busy = true; d.later(0, next); }
      return null;
    }
    /** The time of day in a zone, in this phone's without one; "" where the phone doesn't know the zone. */
    function timeIn(at, zone) {
      const clock = api.settings.get("clock");
      const short = clock === "12 hours" || (clock === "Like Discord" && twelve);
      const key = short + " " + (zone || "");
      if (!formats.has(key)) {
        let format = null;
        try {
          format = new Intl.DateTimeFormat("en-US", Object.assign({ hour: short ? "numeric" : "2-digit", minute: "2-digit", hourCycle: short ? "h12" : "h23" }, zone ? { timeZone: zone } : {}));
        } catch (_) { /* no such zone */ }
        formats.set(key, format);
      }
      const f = formats.get(key);
      return f ? f.format(at).replace(/\u202f/g, " ") : "";
    }
    d.onRow((row, message) => {
      const author = message.author;
      const me = d.me();
      if (!row.timestamp || !row.username || !author || author.bot || author.system || message.webhookId || (message.type !== 0 && message.type !== 19)) return;
      twelve = /\d\s?[ap]\.?\s?m\b/i.test(row.timestamp);
      if (!api.settings.get("messages") || (!api.settings.get("own") && me && author.id === me.id)) return;
      const zone = zoneOf(author.id);
      if (!zone) return;
      const at = new Date(message.timestamp);
      const time = timeIn(at, zone);
      if (!time || time === timeIn(at)) return; // the same as here
      row.timestamp += " • " + time;
      if (row.timestampAccessibilityLabel) row.timestampAccessibilityLabel += ", " + time + " for them";
    });
    d.addCommand({
      name: "timezone", description: "What time it is for somebody, or sets their time zone for you",
      options: [
        { name: "user", description: "Who", type: "user", required: true },
        { name: "zone", description: "Such as Europe/Berlin, or none to forget the one you set" },
      ],
      run(args) {
        const id = args.user;
        const name = d.nameOf(d.user(id));
        const zone = String(args.zone || "").trim();
        if (zone) {
          const forget = zone.toLowerCase() === "none";
          if (!forget && !timeIn(new Date(), zone)) return { local: "There is no time zone “" + zone + "”. Write it like Europe/Berlin or America/New_York." };
          const zones = Object.assign({}, chosen());
          delete zones[id];
          if (!forget) zones[id] = zone;
          api.storage.set("zones", zones);
          redrawOf(id);
        }
        const known = zoneOf(id);
        return { local: known ? "For " + name + " it is " + timeIn(new Date(), known) + " now (" + known + ")." : "The time zone of " + name + " isn't known. Set it with the option zone." };
      },
    });
  },
});
