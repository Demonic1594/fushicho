// Google Translate's public web address: free, no account, no key. It gets
// the text of the message that is translated and nothing else.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-translate",
  name: "Translate",
  description: "Shows a message's translation under it, and can translate what you send.",
  version: "1.1.0",
  api: 2,
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "Translate", by: ["Ven", "AshtonMemer", "koish1"], differs: "Google only, no DeepL or Kagi. Translating what you send is a setting instead of a button by the message box." },
  settings: {
    items: [
      { type: "text", key: "to", title: "Translate messages to", description: "A language code like en, de or pt-BR", default: "en", maxLength: 10 },
      { type: "switch", key: "mine", title: "Translate what I send", default: false },
      { type: "text", key: "sendTo", title: "Translate what I send to", default: "en", maxLength: 10 },
      { type: "info", text: "The text goes to Google Translate." },
    ],
  },
  start(api) {
    const d = api.discord;
    const LANGUAGES = { ar: "Arabic", cs: "Czech", da: "Danish", de: "German", el: "Greek", en: "English", es: "Spanish", fi: "Finnish", fr: "French", he: "Hebrew", hi: "Hindi", hu: "Hungarian", id: "Indonesian", it: "Italian", iw: "Hebrew", ja: "Japanese", ko: "Korean", nl: "Dutch", no: "Norwegian", pl: "Polish", pt: "Portuguese", ro: "Romanian", ru: "Russian", sv: "Swedish", th: "Thai", tr: "Turkish", uk: "Ukrainian", vi: "Vietnamese", "zh-CN": "Chinese", "zh-TW": "Chinese" };
    const shown = new Map(); // message id -> { text, from }
    // A forwarded message's text is in a snapshot of the original, that of one AutoMod caught in an embed.
    const textOf = (m) => m.content || (((m.messageSnapshots || [])[0] || {}).message || {}).content || ((m.embeds || []).filter((e) => e && e.type === "auto_moderation_message")[0] || {}).rawDescription || "";
    function translate(text, to) {
      return d.fetchJson("https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&dt=t&tl=" + encodeURIComponent(to || "en"), {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "q=" + encodeURIComponent(text),
      }).then((r) => ({ text: r[0].map((part) => part[0] || "").join(""), from: LANGUAGES[r[2]] || r[2] || "unknown" }));
    }
    d.addMessageAction({
      label: (m) => (shown.has(m.id) ? "Hide translation" : "Translate"), icon: "LanguageIcon", show: (m) => !!textOf(m),
      run(m) {
        if (shown.delete(m.id)) return d.redraw(m.channel_id, m.id);
        return translate(textOf(m), api.settings.get("to")).then((t) => {
          shown.set(m.id, t);
          d.redraw(m.channel_id, m.id);
        });
      },
    });
    d.onRow((row, message) => {
      const t = shown.get(message.id);
      if (!t) return;
      d.addText(row, (message.content ? "\n" : "") + t.text);
      d.addSmallText(row, "(translated from " + t.from + ")", true);
    });
    d.onSend((message) => {
      if (!api.settings.get("mine") || !message.content.trim()) return undefined;
      const silent = /^@silent /.test(message.content) ? "@silent " : ""; // for Discord, not a word to translate
      return translate(message.content.slice(silent.length), api.settings.get("sendTo")).then((t) => { message.content = silent + t.text; }, (e) => {
        api.ui.toast("Not sent, translating failed: " + e.message);
        return false;
      });
    });
  },
});
