// What plays comes from Discord's own Spotify connection (SpotifyStore), or
// from the Spotify activity on your profile.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-spotify-share-commands",
  name: "Spotify share commands",
  description: "/track, /album and /artist send a link to what you listen to on Spotify.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "SpotifyShareCommands", by: ["katlyn"] },
  start(api) {
    const d = api.discord;
    function playing() {
      const spotify = d.store("SpotifyStore");
      const track = spotify && spotify.getTrack && spotify.getTrack();
      if (track) return { track: track.id, album: track.album && track.album.id, artist: track.artists && track.artists[0] && track.artists[0].id };
      const presences = d.store("PresenceStore");
      const me = d.me();
      const activity = me && presences && presences.getActivities && (presences.getActivities(me.id) || []).filter((a) => a.type === 2 && a.sync_id)[0];
      if (!activity) return null;
      const more = activity.metadata || {};
      return { track: activity.sync_id, album: more.album_id, artist: more.artist_ids && more.artist_ids[0] };
    }
    ["track", "album", "artist"].forEach((kind) => d.addCommand({
      name: kind, description: "Send the Spotify " + kind + " you are listening to",
      options: [{ name: "message", description: "Text before the link" }],
      run(args) {
        const now = playing();
        if (!now) return { local: "You're not listening to anything on Spotify, or your Spotify isn't connected to Discord." };
        if (!now[kind]) return { local: "Spotify didn't say which " + kind + " this is." };
        return (args.message ? args.message + " " : "") + "https://open.spotify.com/" + kind + "/" + now[kind];
      },
    }));
  },
});
