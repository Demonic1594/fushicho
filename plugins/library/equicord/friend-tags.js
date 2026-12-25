typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-friend-tags",
  name: "Friend tags",
  description: "Give people tags of your own and list everyone with a tag.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "FriendTags", by: ["Samwich"], differs: "/friendtags lists and searches them; the original adds them to Discord's search." },
  start(api) {
    const d = api.discord;
    const LONGEST = 1900;
    const tags = () => api.storage.get("tags") || [];
    const clean = (s) => String(s || "").replace(/^&/, "").trim();
    const name = (id) => (d.user(id) ? d.nameOf(d.user(id)) : "<@" + id + ">");
    d.addCommand({
      name: "friendtag", description: "Give someone a tag, or take it away again",
      options: [{ name: "tag", description: "Like school or games", required: true }, { name: "user", description: "Who", type: "user", required: true }],
      run(args) {
        const word = clean(args.tag);
        if (!word) return { local: "A tag needs a name." };
        const list = tags().map((t) => ({ name: t.name, users: t.users.slice() }));
        let tag = list.filter((t) => t.name.toLowerCase() === word.toLowerCase())[0];
        if (!tag) list.push((tag = { name: word, users: [] }));
        const has = tag.users.indexOf(args.user) !== -1;
        tag.users = has ? tag.users.filter((id) => id !== args.user) : tag.users.concat(args.user);
        api.storage.set("tags", list.filter((t) => t.users.length));
        return { local: name(args.user) + (has ? " no longer has" : " now has") + " the tag " + tag.name + "." };
      },
    });
    d.addCommand({
      name: "friendtags", description: "People with your tags",
      options: [{ name: "search", description: "One tag or several, like &school &games" }],
      run(args) {
        const list = tags();
        if (!args.search) return { local: list.length ? list.map((t) => "**" + t.name + "**: " + t.users.map(name).join(", ")).join("\n").slice(0, LONGEST) : "You have no tags yet. /friendtag gives someone one." };
        const wanted = args.search.split("&").map((s) => s.trim().toLowerCase()).filter(Boolean);
        const people = [];
        list.filter((t) => wanted.indexOf(t.name.toLowerCase()) !== -1).forEach((t) => t.users.forEach((id) => { if (people.indexOf(id) === -1) people.push(id); }));
        const channels = d.store("ChannelStore");
        return { local: people.length ? people.map((id) => { const dm = channels && channels.getDMFromUserId(id); return name(id) + (dm ? " https://discord.com/channels/@me/" + dm : " <@" + id + ">"); }).join("\n").slice(0, LONGEST) : "Nobody has that tag." };
      },
    });
  },
});
