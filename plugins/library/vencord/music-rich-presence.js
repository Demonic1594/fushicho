typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-music-rich-presence",
  name: "Music rich presence",
  description: "Shows the song that Last.fm or ListenBrainz says you play on your profile.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "MusicRichPresence", by: ["Rini", "Ven", "angelcube", "RuiNtD", "blahajZip", "archeruwu"], differs: "Asks every 30 seconds instead of 16, to save battery. Last.fm needs an API key, and the cover the ID of an app of your own. Without the services' logos." },
  settings: {
    items: [
      { type: "select", key: "service", title: "Service", options: ["Last.fm", "ListenBrainz"], default: "Last.fm" },
      { type: "text", key: "username", title: "Your name there", default: "", maxLength: 64 },
      { type: "text", key: "apiKey", title: "API key", description: "Free, from last.fm/api/account/create", default: "", maxLength: 64, visible: (get) => get("service") === "Last.fm" },
      { type: "text", key: "server", title: "Server", description: "Only for a ListenBrainz of your own", default: "https://api.listenbrainz.org", visible: (get) => get("service") === "ListenBrainz" },
      { type: "text", key: "status", title: "Name of the status", description: "{artist}, {title} and {album} are filled in", default: "some music", maxLength: 128 },
      { type: "switch", key: "listening", title: "\"Listening to\" instead of \"Playing\"", default: true },
      { type: "text", key: "appId", title: "Application ID", description: "For the album's cover: of an app you make at discord.com/developers", default: "", maxLength: 20 },
      { type: "switch", key: "link", title: "Make the song a link", default: true },
      { type: "switch", key: "profile", title: "A button to my profile there", default: false },
      { type: "switch", key: "spotify", title: "Not while Spotify shows a song", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    const EVERY_MS = 30000;
    const NO_COVER = "2a96cbd8b46e442fc41c2b86b821562f"; // Last.fm's grey star
    const LISTENING = 2;
    let shown = "";
    let told = false;
    const set = (key) => String(api.settings.get(key) || "").trim();
    const app = () => set("appId") || "0";
    const send = (activity) => d.dispatch({ type: "LOCAL_ACTIVITY_UPDATE", activity: activity, socketId: "fushicho.music" });
    const encoded = () => encodeURIComponent(set("username"));
    function lastfm() {
      return d.fetchJson("https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&api_key=" + encodeURIComponent(set("apiKey")) + "&user=" + encoded() + "&limit=1&format=json").then((r) => {
        const t = [].concat((r.recenttracks || {}).track || [])[0];
        if (!t || !t["@attr"] || !t["@attr"].nowplaying) return null;
        const image = ((t.image || []).filter((i) => i.size === "large")[0] || {})["#text"];
        return { title: t.name || "Unknown", artist: (t.artist || {})["#text"] || "Unknown", album: (t.album || {})["#text"], url: t.url, cover: image && image.indexOf(NO_COVER) === -1 ? image : "" };
      });
    }
    function listenbrainz() {
      return d.fetchJson(set("server").replace(/\/+$/, "") + "/1/user/" + encoded() + "/playing-now").then((r) => {
        const t = (((r.payload || {}).listens || [])[0] || {}).track_metadata;
        if (!t) return null;
        const release = ((t.additional_info || {}).release_mbid) || ((t.mbid_mapping || {}).release_mbid);
        return { title: t.track_name || "Unknown", artist: t.artist_name || "Unknown", album: t.release_name, url: (t.additional_info || {}).origin_url, cover: release ? "https://coverartarchive.org/release/" + release + "/front-250" : "" };
      });
    }
    function busy() { // Spotify, or another player, shows a song
      const presence = d.store("PresenceStore");
      const mine = api.settings.get("spotify") && presence && d.me() ? presence.getActivities(d.me().id) || [] : [];
      return mine.some((a) => a.type === LISTENING && a.application_id !== app());
    }
    function cover(url) {
      const assets = d.props("fetchAssetIds", "getAssetIds");
      if (!url || !assets || !set("appId")) return Promise.resolve(null);
      return Promise.resolve(assets.fetchAssetIds(app(), [url])).then((ids) => ids[0], (e) => { api.log.warn("the cover can't be shown:", String(e)); return null; });
    }
    function show(t) {
      const key = t ? JSON.stringify([t, set("status"), app(), api.settings.get("listening")]) : "";
      if (key === shown) return undefined;
      shown = key;
      if (!t) return send(null);
      return cover(t.cover).then((image) => {
        if (shown !== key) return;
        const name = set("status").replace(/\{(artist|title|album)\}/g, (all, what) => t[what] || "") || "music";
        const web = set("service") === "Last.fm" ? "https://www.last.fm/user/" : "https://listenbrainz.org/user/";
        const a = { application_id: app(), name: name, type: api.settings.get("listening") ? LISTENING : 0, flags: 1, details: t.title.slice(0, 128), state: t.artist.slice(0, 128) };
        if (api.settings.get("link") && /^https?:/.test(t.url || "")) a.details_url = t.url;
        if (image || t.album) a.assets = {};
        if (image) a.assets.large_image = image;
        if (t.album) a.assets.large_text = t.album.slice(0, 128);
        if (api.settings.get("profile")) { a.buttons = [set("service") + " profile"]; a.metadata = { button_urls: [web + encoded()] }; }
        send(a);
      });
    }
    function look() {
      if (!set("username") || (set("service") === "Last.fm" && !set("apiKey"))) return show(null);
      return (set("service") === "Last.fm" ? lastfm() : listenbrainz()).then((t) => { told = false; return show(busy() ? null : t); }, (e) => {
        if (!told) api.log.warn(set("service") + " didn't answer:", e.message);
        told = true;
      });
    }
    look();
    d.every(EVERY_MS, look);
    d.on("CONNECTION_OPEN", () => { shown = ""; look(); });
    api.onStop(() => { if (shown) send(null); shown = ""; });
  },
});
