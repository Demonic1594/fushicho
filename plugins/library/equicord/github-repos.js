typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-github-repos",
  name: "GitHub repos",
  description: "/githubrepos lists the projects of someone who linked GitHub to their profile.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "GitHubRepos", by: ["talhakf", "Panniku", "benjii"], differs: "A command instead of a card on the profile, and without the projects of their organisations." },
  settings: {
    items: [{ type: "switch", key: "forks", title: "Also copies of other people's projects", default: false }],
  },
  start(api) {
    const d = api.discord;
    const MOST = 8;
    const API = "https://api.github.com/";
    d.addCommand({
      name: "githubrepos", description: "Someone's projects on GitHub",
      options: [{ name: "user", description: "Who", type: "user", required: true }],
      run(args) {
        const name = d.nameOf(d.user(args.user));
        return d.http().get({ url: "/users/" + args.user + "/profile", query: { with_mutual_guilds: false } }).then((r) => {
          const account = ((r.body && r.body.connected_accounts) || []).filter((a) => a.type === "github")[0];
          if (!account) return { local: name + " has no GitHub account on their profile." };
          const list = "/repos?per_page=100&sort=updated";
          return d.fetchJson(API + "user/" + encodeURIComponent(account.id) + list).then((x) => x, () => d.fetchJson(API + "users/" + encodeURIComponent(account.name) + list)).then((repos) => {
            const own = repos.filter((x) => api.settings.get("forks") || !x.fork).sort((a, b) => b.stargazers_count - a.stargazers_count);
            if (!own.length) return { local: account.name + " has no public projects on GitHub." };
            return {
              local: "**" + account.name + "** on GitHub, " + own.length + (own.length === 1 ? " project" : " projects") + own.slice(0, MOST).map((x) => {
                const about = String(x.description || "").replace(/\s+/g, " ");
                return "\n[" + x.name + "](<" + x.html_url + ">) \u2605 " + x.stargazers_count + (x.language ? " \u00b7 " + x.language : "") + (about ? "\n-# " + (about.length > 100 ? about.slice(0, 100) + "\u2026" : about) : "");
              }).join("") + (own.length > MOST ? "\n<https://github.com/" + account.name + "?tab=repositories>" : ""),
            };
          }, () => ({ local: "GitHub didn't answer. Try again later." }));
        }, () => ({ local: "Couldn't read the profile of " + name + ". Try again later." }));
      },
    });
  },
});
