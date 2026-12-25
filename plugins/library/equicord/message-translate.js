typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-message-translate",
  name: "Message translate",
  description: "Translates messages in other languages on its own as they appear.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "MessageTranslate", by: ["creations"], differs: "Servers, channels and people to leave out share one field." },
  settings: {
    items: [
      { type: "info", text: "The text of every message you see goes to Google Translate." },
      { type: "text", key: "to", title: "Translate to", description: "A language code like en, de or pt-BR", default: "en", maxLength: 10 },
      { type: "text", key: "skip", title: "Languages to leave alone", description: "Codes with commas between them", default: "en" },
      { type: "number", key: "sure", title: "How sure Google has to be of the language", description: "Percent", min: 0, max: 100, step: 10, default: 80 },
      { type: "select", key: "show", title: "Show", options: ["Only the translation", "The translation, the original below", "The original, the translation below"], default: "Only the translation" },
      { type: "switch", key: "label", title: "Mark what is translated", default: true },
      { type: "switch", key: "own", title: "Also my own messages", default: false },
      { type: "switch", key: "bots", title: "Also bots", default: true },
      { type: "text", key: "ignored", title: "Not here", description: "IDs of servers, channels and people, with commas between them", default: "" },
    ],
  },
  start(api) {
    const d = api.discord;
    const KEPT = 500; // translations
    const AT_ONCE = 2;
    const PAUSE_MS = 150;
    const REST_MS = 60000;
    const WAITING = 60; // messages; the oldest are given up when you scroll fast
    const done = new Map(); // text to { text, from } or null: nothing to do
    const queue = [];
    let running = 0;
    let restUntil = 0;
    const key = (text) => api.settings.get("to") + "\n" + text;
    /** Words are in it, not only links, mentions and emojis. */
    const hasWords = (text) => /[^\s\d!-@[-`{-~\u2000-\u2bff\u3000-\u303f\ud83c-\ud83e\udc00-\udfff\ufe0f]{2}/.test(text.replace(/https?:\/\/\S+|<[^<>\s]+>|```[\s\S]*?```/g, " "));
    function wanted(m) {
      const text = m.content;
      if (!text || typeof text !== "string" || !m.author || text.length > 2000 || !hasWords(text)) return false;
      if (!api.settings.get("own") && m.author.id === (d.me() || {}).id) return false;
      if (!api.settings.get("bots") && m.author.bot) return false;
      const ignored = d.ids(api.settings.get("ignored"));
      return !ignored.length || [m.author.id, m.channel_id, (d.channel(m.channel_id) || {}).guild_id].every((id) => ignored.indexOf(id) === -1);
    }
    function next() {
      if (running >= AT_ONCE || !queue.length || Date.now() < restUntil) return;
      const job = queue.shift();
      running++;
      d.fetchJson("https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&dt=t&tl=" + encodeURIComponent(api.settings.get("to") || "en"), {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "q=" + encodeURIComponent(job.text),
      }).then((r) => {
        const text = (r[0] || []).map((part) => part[0] || "").join("");
        const from = String(r[2] || "");
        const skip = d.ids(api.settings.get("skip")).map((s) => s.toLowerCase());
        const same = skip.indexOf(from.toLowerCase()) !== -1 || from.split("-")[0] === String(api.settings.get("to")).split("-")[0];
        const sure = typeof r[6] !== "number" || r[6] * 100 >= api.settings.get("sure");
        done.set(job.key, !same && sure && text.trim() && text.trim() !== job.text.trim() ? { text: text, from: from } : null);
        if (done.size > KEPT) done.delete(done.keys().next().value);
        if (done.get(job.key)) d.redraw(job.channelId, job.id);
      }, () => { // no answer: leave Google alone for a while, then ask again for what is on screen
        restUntil = Date.now() + REST_MS;
        queue.splice(0).concat(job).forEach((j) => done.delete(j.key));
      }).then(() => {
        running--;
        d.later(PAUSE_MS, next);
      });
    }
    function translationOf(m) {
      if (!wanted(m)) return null;
      const k = key(m.content);
      if (done.has(k)) return done.get(k);
      if (!queue.some((j) => j.key === k) && Date.now() >= restUntil) {
        done.set(k, null); // asked for: once is enough
        queue.push({ key: k, text: m.content, id: m.id, channelId: m.channel_id });
        if (queue.length > WAITING) done.delete(queue.shift().key);
        d.later(0, next);
      }
      return null;
    }
    const small = (text) => text.split("\n").filter((line) => line.trim()).map((line) => "\n-# " + line).join("");
    // Discord then reads it like any message: mentions, emojis and bold work.
    d.beforeRow((data) => {
      const m = data.message;
      const t = translationOf(m);
      if (!t) return;
      const show = api.settings.get("show");
      const content = show === "The original, the translation below" ? m.content + small(t.text) : show === "The translation, the original below" ? t.text + small(m.content) : t.text;
      data.message = Object.assign(Object.create(Object.getPrototypeOf(m)), m, { content: content, fushichoTranslated: true });
    });
    d.onRow((row, message) => { if (message.fushichoTranslated && api.settings.get("label")) d.addLabel(row, "translated"); });
  },
});
