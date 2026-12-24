typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-relationship-notifier",
  name: "Relationship notifier",
  description: "Tells you when a friend removes you, or you are removed from a server or group.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "RelationshipNotifier", by: ["nick"], differs: "Friend requests taken back while Discord was closed aren't noticed." },
  settings: {
    items: [
      { type: "switch", key: "friends", title: "Friends who remove you", default: true },
      { type: "switch", key: "requests", title: "Friend requests taken back", default: true },
      { type: "switch", key: "servers", title: "Servers you are removed from", default: true },
      { type: "switch", key: "groups", title: "Groups you are removed from", default: true },
      { type: "switch", key: "offline", title: "Also what happened while Discord was closed", default: true },
      { type: "switch", key: "asWindow", title: "Show a window", description: "Off: a short note at the bottom of the screen", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    const HTTP = ["getAPIBaseURL", "get", "post"];
    const GROUP = 3;
    const mine = new Set(); // what the user removed themself, as "friends:id"
    const nameOf = (user) => (user ? d.nameOf(user) + (user.username && user.username !== d.nameOf(user) ? " (" + user.username + ")" : "") : "Someone");
    function tell(kind, text, id) {
      if (mine.delete(kind + ":" + id) || !api.settings.get(kind)) return;
      if (!api.settings.get("asWindow")) return void api.ui.toast(text);
      d.confirm({ title: text, body: "ID: " + id, confirm: "Copy ID", cancel: "Close" }).then((yes) => { if (yes) d.copy(id); });
    }

    // Not true for a server that is only being looked at.
    function isMember(guildId) {
      const members = d.store("GuildMemberStore");
      const me = d.me();
      return !members || !me || !!d.member(guildId, me.id);
    }

    // Discord tells of a removal the same way whoever did it, so watch what this phone asks for.
    function note(request) {
      const url = String((request && request.url) || request).split("?")[0];
      const m = /\/users\/@me\/(relationships|guilds)\/(\d+)$/.exec(url) || /\/(channels)\/(\d+)$/.exec(url) || /\/(guilds)\/(\d+)\/delete$/.exec(url);
      if (!m) return;
      const kind = { guilds: "servers", channels: "groups" }[m[1]];
      (kind ? [kind] : ["friends", "requests"]).forEach((k) => {
        mine.add(k + ":" + m[2]);
        d.later(60000, () => mine.delete(k + ":" + m[2]));
      });
    }
    d.hold(HTTP, "del", (args) => note(args[0]));
    d.hold(HTTP, "post", (args) => note(args[0]));

    d.intercept(["RELATIONSHIP_REMOVE", "GUILD_DELETE", "CHANNEL_DELETE"], (event) => {
      if (event.type === "RELATIONSHIP_REMOVE") {
        const r = event.relationship || {};
        if (r.type === 1) tell("friends", nameOf(d.user(r.id)) + " removed you as a friend", r.id);
        if (r.type === 3) tell("requests", nameOf(d.user(r.id)) + " took back their friend request", r.id);
      } else if (event.type === "GUILD_DELETE") {
        const guild = event.guild || {};
        if (!guild.unavailable && d.guild(guild.id) && isMember(guild.id)) tell("servers", "You are no longer in the server " + d.guild(guild.id).name, guild.id);
      } else if (event.channel && event.channel.type === GROUP) {
        const group = d.channel(event.channel.id) || event.channel;
        tell("groups", "You are no longer in the group " + (group.name || "without a name"), event.channel.id);
      } else return;
      remember(opened ? 5000 : 0); // at once: Discord may be closed next
    });

    // What was there last time, to find what went while Discord was closed. Each account has its own.
    const place = () => "seen:" + d.me().id;
    function now() {
      if (!d.me()) return null;
      const relations = d.store("RelationshipStore");
      const guilds = d.store("GuildStore");
      if (!relations || !relations.getFriendIDs || !guilds || !guilds.getGuilds) return null;
      const out = { friends: {}, guilds: {}, groups: {} };
      relations.getFriendIDs().forEach((id) => { out.friends[id] = nameOf(d.user(id)); });
      const all = guilds.getGuilds();
      Object.keys(all).forEach((id) => { if (isMember(id)) out.guilds[id] = all[id].name; });
      const channels = d.store("ChannelStore");
      if (!channels || typeof channels.getMutablePrivateChannels !== "function") return Object.assign(out, { groups: null }); // not known
      const own = channels.getMutablePrivateChannels();
      Object.keys(own).forEach((id) => { if (own[id].type === GROUP) out.groups[id] = own[id].name || "without a name"; });
      return out;
    }
    let cancel = null;
    function remember(ms) {
      if (cancel) cancel();
      cancel = d.later(ms, compare);
    }
    function compare() {
      cancel = null;
      const next = now();
      if (!next) return;
      const old = api.storage.get("seen"); // version 1.0.0 had one for all accounts
      const seen = api.storage.get(place()) || old;
      const lines = [];
      const gone = (kind) => Object.keys(seen[kind]).filter((id) => !(id in next[kind]));
      const availability = d.store("GuildAvailabilityStore");
      const down = (id) => !availability || availability.isUnavailable(id);
      if (seen && seen.friends) gone("guilds").filter(down).forEach((id) => { next.guilds[id] = seen.guilds[id]; }); // not reachable now: ask again later
      if (seen && seen.friends && opened) {
        const friends = gone("friends").filter((id) => !mine.has("friends:" + id));
        const servers = gone("guilds").filter((id) => !down(id) && !mine.has("servers:" + id));
        const groups = seen.groups && next.groups ? gone("groups").filter((id) => !mine.has("groups:" + id)) : [];
        if (friends.length && api.settings.get("friends")) lines.push("No longer your friends: " + friends.map((id) => seen.friends[id]).join(", "));
        if (servers.length && api.settings.get("servers")) lines.push("Servers you are no longer in: " + servers.map((id) => seen.guilds[id]).join(", "));
        if (groups.length && api.settings.get("groups")) lines.push("Groups you are no longer in: " + groups.map((id) => seen.groups[id]).join(", "));
      }
      opened = false;
      if (old || JSON.stringify(next) !== JSON.stringify(seen)) api.storage.set(place(), next);
      if (old) api.storage.remove("seen");
      if (!lines.length || !api.settings.get("offline")) return;
      if (api.settings.get("asWindow")) d.confirm({ title: "While Discord was closed", body: lines.join("\n\n"), confirm: "OK", cancel: "Close" });
      else api.ui.toast(lines.join(". "));
    }
    let opened = false; // connected, and not compared since
    d.on("CONNECTION_OPEN", () => { opened = true; remember(5000); });
    d.on("LOGOUT", () => { if (cancel) cancel(); cancel = null; }); // nothing is loaded until the next connection
    d.on("CHANNEL_CREATE", (event) => { if (event.channel && event.channel.type === GROUP) remember(5000); });
    d.on("RELATIONSHIP_ADD", () => remember(5000));
    d.on("GUILD_CREATE", () => remember(5000));
  },
});
