// Two rows in a message's long-press menu.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-view-raw",
  name: "View raw",
  description: "Shows a message as it was typed, markdown and all, and copies its raw data.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "ViewRaw", by: ["KingFish", "Ven", "rad", "ImLvna"], differs: "Works on messages only, not on servers, roles or profiles." },
  start(api) {
    const d = api.discord;
    // The data of a message, sorted, without fields that are nobody else's business.
    function clean(value) {
      if (Array.isArray(value)) return value.map(clean);
      if (value === null || typeof value !== "object") return value;
      const out = {};
      Object.keys(value).sort().forEach((key) => { if (key !== "email" && key !== "phone") out[key] = clean(value[key]); });
      return out;
    }
    d.addMessageAction({
      label: "View raw text", icon: "FileIcon", show: (message) => !!message.content,
      run(message) {
        return d.confirm({ title: "Raw text", body: message.content, confirm: "Copy", cancel: "Close" }).then((yes) => { if (yes) d.copy(message.content); });
      },
    });
    d.addMessageAction({
      label: "Copy raw data", icon: "CopyIcon",
      run(message) { d.copy(JSON.stringify(clean(JSON.parse(JSON.stringify(message))), null, 2)); },
    });
  },
});
