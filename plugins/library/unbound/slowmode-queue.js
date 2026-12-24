typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-slowmode-queue",
  name: "Slowmode queue",
  description: "Write on during slow mode; your message goes out when it ends.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Slowmode Queue", by: ["adrian"], differs: "A note and /unqueue instead of a countdown with a button." },
  start(api) {
    const d = api.discord;
    const SETTLE = 1500; // until Discord knows of the new wait after a message
    const queues = new Map(); // channel id -> functions that let a message go (or not)
    const left = (channelId) => { const slow = d.store("SlowmodeStore"); return (slow && slow.getSlowmodeCooldownGuess(channelId)) || 0; };
    d.replace("store:SlowmodeStore", "isChannelOnCooldown", (args, original) => (args[1] === undefined ? false : original(...args))); // keeps the message box open

    function next(channelId) {
      const waiting = queues.get(channelId);
      if (!waiting || !waiting.length) return void queues.delete(channelId);
      const ms = left(channelId);
      if (ms > 0) return void d.later(Math.min(ms, 1000), () => next(channelId));
      waiting.shift()(undefined);
      d.later(SETTLE, () => next(channelId));
    }
    d.onSend((message, channelId) => {
      const waiting = queues.get(channelId);
      const ms = left(channelId);
      if (!waiting && !(ms > 0)) {
        if (!(((d.channel(channelId) || {}).rateLimitPerUser || 0) > 0)) return undefined;
        queues.set(channelId, []); // what comes right after waits until the wait is known
        d.later(SETTLE, () => next(channelId));
        return undefined;
      }
      api.ui.toast(ms > 0 ? "Slow mode: goes out in " + Math.ceil(ms / 1000) + " s. /unqueue takes it back" : "Goes out after the message before it");
      return new Promise((resolve) => {
        if (waiting) return void waiting.push(resolve);
        queues.set(channelId, [resolve]);
        next(channelId);
      });
    }, 2); // the text as it goes out, each part of a split one for itself
    const takeBack = (channelId) => { const waiting = queues.get(channelId) || []; const all = waiting.splice(0); all.forEach((resolve) => resolve(false)); return all.length; };
    d.addCommand({
      name: "unqueue", description: "Take back what waits for slow mode here",
      run(args, at) {
        const n = takeBack(at.channelId);
        return { local: n ? "Took back " + n + (n === 1 ? " message." : " messages.") : "Nothing is waiting here." };
      },
    });
    api.onStop(() => queues.forEach((waiting, channelId) => takeBack(channelId)));
  },
});
