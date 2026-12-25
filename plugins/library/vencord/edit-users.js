typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-edit-users",
  name: "Edit users",
  description: "/edituser gives someone another name, picture or colour in the chat. Only you see it.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "EditUsers", by: ["Ven"], differs: "In the chat only, not in lists and on profiles. Without banners and decorations." },
  start(api) {
    const d = api.discord;
    const all = () => api.storage.get("users") || {};
    d.onRow((row, message) => {
      const o = all()[message.author.id];
      if (!o || !row.username || message.webhookId) return;
      if (o.name) row.username = o.name;
      if (o.avatar) row.avatarURL = o.avatar;
      if (o.color) d.colorName(row, o.color);
    });
    d.addCommand({
      name: "edituser", description: "Change how someone looks to you",
      options: [
        { name: "user", description: "Who", type: "user", required: true }, { name: "name", description: "Another name" },
        { name: "avatar", description: "The link of a picture" }, { name: "color", description: "A colour like #ff8800" },
      ],
      run(args) {
        const name = d.nameOf(d.user(args.user));
        if (args.avatar && !/^https:\/\/\S+$/.test(args.avatar)) return { local: "The picture has to be a link that starts with https://." };
        if (args.color && !/^#?[0-9a-f]{6}$/i.test(args.color)) return { local: "A colour looks like #ff8800." };
        const users = Object.assign({}, all());
        const reset = !args.name && !args.avatar && !args.color;
        if (reset) delete users[args.user];
        else users[args.user] = Object.assign({}, users[args.user], args.name && { name: args.name.slice(0, 80) }, args.avatar && { avatar: args.avatar }, args.color && { color: "#" + args.color.replace("#", "") });
        api.storage.set("users", users);
        d.redrawChat();
        return { local: reset ? name + " looks as usual again." : name + " now looks as you like. /edituser with only the person undoes it." };
      },
    });
  },
});
