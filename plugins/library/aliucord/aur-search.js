typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-aur-search",
  name: "AUR search",
  description: "/aur searches the Arch User Repository.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "AURSearch", by: ["Alyxia"] },
  start(api) {
    const d = api.discord;
    const SITE = "https://aur.archlinux.org/";
    d.addCommand({
      name: "aur", description: "Search the AUR",
      options: [{ name: "query", description: "What to search for", required: true }],
      run(args) {
        const query = encodeURIComponent(String(args.query).trim());
        return d.fetchJson(SITE + "rpc/?v=5&type=search&arg=" + query, { limit: 4 * 1024 * 1024 }).then((r) => {
          if (r && r.error) return { local: "The AUR said: " + r.error };
          if (!r || !Array.isArray(r.results)) throw new Error("its answer can't be read");
          if (!r.results.length) return { local: "Nothing found." };
          const all = SITE + "packages/?K=" + query;
          const found = r.results.slice(0, 5).map((p) => ({ name: p.Name + " " + p.Version, about: p.Description || "No description", link: SITE + "packages/" + encodeURIComponent(p.Name) }));
          const count = r.resultcount + " found, the first " + found.length + " shown";
          return {
            local: found.map((p) => "**" + p.name + "**\n" + p.about + "\n<" + p.link + ">").concat(count + ". All: <" + all + ">").join("\n"),
            embeds: [{
              type: "rich", title: "AUR search", description: "[All results](" + all + ")", color: 0x1793d1, footer: { text: count },
              fields: found.map((p) => ({ name: p.name, value: p.about + "\n[Link](" + p.link + ")", inline: false })),
            }],
          };
        }).then(undefined, (e) => ({ local: "The AUR couldn't be asked: " + e.message }));
      },
    });
  },
});
