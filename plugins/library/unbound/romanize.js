typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-romanize",
  name: "Romanize",
  description: "Writes messages in other scripts in Latin letters, so that you can read them aloud.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Romanize", by: ["adrian"], differs: "Korean, Cyrillic and Greek are done on your phone. Messages with other scripts go to Google Translate when you press Romanize." },
  start(api) {
    const d = api.discord;
    const OTHER = /[\u0370-\u03ff\u0400-\u04ff\u0530-\u058f\u0590-\u05ff\u0600-\u06ff\u0904-\u097f\u0e00-\u0e7f\u10a0-\u10ff\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7a3]/;
    // ------------------------------------------------- letters, one by one
    const LETTERS = {};
    ("а a б b в v г g д d е e ё yo ж zh з z и i й y к k л l м m н n о o п p р r с s т t у u ф f х kh ц ts ч ch ш sh щ shch ъ - ы y ь - э e ю yu я ya і i ї yi є ye ґ g ў u ј j љ lj њ nj ћ ć ђ đ џ dž ѕ dz ѓ gj ќ kj " +
      "α a β v γ g δ d ε e ζ z η i θ th ι i κ k λ l μ m ν n ξ x ο o π p ρ r σ s ς s τ t υ y φ f χ ch ψ ps ω o ά á έ é ή í ί í ό ó ύ ý ώ ó ϊ i ϋ y ΐ í ΰ ý").split(" ").forEach((to, i, all) => { if (i % 2) LETTERS[all[i - 1]] = to === "-" ? "" : to; });
    const PAIRS = { "ου": "ou", "ού": "oú", "αυ": "av", "ευ": "ev", "αύ": "áv", "εύ": "év", "μπ": "b", "ντ": "nt", "γγ": "ng", "γκ": "gk", "γχ": "nch" };
    function letters(text) {
      return text.replace(/ου|ού|αυ|ευ|αύ|εύ|μπ|ντ|γγ|γκ|γχ|[\u0370-\u03ff\u0400-\u04ff]/gi, (found, at) => {
        const small = found.toLowerCase();
        const to = PAIRS[small] !== undefined ? PAIRS[small] : LETTERS[small];
        if (to === undefined) return found;
        if (small === found || !to) return to;
        const after = text[at + found.length] || "";
        const loud = found.length > 1 ? found === found.toUpperCase() : after !== after.toLowerCase(); // ЩИ and Щи
        return loud ? to.toUpperCase() : to[0].toUpperCase() + to.slice(1);
      });
    }
    // ------------------------- Korean, by the rules of the Revised Romanization
    const STARTS = "g kk n d tt r m b pp s ss _ j jj ch k t p h".split(" ").map((s) => (s === "_" ? "" : s));
    const VOWELS = "a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i".split(" ");
    // A closing sound as it is said before a consonant, and as [what stays, what moves on] before a vowel.
    const CLOSE = "_ k k k n n n t l k m l l l p l m p p t t ng t t k t p t".split(" ").map((s) => (s === "_" ? "" : s));
    const MOVES = " |, |g, |kk, k|s, |n, n|j, |n, |d, |r, l|g, l|m, l|b, l|s, l|t, l|p, |r, |m, |b, p|s, |s, |ss, ng|, |j, |ch, |k, |t, |p, |".split(",").map((s) => s.trim().split("|"));
    const H_ENDS = { 6: "n", 15: "l", 27: "" }; // ends with ㅎ: it joins the sound after it
    const JOINED = { 0: "k", 3: "t", 12: "ch" };
    const NOSE = { k: "ng", t: "n", p: "m" };
    const N = 2, R = 5, M = 6, SILENT = 11, H = 18, I = 20;
    function meet(end, next) {
      const sound = CLOSE[end];
      if (next.start === SILENT) {
        const moved = MOVES[end][1];
        if (next.vowel === I && (end === 7 || end === 25 || end === 13)) return [end === 13 ? "l" : "", end === 7 ? "j" : "ch"]; // 해돋이, 같이, 핥이다
        return [MOVES[end][0], moved];
      }
      if (H_ENDS[end] !== undefined && JOINED[next.start]) return [H_ENDS[end], JOINED[next.start]];
      if (next.start === H && (sound === "k" || sound === "t" || sound === "p")) return ["", end === 22 ? "ch" : sound];
      if (next.start === R) return sound === "n" || sound === "l" ? ["l", "l"] : [NOSE[sound] || sound, "n"];
      if (next.start === N && sound === "l") return ["l", "l"];
      if ((next.start === N || next.start === M) && NOSE[sound]) return [NOSE[sound], STARTS[next.start]];
      return [sound, STARTS[next.start]];
    }
    function korean(word) {
      const list = Array.from(word).map((c) => { const n = c.charCodeAt(0) - 0xac00; return { start: Math.floor(n / 588), vowel: Math.floor((n % 588) / 28), end: n % 28 }; });
      let out = "";
      let start = STARTS[list[0].start];
      list.forEach((s, i) => {
        const next = list[i + 1];
        const met = next && s.end ? meet(s.end, next) : [CLOSE[s.end], next ? STARTS[next.start] : ""];
        out += start + VOWELS[s.vowel] + met[0];
        start = met[1];
      });
      return out;
    }
    const here = (text) => letters(text.replace(/[\uac00-\ud7a3]+/g, korean));
    function romanize(text) {
      const own = here(text);
      if (!OTHER.test(own)) return Promise.resolve(own);
      return d.fetchJson("https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=rm&q=" + encodeURIComponent(text.slice(0, 1500))).then((v) => {
        const out = (v[0] || []).map((part) => (part && (part[3] || part[2])) || "").join("");
        if (!out) throw new Error("no answer for this script");
        return out;
      });
    }
    d.addMessageAction({
      label: "Romanize", icon: "LanguageIcon", show: (m) => OTHER.test(m.content || ""),
      run: (m) => romanize(m.content).then((latin) => d.confirm({ title: "In Latin letters", body: latin, confirm: "Copy", cancel: "Close" }).then((yes) => { if (yes) d.copy(latin); }), (e) => { api.ui.toast("This could not be written in Latin letters: " + e.message); }),
    });
  },
});
