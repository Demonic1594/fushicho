typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-dictionary",
  name: "Dictionary",
  description: "Looks up English words with /define or from a message, and keeps a list of the ones you save.",
  version: "1.0.0",
  api: 3,
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Dictionary", by: ["adrian"], differs: "A message's words are shown as a line in the chat to tap on. Without the sound of a word." },
  start(api) {
    const d = api.discord;
    const SENSES = 3;
    const MOST_WORDS = 40;
    const MOST_SAVED = 500;
    const LISTED_MS = 5 * 60000;
    const saved = () => api.storage.get("words") || [];
    let listed = new Set(); // words shown to tap on

    const plainText = (html) => String(html || "").replace(/<[^>]{0,300}>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#0?39;/g, "'").replace(/&amp;/g, "&").trim();
    function lookUp(word) {
      const at = encodeURIComponent(word);
      return d.fetchJson("https://api.dictionaryapi.dev/api/v2/entries/en/" + at).then((list) => {
        const kinds = [];
        list.forEach((entry) => (entry.meanings || []).forEach((m) => kinds.push({ kind: m.partOfSpeech, senses: m.definitions.map((x) => ({ text: x.definition, example: x.example })) })));
        const sound = list.map((e) => e.phonetic || ((e.phonetics || []).filter((p) => p.text)[0] || {}).text).filter(Boolean)[0];
        return { word: list[0].word, sound: sound, kinds: kinds };
      }).then((v) => (v.kinds.length ? v : Promise.reject(new Error("empty")))).then(undefined, () => d.fetchJson("https://en.wiktionary.org/api/rest_v1/page/definition/" + at).then((v) => ({
        word: word,
        kinds: (v.en || []).map((k) => ({ kind: k.partOfSpeech, senses: k.definitions.map((x) => ({ text: plainText(x.definition), example: plainText((x.examples || [])[0]) })).filter((x) => x.text) })),
      })));
    }
    function show(text) {
      const word = String(text || "").trim().toLowerCase();
      if (!word) return undefined;
      return lookUp(word).then((v) => (v.kinds.some((k) => k.senses.length) ? v : null), () => null).then((v) => {
        if (!v) return api.ui.toast("“" + word + "” is not in the dictionary, or it can't be reached");
        const body = v.kinds.filter((k) => k.senses.length).slice(0, 6).map((k) => k.kind + "\n" + k.senses.slice(0, SENSES).map((s, i) => (i + 1) + ". " + s.text + (s.example ? "\n    “" + s.example + "”" : "")).join("\n")).join("\n\n");
        const had = saved().some((w) => w.word === v.word);
        return d.confirm({ title: v.word + (v.sound ? "  " + v.sound : ""), body: body.slice(0, 3000), confirm: had ? "Forget word" : "Save word", cancel: "Close" }).then((yes) => {
          if (!yes) return;
          const rest = saved().filter((w) => w.word !== v.word);
          api.storage.set("words", had ? rest : [{ word: v.word, text: v.kinds.filter((k) => k.senses.length)[0].senses[0].text }].concat(rest).slice(0, MOST_SAVED));
          api.ui.toast(had ? "Forgot “" + v.word + "”" : "Saved “" + v.word + "”");
        });
      });
    }
    function wordsOf(text) {
      const bare = String(text || "").replace(/https?:\/\/\S+|<[^>\n]{1,100}>/g, " ").toLowerCase();
      return Array.from(new Set(bare.match(/[a-z]+(?:['’-][a-z]+)*/g) || [])).filter((w) => w.length > 1).slice(0, MOST_WORDS);
    }
    d.addCommand({ name: "define", description: "Looks up an English word", options: [{ name: "word", description: "The word", required: true }], run: (args) => show(args.word) });
    d.addCommand({
      name: "vocabulary", description: "The words you saved",
      run() {
        const list = saved();
        return { local: list.length ? "Your words:\n" + list.map((w) => "**" + w.word + "**: " + w.text).join("\n").slice(0, 3800) : "No words yet. Look one up with /define and choose Save word." };
      },
    });
    d.addMessageAction({
      label: "Define words", icon: "BookCheckIcon", show: (m) => wordsOf(m.content).length > 0,
      run(m) {
        const words = wordsOf(m.content);
        if (words.length === 1) return show(words[0]);
        listed = new Set(words);
        const own = listed;
        d.later(LISTED_MS, () => { if (listed === own) listed = new Set(); });
        d.sayLocally(m.channel_id, "Tap a word to look it up: " + words.map((w) => "`" + w + "`").join(" "));
        return undefined;
      },
    });
    d.onTap("code", (event) => {
      const word = String((event.node || {}).content || "");
      if (!listed.has(word)) return undefined;
      show(word);
      return false;
    });
  },
});
