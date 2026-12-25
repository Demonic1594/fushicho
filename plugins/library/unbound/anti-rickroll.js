typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-anti-rickroll",
  name: "Anti rickroll",
  description: "Asks before a link that leads to Never Gonna Give You Up opens, also behind short links.",
  version: "1.0.0",
  api: 3,
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Anti Rickroll", by: ["adrian"] },
  start(api) {
    const d = api.discord;
    const WAIT_MS = 2500; // then the link opens, whatever it is
    const SONG = new Set(["dQw4w9WgXcQ", "oHg5SJYRHA0", "xvFZjo5PgG0", "iik25wqIuFo"]);
    const SHORT = new Set(("bit.ly tinyurl.com t.co goo.gl is.gd v.gd cutt.ly rb.gy shorturl.at tiny.cc ow.ly buff.ly rebrand.ly s.id t.ly shorturl.gg").split(" "));
    const titles = new Map(); // video ID -> whether it is the song
    function hostOf(url) {
      const m = /^https?:\/\/(?:[^/?#@]*@)?([^/?#:]+)/i.exec(url);
      return m ? m[1].toLowerCase().replace(/^(?:www|m|music)\./, "") : "";
    }
    function videoOf(url) {
      const host = hostOf(url);
      const m = host === "youtu.be" ? /^[^/]+\/\/[^/]+\/([\w-]{11})(?![\w-])/.exec(url)
        : host === "youtube.com" || host === "youtube-nocookie.com" ? /[?&]v=([\w-]{11})(?![\w-])/.exec(url) || /\/(?:shorts|embed|live)\/([\w-]{11})(?![\w-])/.exec(url) : null;
      return m && m[1];
    }
    function isSong(url) {
      const id = videoOf(url);
      if (!id) return Promise.resolve(false);
      if (SONG.has(id)) return Promise.resolve(true);
      if (titles.has(id)) return Promise.resolve(titles.get(id));
      return d.fetchJson("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + id)).then((v) => {
        const hit = /never gonna give you up|rick ?roll/i.test(v.title || "") || /^rick astley\b/i.test(v.author_name || "");
        titles.set(id, hit);
        return hit;
      });
    }
    d.onTap("link", (event) => {
      const url = String((event.data || {}).url || "");
      const short = SHORT.has(hostOf(url));
      if (!short && !videoOf(url)) return undefined;
      const look = (short ? d.finalUrl(url).then(isSong) : isSong(url)).then((v) => v, () => false);
      const late = new Promise((done) => { d.later(WAIT_MS, () => done(false)); });
      return Promise.race([look, late]).then((hit) => !hit || d.confirm({ title: "This is a rickroll", body: "This link leads to “Never Gonna Give You Up”.", confirm: "Open anyway", cancel: "Don't open" }));
    });
  },
});
