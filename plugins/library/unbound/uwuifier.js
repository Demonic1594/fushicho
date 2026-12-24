typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-uwuifier",
  name: "Uwuifier",
  description: "Turns what you send into uwu speak: with /uwu, or all of it.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Uwuifier", by: ["adrian"], differs: "Switched on in the settings instead of with a button by the message box." },
  settings: {
    items: [
      { type: "switch", key: "on", title: "All messages", description: "Off: only what you send with /uwu", default: false },
      { type: "switch", key: "once", title: "Off again after one message", default: false },
      { type: "switch", key: "stutter", title: "S-stutter now and then", default: true },
      { type: "switch", key: "faces", title: "End sentences with a face now and then", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    const FACES = ["uwu", "owo", ">w<", "^w^", ":3", "nya~"];
    const LIMIT = 2000; // a message that fits isn't made too long to send
    // @silent at the start (Discord then sends it without a notification), links, mentions, custom emoji and :names: stay as they are.
    const KEEP = /(^@silent(?=\s)|https?:\/\/\S+|@(?:everyone|here)\b|<[^<>\s]{1,100}>|:\w{2,32}:)/;
    const like = (from, to) => (from.charAt(0) !== from.charAt(0).toLowerCase() ? to.charAt(0).toUpperCase() + to.slice(1) : to);
    function speak(text) {
      let out = text.replace(/\blov(e|es|ed|er|ing)\b/gi, (w, end) => like(w, "wuv" + (end === "e" ? "" : end === "es" ? "s" : end)))
        .replace(/n(?=[aeou])/g, "ny").replace(/N(?=[aeou])/g, "Ny").replace(/[rl]/g, "w").replace(/[RL]/g, "W");
      if (api.settings.get("stutter")) out = out.replace(/(^|\s)([a-z])(?=[a-z])/gi, (w, before, c) => (Math.random() < 0.1 ? before + c + "-" + c : w));
      if (api.settings.get("faces")) out = out.replace(/[.!?]+(?=\s|$)/g, (end) => (Math.random() < 0.4 ? end + " " + FACES[Math.floor(Math.random() * FACES.length)] : end));
      return out;
    }
    const uwu = (message) => d.outsideCode(message, (text) => text.split(KEEP).map((part, i) => (i % 2 ? part : speak(part))).join(""));
    d.addCommand({
      name: "uwu", description: "Send this in uwu speak",
      options: [{ name: "message", description: "Your message", required: true }],
      run: (args) => uwu(String(args.message)),
    });
    d.onSend((message) => {
      if (!api.settings.get("on") || !message.content) return;
      if (api.settings.get("once")) api.settings.set("on", false);
      const next = uwu(message.content);
      if (next.length <= LIMIT || message.content.length > LIMIT) message.content = next;
    });
  },
});
