typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-hop-on",
  name: "Hop on",
  description: "Opens a link of yours when someone in the open chat says the words you set.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "HopOn", by: ["ImLvna"], differs: "Opens web links, which start the app that handles them, not the address of a launcher. At most once in 30 seconds." },
  settings: {
    items: [
      { type: "text", key: "regex", title: "Words", description: "A regular expression; capitals don't matter", default: "hop on (?:fortnite|fn)" },
      { type: "text", key: "url", title: "Link", default: "https://www.fortnite.com/" },
    ],
  },
  start(api) {
    const d = api.discord;
    const REST_MS = 30000;
    let last = -Infinity;
    d.on("MESSAGE_CREATE", (event) => {
      const m = event.message;
      const relations = d.store("RelationshipStore");
      if (event.optimistic || !m || !m.content || !m.author || m.state === "SENDING" || m.channel_id !== d.channelId()) return;
      if (Date.now() - last < REST_MS || (relations && relations.isBlocked(m.author.id))) return;
      if (!new RegExp(api.settings.get("regex"), "i").test(m.content)) return;
      last = Date.now();
      d.openUrl(String(api.settings.get("url")).trim());
    });
  },
});
