// A message's nonce is made on the sender's phone when they press send, its
// ID by Discord when it arrives. Both are snowflakes, which hold the time.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-message-latency",
  name: "Message latency",
  description: "Marks messages that took a while to reach Discord.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "MessageLatency", by: ["arHSM"], differs: "Text after the time instead of an icon, and it doesn't point out old Discord apps." },
  settings: {
    items: [
      { type: "number", key: "from", title: "From how many seconds", default: 2, min: 0, max: 600, step: 0.5 },
      { type: "switch", key: "millis", title: "Exact to the millisecond", default: false },
      { type: "switch", key: "self", title: "Your own messages too", default: true },
      { type: "info", text: "A message can look late because the sender's clock is wrong. Messages grouped under another have no time to put this next to." },
    ],
  },
  start(api) {
    const d = api.discord;
    const DAY = 24 * 3600 * 1000;
    function words(ms) {
      const minutes = Math.floor(ms / 60000);
      return (minutes ? minutes + " min " : "") + Number(((ms - minutes * 60000) / 1000).toFixed(3)) + " s";
    }
    d.onRow((row, message) => {
      if (!row.timestamp || !/^\d{16,20}$/.test(message.nonce || "") || !message.id || message.author.bot) return;
      const me = d.me();
      if (me && message.author.id === me.id && !api.settings.get("self")) return;
      // The sender's phone makes the nonce, Discord the ID; both hold a time.
      let late = d.idTime(message.id) - d.idTime(message.nonce);
      if (!api.settings.get("millis")) late = Math.round(late / 1000) * 1000;
      const off = Math.abs(late);
      if (off < api.settings.get("from") * 1000 || off > DAY) return;
      row.timestamp += late < 0 ? " · clock " + words(off) + " ahead" : " · sent " + words(off) + " late";
    });
  },
});
