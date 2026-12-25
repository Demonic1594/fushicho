typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-write-upper-case",
  name: "Write upper case",
  description: "Starts each sentence you send with a capital letter.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "WriteUpperCase", by: ["Samwich", "KrystalSkull"], differs: "Code stays as you typed it." },
  settings: {
    items: [
      { type: "text", key: "blocked", title: "Leave alone what starts with", description: "Words with commas between them", default: "http, https, ok" },
    ],
  },
  start(api) {
    const d = api.discord;
    d.onSend((message) => {
      const content = message.content;
      const blocked = String(api.settings.get("blocked")).toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
      const covered = d.outsideCode(content, (text) => text, (code) => "\u0000".repeat(code.length)); // code can't start or end a sentence
      let out = "";
      let done = 0;
      covered.replace(/(^|[.!?]['")\]]*\s+)(\S)/g, (all, before, letter, at) => {
        const start = at + before.length;
        const big = letter.toUpperCase();
        const word = content.slice(start, start + 100).toLowerCase();
        if (big.length === 1 && !blocked.some((b) => word.indexOf(b) === 0)) {
          out += content.slice(done, start) + (letter === "\u0000" ? content[start] : big);
          done = start + 1;
        }
        return all;
      });
      message.content = out + content.slice(done);
    });
  },
});
