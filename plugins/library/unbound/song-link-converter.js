typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-song-link-converter",
  name: "Song link converter",
  description: "Opens songs and albums people link in the music service you use.",
  version: "1.0.0",
  api: 3,
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Song Link Converter", by: ["adrian"] },
  settings: {
    items: [
      { type: "select", key: "service", title: "Your service", options: ["Spotify", "Apple Music", "YouTube Music", "Deezer", "Tidal"], default: "Spotify" },
      { type: "info", title: "How", description: "Asks the linked service for the song's name and opens a search for it in yours. Links from Spotify, Apple Music, YouTube Music and Deezer." },
    ],
  },
  start(api) {
    const d = api.discord;
    const WAIT_MS = 4000; // then the link opens as it is
    const PAGE = 2 * 1024 * 1024;
    const SEARCH = {
      "Spotify": "https://open.spotify.com/search/", "Apple Music": "https://music.apple.com/search?term=", "YouTube Music": "https://music.youtube.com/search?q=",
      "Deezer": "https://www.deezer.com/search/", "Tidal": "https://tidal.com/search?q=",
    };
    const plain = (html) => html.replace(/&#(x[\da-f]{1,6}|\d{1,7});/gi, (all, n) => { const c = Number(n[0].toLowerCase() === "x" ? "0" + n : n); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : all; }).replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    function meta(html, name) {
      const at = html.indexOf("property=\"" + name + "\"");
      const m = at === -1 ? null : /content="([^"]*)"/.exec(html.slice(at, at + 2000));
      return m ? plain(m[1]) : "";
    }
    /** Which service a link is of and how to ask it what the song is called, as [artist, title]. */
    function read(url) {
      let m;
      if ((m = /^https:\/\/open\.spotify\.com\/(?:intl-[a-z-]{2,8}\/)?((?:track|album)\/[A-Za-z0-9]+)/.exec(url))) {
        const page = "https://open.spotify.com/" + m[1];
        return { service: "Spotify", ask: () => d.fetchText(page, { limit: PAGE }).then((html) => [meta(html, "og:description").split(" · ")[0], meta(html, "og:title")]) };
      }
      if ((m = /^https:\/\/music\.apple\.com\/([a-z]{2})\/(?:album|song)\/[^/?#]+\/(\d+)(?:\?(?:[^#]*&)?i=(\d+))?/.exec(url))) {
        const at = "https://itunes.apple.com/lookup?id=" + (m[3] || m[2]) + "&country=" + m[1];
        return { service: "Apple Music", ask: () => d.fetchJson(at).then((v) => { const hit = (v.results || [])[0] || {}; return [hit.artistName, hit.trackName || hit.collectionName]; }) };
      }
      if ((m = /^https:\/\/music\.youtube\.com\/(?:watch\?v=|playlist\?list=)[\w-]+/.exec(url))) {
        const at = "https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(m[0]);
        return { service: "YouTube Music", ask: () => d.fetchJson(at).then((v) => [String(v.author_name || "").replace(/ - Topic$/, ""), v.title]) };
      }
      if ((m = /^https:\/\/(?:www\.)?deezer\.com\/(?:[a-z]{2}\/)?((?:track|album)\/\d+)/.exec(url))) {
        const at = "https://api.deezer.com/" + m[1];
        return { service: "Deezer", ask: () => d.fetchJson(at).then((v) => [(v.artist || {}).name, v.title]) };
      }
      return null;
    }
    d.onTap("link", (event) => {
      const song = read(String((event.data || {}).url || ""));
      const service = api.settings.get("service");
      if (!song || song.service === service) return undefined;
      const late = new Promise((done) => { d.later(WAIT_MS, () => done(null)); });
      return Promise.race([song.ask().then((v) => (v[1] ? v : null), () => null), late]).then((v) => {
        if (!v) return undefined;
        d.openUrl(SEARCH[service] + encodeURIComponent(v.map((t) => String(t || "").trim()).filter(Boolean).join(" ")));
        return false;
      });
    });
  },
});
