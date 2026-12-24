// A message's nonce is made on the sender's phone when they press send, its
// ID by Discord when it arrives. Both are snowflakes, which hold the time.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-message-latency",
  name: "Message latency",
  description: "Marks messages that took a while to reach Discord.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "MessageLatency", by: ["arHSM"], differs: "Text after the time instead of an icon. It doesn't point out old Discord apps or clocks that are ahead." },
  settings: {
    items: [
      { type: "number", key: "from", title: "From how many seconds", default: 2, min: 0, max: 600, step: 0.5 },
      { type: "switch", key: "millis", title: "Exact to the millisecond", default: false },
      { type: "switch", key: "self", title: "Your own messages too", default: true },
      { type: "info", text: "A message can look late because the sender's clock is wrong." },
    ],
  },
  start(api) {
    const d = api.discord;
    const DAY = 24 * 3600 * 1000;
    d.onRow((row, message) => {
      if (!/^\d{16,20}$/.test(message.nonce || "") || !message.id || message.author.bot) return;
      const me = d.me();
      if (me && message.author.id === me.id && !api.settings.get("self")) return;
      // The sender's phone makes the nonce, Discord the ID; both hold a time.
      const late = d.idTime(message.id) - d.idTime(message.nonce);
      if (late < api.settings.get("from") * 1000 || late > DAY) return;
      const seconds = late / 1000;
      row.timestamp = (row.timestamp ? row.timestamp + " · " : "") + "sent " + (api.settings.get("millis") ? String(Number(seconds.toFixed(3))) : Math.round(seconds) || seconds.toFixed(1)) + " s late";
    });
  },
});
