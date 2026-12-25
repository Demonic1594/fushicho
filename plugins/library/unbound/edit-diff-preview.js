typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-edit-diff-preview",
  name: "Edit diff preview",
  description: "Shows which words you added and removed before an edit of a long message is saved.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Edit Diff Preview", by: ["adrian"] },
  settings: {
    items: [
      { type: "number", key: "length", title: "From this many characters", default: 200, min: 0, max: 2000, step: 50 },
      { type: "switch", key: "code", title: "Always for messages with code", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    const MOST_CELLS = 400000; // of the table that compares the words
    /** What changed, as [taken out, put in] pairs in order. */
    function changes(was, now) {
      const a = was.split(/(\s+)/).filter(Boolean);
      const b = now.split(/(\s+)/).filter(Boolean);
      let start = 0;
      while (start < a.length && start < b.length && a[start] === b[start]) start++;
      let ends = 0;
      while (ends < a.length - start && ends < b.length - start && a[a.length - 1 - ends] === b[b.length - 1 - ends]) ends++;
      const x = a.slice(start, a.length - ends);
      const y = b.slice(start, b.length - ends);
      if (x.length * y.length > MOST_CELLS) return [[x.join(""), y.join("")]];
      const w = y.length + 1;
      const same = new Uint16Array((x.length + 1) * w);
      for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) same[i * w + j] = x[i] === y[j] ? same[(i + 1) * w + j + 1] + 1 : Math.max(same[(i + 1) * w + j], same[i * w + j + 1]);
      const out = [];
      let hunk = null;
      for (let i = 0, j = 0; i < x.length || j < y.length;) {
        if (i < x.length && j < y.length && x[i] === y[j]) {
          if (hunk && x[i].trim()) hunk = null; // a space between two changed words doesn't part them
          else if (hunk) { hunk[0] += x[i]; hunk[1] += x[i]; }
          i++; j++;
          continue;
        }
        if (!hunk) out.push(hunk = ["", ""]);
        if (j >= y.length || (i < x.length && same[(i + 1) * w + j] >= same[i * w + j + 1])) hunk[0] += x[i++];
        else hunk[1] += y[j++];
      }
      return out;
    }
    const short = (text) => (text.length > 300 ? text.slice(0, 300) + "…" : text);
    d.hold(["sendMessage", "receiveMessage"], "editMessage", (args) => {
      const now = args[2] && args[2].content;
      const m = d.message(args[0], args[1]);
      if (typeof now !== "string" || !m || typeof m.content !== "string" || now === m.content) return undefined;
      const long = Math.max(now.length, m.content.length) >= api.settings.get("length");
      if (!long && !(api.settings.get("code") && /`/.test(now + m.content))) return undefined;
      const lines = [];
      changes(m.content, now).forEach((c) => {
        if (c[0].trim()) lines.push("− " + short(c[0].trim()));
        if (c[1].trim()) lines.push("+ " + short(c[1].trim()));
      });
      return d.confirm({ title: "Save this edit?", body: lines.join("\n").slice(0, 3000) || "Only spaces and line breaks change.", confirm: "Save", cancel: "Keep editing" }).then((yes) => {
        const messages = d.props("startEditMessage", "editMessage");
        if (!yes && messages) messages.startEditMessage(args[0], args[1], now);
        return yes;
      });
    });
  },
});
