typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-show-connections",
  name: "Show connections",
  description: "/connections lists the accounts someone linked to their profile, with links to them.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ShowConnections", by: ["TheKodeToad"], differs: "A command instead of icons on the small profile." },
  start(api) {
    const d = api.discord;
    const SITES = {
      github: ["GitHub", "https://github.com/", "name"], steam: ["Steam", "https://steamcommunity.com/profiles/", "id"], twitch: ["Twitch", "https://twitch.tv/", "name"], twitter: ["X", "https://x.com/", "name"],
      youtube: ["YouTube", "https://youtube.com/channel/", "id"], spotify: ["Spotify", "https://open.spotify.com/user/", "id"], reddit: ["Reddit", "https://reddit.com/u/", "name"], tiktok: ["TikTok", "https://tiktok.com/@", "name"],
      instagram: ["Instagram", "https://instagram.com/", "name"], domain: ["Website", "https://", "name"], ebay: ["eBay", "https://ebay.com/usr/", "name"], bluesky: ["Bluesky", "https://bsky.app/profile/", "name"],
      roblox: ["Roblox", "https://roblox.com/users/", "id"], mastodon: ["Mastodon"], xbox: ["Xbox"], playstation: ["PlayStation"], "playstation-stg": ["PlayStation"], epicgames: ["Epic Games"], battlenet: ["Battle.net"],
      riotgames: ["Riot Games"], leagueoflegends: ["League of Legends"], crunchyroll: ["Crunchyroll"], paypal: ["PayPal"], facebook: ["Facebook"], bungie: ["Bungie"], "amazon-music": ["Amazon Music"],
    };
    function line(a) {
      const site = SITES[a.type] || [a.type];
      const name = String(a.name).replace(/[[\]]/g, "");
      return "\n" + site[0] + ": " + (site[1] ? "[" + name + "](<" + site[1] + encodeURIComponent(a[site[2]]) + ">)" : name) + (a.verified ? " \u2713" : "");
    }
    d.addCommand({
      name: "connections", description: "Accounts on someone's profile",
      options: [{ name: "user", description: "Who", type: "user", required: true }],
      run(args) {
        const name = d.nameOf(d.user(args.user));
        return d.http().get({ url: "/users/" + args.user + "/profile", query: { with_mutual_guilds: false } }).then((r) => {
          const list = (r.body && r.body.connected_accounts) || [];
          return { local: list.length ? ("**" + name + "**" + list.map(line).join("")).slice(0, 1950) : name + " shows no accounts on their profile." };
        }, () => ({ local: "Couldn't read the profile of " + name + ". Try again later." }));
      },
    });
  },
});
