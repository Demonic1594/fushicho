typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-discord-status",
  name: "Discord status",
  description: "Tells you when Discord itself has an outage.",
  version: "1.0.2",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Discord Status", by: ["adrian"], differs: "The note has no button to the details; /discordstatus gives the link." },
  settings: {
    items: [
      { type: "switch", key: "minor", title: "Small problems too", default: false },
      { type: "info", text: "Asks discordstatus.com, Discord's own status page, every five minutes." },
    ],
  },
  start(api) {
    const d = api.discord;
    const EVERY = 5 * 60000;
    const incidents = () => d.fetchJson("https://discordstatus.com/api/v2/summary.json").then((page) => {
      if (!page || !Array.isArray(page.incidents)) throw new Error("its answer can't be read");
      return page.incidents.filter((i) => i && typeof i.id === "string" && typeof i.name === "string");
    });
    function look() {
      incidents().then((now) => {
        const told = api.storage.get("told") || [];
        const fresh = now.filter((i) => told.indexOf(i.id) === -1 && (api.settings.get("minor") || (i.impact !== "minor" && i.impact !== "none")));
        fresh.forEach((i) => api.ui.toast("Discord has a problem: " + i.name));
        if (fresh.length) api.storage.set("told", told.concat(fresh.map((i) => i.id)).slice(-20));
      }, () => undefined); // no connection is no news
    }
    d.later(1000, look);
    d.every(EVERY, look);
    d.addCommand({
      name: "discordstatus", description: "Is Discord down?",
      run: () => incidents().then((now) => ({ local: now.map((i) => "**" + i.name + "** (" + (i.impact || "unknown") + ")" + (i.shortlink ? "\n<" + i.shortlink + ">" : "")).join("\n") || "Discord reports no known problems." }), (e) => ({ local: "Can't ask Discord's status page: " + e.message })),
    });
  },
});
