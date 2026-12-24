// Google Translate's public web address: free, no account, no key.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-translate",
  name: "Translate in place",
  description: "Replaces a message with its translation, and /translate sends your own text translated.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "Translate", by: ["Ty"] },
  settings: {
    items: [
      { type: "text", key: "to", title: "Translate messages to", description: "A language code like en, de or pt-BR", default: "en", maxLength: 10 },
      { type: "info", text: "The text goes to Google Translate." },
    ],
  },
  start(api) {
    const d = api.discord;
    const shown = new Map();
    function translate(text, to, from) {
      return d.fetchJson("https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=" + encodeURIComponent(from || "auto") + "&tl=" + encodeURIComponent(to), {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "q=" + encodeURIComponent(text),
      }).then((r) => {
        const text = r && Array.isArray(r[0]) ? r[0].map((part) => (part && part[0]) || "").join("") : "";
        if (!text) throw new Error("Google Translate gave no translation");
        return { text: text, from: r[2] || from };
      });
    }
    d.addMessageAction({
      label: (m) => (shown.has(m.id) ? "Show original" : "Translate message"), icon: "LanguageIcon", show: (m) => !!m.content,
      run(m) {
        if (shown.delete(m.id)) return d.redraw(m.channel_id, m.id);
        const content = m.content;
        const to = api.settings.get("to");
        return translate(content, to).then((t) => {
          shown.set(m.id, { text: t.text, from: t.from, to: to, of: content });
          d.redraw(m.channel_id, m.id);
        });
      },
    });
    d.onRow((row, message) => {
      const t = shown.get(message.id);
      if (!t) return;
      if (message.content !== t.of) return void shown.delete(message.id); // edited since
      row.content = [];
      d.addText(row, t.text);
      d.addLabel(row, "translated: " + t.from + " → " + t.to);
    }, true); // first: other plugins add to the text
    d.addCommand({
      name: "translate", description: "Send a text translated",
      options: [
        { name: "text", description: "The text", required: true },
        { name: "to", description: "Language code; the one in the settings if left out" },
        { name: "from", description: "Language code; found by itself if left out" },
        { name: "send", description: "No: show it only to you", type: "switch" },
      ],
      run: (args) => translate(args.text, args.to || api.settings.get("to"), args.from).then((t) => (args.send === false ? { local: t.text } : t.text)),
    });
  },
});
