typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-ingtoninator",
  name: "Ingtoninator",
  description: "Adds -ington to a random word of what you send.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "Ingtoninator", by: ["zyqunix"], differs: "/ingtoninator turns it on and off, instead of a button by the message box. Names of emojis and code stay." },
  settings: {
    items: [{ type: "switch", key: "on", title: "Add it to what I send", default: true }],
  },
  start(api) {
    const d = api.discord;
    const END = "ington";
    /** What is missing at the end: "gton" after "in". */
    function rest(word) {
      const w = word.toLowerCase();
      for (let n = END.length; n > 0; n--) if (w.slice(-n) === END.slice(0, n)) return END.slice(n);
      return END;
    }
    d.onSend((message) => {
      if (!api.settings.get("on")) return;
      const words = [];
      const covered = d.outsideCode(message.content, (t) => t, (code) => " ".repeat(code.length)).replace(/https?:\/\/\S+|<[^<>\s]+>/g, (s) => " ".repeat(s.length));
      covered.replace(/[A-Za-z\u00c0-\u024f\u0370-\u052f]+/g, (word, at) => {
        if (!/[aeouy]$/i.test(word) && word.toLowerCase() !== "i") words.push({ word: word, end: at + word.length });
        return word;
      });
      if (!words.length) return;
      const one = words[Math.floor(Math.random() * words.length)];
      const add = rest(one.word);
      message.content = message.content.slice(0, one.end) + (one.word === one.word.toUpperCase() ? add.toUpperCase() : add) + message.content.slice(one.end);
    });
    d.addCommand({
      name: "ingtoninator", description: "Add -ington to a word of your messages, on or off",
      run() {
        const on = !api.settings.get("on");
        api.settings.set("on", on);
        return { local: on ? "The Ingtoninatorington is on." : "The Ingtoninator is off." };
      },
    });
  },
});
