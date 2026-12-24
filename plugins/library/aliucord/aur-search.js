typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-aur-search",
  name: "AUR search",
  description: "/aur searches the Arch User Repository.",
  version: "1.0.1",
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
          return { local: r.results.slice(0, 5).map((p) => "**" + p.Name + "** " + p.Version + "\n" + (p.Description || "No description") + "\n<" + SITE + "packages/" + encodeURIComponent(p.Name) + ">")
            .concat(r.resultcount + " found, the first " + Math.min(5, r.resultcount) + " shown. All: <" + SITE + "packages/?K=" + query + ">").join("\n") };
        }).then(undefined, (e) => ({ local: "The AUR couldn't be asked: " + e.message }));
      },
    });
  },
});
