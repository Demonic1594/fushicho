typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-view-icons",
  name: "View icons",
  description: "Opens people's and servers' pictures in full size.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ViewIcons", by: ["Ven", "TheKodeToad", "Nuckyz", "nyx"], differs: "\"View avatar\" in a message's menu and /viewicon. They open in your browser, where you can keep them." },
  settings: {
    items: [
      { type: "select", key: "format", title: "Format", description: "Moving pictures are always webp", options: ["webp", "png", "jpg"], default: "webp" },
      { type: "select", key: "size", title: "Size", options: [128, 256, 512, 1024, 2048, 4096].map((n) => ({ label: String(n), value: n })), default: 1024 },
    ],
  },
  start(api) {
    const d = api.discord;
    const CDN = "https://cdn.discordapp.com/";
    const moving = (hash) => hash.indexOf("a_") === 0;
    const link = (path, hash) => CDN + path + "/" + hash + "." + (moving(hash) ? "webp" : api.settings.get("format")) + "?size=" + api.settings.get("size") + (moving(hash) ? "&animated=true" : "");
    const avatar = (u) => (u.avatar ? link("avatars/" + u.id, u.avatar) : CDN + "embed/avatars/" + String((BigInt(u.id) >> BigInt(22)) % BigInt(6)) + ".png");
    const member = (m) => { const c = d.channel(m.channel_id) || {}; const x = c.guild_id && m.author && d.member(c.guild_id, m.author.id); return x && x.avatar ? link("guilds/" + c.guild_id + "/users/" + m.author.id + "/avatars", x.avatar) : null; };
    d.addMessageAction({ label: "View avatar", icon: "ImageIcon", show: (m) => !!m.author && !m.webhookId, run: (m) => d.openUrl(avatar(d.user(m.author.id) || m.author)) });
    d.addMessageAction({ label: "View server avatar", icon: "ImageIcon", show: (m) => !!member(m), run: (m) => d.openUrl(member(m)) });
    d.addCommand({
      name: "viewicon", description: "Open a picture in full size",
      options: [{ name: "what", description: "Which picture", required: true, choices: ["Avatar", "Banner", "Server icon", "Server banner"] }, { name: "user", description: "Whose. Left out: yours", type: "user" }],
      run(args, at) {
        const guild = at.channel && at.channel.guild_id && d.guild(at.channel.guild_id);
        const id = args.user || d.me().id;
        const open = (url, none) => (url ? void d.openUrl(url) : { local: none });
        if (args.what === "Avatar") return open(avatar(d.user(id)));
        if (args.what === "Banner") return d.http().get({ url: "/users/" + id }).then((r) => open(r.body && r.body.banner && link("banners/" + id, r.body.banner), d.nameOf(d.user(id)) + " has no banner."));
        if (!guild) return { local: "Use this in a server." };
        if (args.what === "Server icon") return open(guild.icon && link("icons/" + guild.id, guild.icon), guild.name + " has no icon.");
        return open(guild.banner && link("banners/" + guild.id, guild.banner), guild.name + " has no banner.");
      },
    });
  },
});
