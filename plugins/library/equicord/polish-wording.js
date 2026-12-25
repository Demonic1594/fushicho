typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-polish-wording",
  name: "Polish wording",
  description: "Adds missing apostrophes to what you send; also capitals and full stops if you like.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "PolishWording", by: ["Samwich", "WKoA"], differs: "Leaves \"ill\", \"shed\" and \"wed\" alone, which are words of their own. English only, like the original." },
  settings: {
    items: [
      { type: "switch", key: "apostrophes", title: "Add missing apostrophes", description: "dont becomes don't", default: true },
      { type: "switch", key: "expand", title: "Write short forms out", description: "don't becomes do not", default: false },
      { type: "switch", key: "capitals", title: "Start sentences with a capital", default: false },
      { type: "text", key: "blocked", title: "Words without a capital", description: "With commas between them", default: "" },
      { type: "switch", key: "periods", title: "End lines with a full stop", default: false },
      { type: "number", key: "frequency", title: "In how many messages", description: "Out of 100", min: 0, max: 100, step: 10, default: 100, visible: (get) => get("periods") },
    ],
  },
  start(api) {
    const d = api.discord;
    const LONG = {}; // "don't": "do not"
    const NOT = { "can't": "cannot", "won't": "will not" };
    "was is are have has had does did do should would could ca wo".split(" ").forEach((w) => { LONG[w + "n't"] = NOT[w + "n't"] || w + " not"; });
    "that what there how where when who why he she here".split(" ").forEach((w) => { LONG[w + "'s"] = w + " is"; });
    "you i they it".split(" ").forEach((w) => { LONG[w + "'ll"] = w + " will"; });
    "you they".split(" ").forEach((w) => { LONG[w + "'re"] = w + " are"; });
    "i you we they".split(" ").forEach((w) => { LONG[w + "'ve"] = w + " have"; });
    "you he she it we they".split(" ").forEach((w) => { LONG[w + "'d"] = w + " would"; });
    LONG["i'm"] = "I am"; LONG["i'll"] = "I will"; LONG["i've"] = "I have"; LONG["y'all"] = "you all";
    const WORDS = ["ill", "shed", "wed", "hed"]; // could be meant as they are
    const SHORT = {}; // "dont": "don't"
    Object.keys(LONG).forEach((k) => { const bare = k.replace("'", ""); if (WORDS.indexOf(bare) === -1) SHORT[bare] = k[0] === "i" && k[1] === "'" ? "I" + k.slice(1) : k; });
    const anyOf = (list) => new RegExp("\\b(" + list.join("|") + ")\\b", "gi");
    const SHORT_RE = anyOf(Object.keys(SHORT));
    const LONG_RE = anyOf(Object.keys(LONG));
    const like = (next, was) => (was.length > 1 && was === was.toUpperCase() ? next.toUpperCase() : was[0] === was[0].toUpperCase() ? next[0].toUpperCase() + next.slice(1) : next);
    const swap = (text, re, table) => text.replace(re, (w) => like(table[w.toLowerCase()], w));
    function capitals(text) {
      const blocked = String(api.settings.get("blocked")).toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
      let end = 0; // of the word before
      return text.replace(/[\w'-]+/g, (word, at) => {
        const between = text.slice(end, at);
        const said = between.replace(/\s+$/, "");
        const space = between.slice(said.length);
        const first = !end && !said;
        const stop = !!space && /[.?!]$/.test(said);
        end = at + word.length;
        if (!first && !stop && space.indexOf("\n") === -1) return word;
        // "e.g. this", "Mr. Bean" and "wait... what" are one sentence
        const before = text.slice(Math.max(0, at - space.length - 4), at - space.length);
        const goesOn = stop && space.indexOf("\n") === -1 && (/\w\.\w\.$/.test(before) || /(^|[^A-Za-z])[A-Z][a-z]?\.$/.test(before) || /\.\.$/.test(before));
        return goesOn || blocked.indexOf(word.toLowerCase()) !== -1 || /^(http|www)/.test(word) ? word : word[0].toUpperCase() + word.slice(1);
      }).replace(/(^|[^\w'])i(?=['\s]|$)/g, "$1I");
    }
    const periods = (text) => text.split("\n").map((line) => (/[A-Za-z0-9]\s*$/.test(line) && !/(https?:\/\/|www\.)\S+\s*$/.test(line) ? line.replace(/\s+$/, "") + "." : line)).join("\n");
    d.onSend((message) => {
      const codes = [];
      let text = d.outsideCode(message.content, (t) => t, (code) => "\u0000" + (codes.push(code) - 1) + "\u0000");
      if (api.settings.get("apostrophes") || api.settings.get("expand")) text = swap(text, SHORT_RE, SHORT);
      if (api.settings.get("capitals")) text = capitals(text);
      if (api.settings.get("periods") && Math.random() * 100 < api.settings.get("frequency")) text = periods(text);
      if (api.settings.get("expand")) text = swap(text, LONG_RE, LONG);
      message.content = text.replace(/\u0000(\d+)\u0000/g, (all, n) => codes[n]);
    });
  },
});
