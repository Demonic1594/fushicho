typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-whois",
  name: "Whois",
  description: "/whois looks up a user by mention or ID: when they signed up, their badges, the servers you share, and their roles and permissions here.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "Whois", by: ["catsoft"], differs: "Badges as words instead of pictures, and also the user's roles." },
  start(api) {
    const d = api.discord;
    const CDN = "https://cdn.discordapp.com/";
    const BADGES = [[1, "Discord staff"], [2, "Partner"], [4, "HypeSquad Events"], [8, "Bug hunter"], [64, "HypeSquad Bravery"], [128, "HypeSquad Brilliance"], [256, "HypeSquad Balance"], [512, "Early supporter"], [16384, "Gold bug hunter"], [131072, "Early verified bot developer"], [262144, "Moderator programs alumni"], [4194304, "Active developer"]];
    // By the number of the permission's bit.
    const PERMISSIONS = ("Create Invite,Kick Members,Ban Members,Administrator,Manage Channels,Manage Server,Add Reactions,View Audit Log,Priority Speaker,Video,View Channels,Send Messages,Send TTS Messages,Manage Messages," +
      "Embed Links,Attach Files,Read Message History,Mention Everyone,Use External Emoji,View Server Insights,Connect,Speak,Mute Members,Deafen Members,Move Members,Use Voice Activity,Change Nickname,Manage Nicknames,Manage Roles," +
      "Manage Webhooks,Manage Expressions,Use App Commands,Request to Speak,Manage Events,Manage Threads,Create Public Threads,Create Private Threads,Use External Stickers,Send Messages in Threads,Use Activities,Time Out Members," +
      "View Monetization Insights,Use Soundboard,Create Expressions,Create Events,Use External Sounds,Send Voice Messages,,Set Voice Channel Status,Create Polls,Use External Apps,Pin Messages,Bypass Slowmode").split(",");
    const LONGEST = 1024; // a field's text
    const day = (ms) => "<t:" + Math.floor(ms / 1000) + ":F>";
    const short = (text) => (text.length > LONGEST ? text.slice(0, LONGEST - 2) + " …" : text);
    const picture = (path, hash, size) => CDN + path + "/" + hash + (hash.indexOf("a_") === 0 ? ".gif" : ".png") + "?size=" + size;

    function permissions(held) {
      const zero = BigInt(0);
      const all = held.reduce((sum, role) => sum | BigInt(role.permissions || 0), zero);
      const names = PERMISSIONS.filter((name, bit) => name && (all & BigInt(Math.pow(2, bit))) !== zero);
      return names.indexOf("Administrator") !== -1 ? "Administrator: all of them" : names.join(", ");
    }
    function describe(profile, guildId) {
      const u = profile.user;
      const flags = u.public_flags || u.flags || 0;
      const badges = (profile.badges || []).map((b) => b.description).filter(Boolean);
      const mutual = profile.mutual_guilds || [];
      const member = guildId && d.member(guildId, u.id);
      const roles = guildId ? d.roles(guildId) : {};
      const held = member ? member.roles.map((id) => roles[id]).filter(Boolean) : [];
      const bio = (profile.user_profile || {}).bio || u.bio;
      const color = parseInt(String(u.banner_color || "").slice(1), 16) || u.accent_color || undefined;
      const avatar = member && member.avatar ? picture("guilds/" + guildId + "/users/" + u.id + "/avatars", member.avatar, 512)
        : u.avatar ? picture("avatars/" + u.id, u.avatar, 512) : CDN + "embed/avatars/" + String((BigInt(u.id) >> BigInt(22)) % BigInt(6)) + ".png";
      const name = d.nameOf(u) + " (" + u.username + ")" + (u.bot ? " · bot" : "") + (u.system ? " · system" : "");
      const fields = [
        ["ID", u.id, true], ["Signed up", day(d.idTime(u.id)), true],
        member && ["Joined", member.joinedAt ? day(new Date(member.joinedAt).getTime()) : "", true],
        member && ["Nickname", member.nick, true], member && ["Colour", member.colorString, true],
        member && ["Roles", held.map((role) => role.name).join(", ")],
        member && ["Permissions", permissions(held.concat(roles[guildId] || []))], // everyone's role has the server's ID
        ["Badges", (badges.length ? badges : BADGES.filter((b) => flags & b[0]).map((b) => b[1])).join(", ")],
        ["Mutual servers (" + mutual.length + ")", mutual.map((g) => "• " + ((d.guild(g.id) || {}).name || g.id)).join("\n")],
      ].filter((f) => f && f[1]);
      return {
        local: ["**" + name + "**", bio].concat(fields.map((f) => f[0] + ": " + f[1]), "Avatar: <" + avatar + ">").filter(Boolean).join("\n").slice(0, 1990),
        embeds: [{
          type: "rich", author: { name: name }, description: bio || undefined, color: color,
          fields: fields.map((f) => ({ name: f[0], value: short(f[1]), inline: !!f[2] })),
          thumbnail: { url: avatar, proxy_url: avatar, width: 512, height: 512 },
          image: u.banner ? { url: picture("banners/" + u.id, u.banner, 1024), proxy_url: picture("banners/" + u.id, u.banner, 1024), width: 1024, height: 361 } : undefined,
        }],
      };
    }
    d.addCommand({
      name: "whois", description: "Look up a user",
      options: [{ name: "user", description: "By mention", type: "user" }, { name: "id", description: "By ID" }],
      run(args, at) {
        const id = String(args.user || args.id || "").trim();
        if (!args.user && !/^\d{16,20}$/.test(id)) return { local: "Give a user, or the ID of one (16 to 20 digits)." };
        const guildId = at.channel && at.channel.guild_id;
        const http = d.http();
        const query = { with_mutual_guilds: true };
        if (guildId) query.guild_id = guildId;
        // Discord shows the whole profile only of people you share something with.
        return http.get({ url: "/users/" + id + "/profile", query: query }).then((r) => (r.body && r.body.user ? r.body : null), () => null)
          .then((profile) => profile || http.get({ url: "/users/" + id }).then((r) => ({ user: r.body })))
          .then((profile) => describe(profile, guildId), (e) => ({ local: e && e.status === 404 ? "There is no user with the ID " + id + "." : "Discord couldn't be asked" + (e && e.status ? " (status " + e.status + ")" : "") + ". Try again later." }));
      },
    });
  },
});
