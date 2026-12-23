typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-always-trust",
  name: "Always trust",
  description: "Opens links and downloads files without asking whether you trust them.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "AlwaysTrust", by: ["zt", "Trwy"] },
  settings: {
    items: [
      { type: "switch", key: "links", title: "Links to unknown sites", default: true },
      { type: "switch", key: "files", title: "Files that could be dangerous", default: true },
      { type: "info", text: "The questions are there to stop scams. With them gone, look at where a link goes yourself." },
    ],
  },
  start(api) {
    const d = api.discord;
    d.replace("store:MaskedLinkStore", "isTrustedDomain", (args, original) => (api.settings.get("links") ? true : original(...args)));
    d.replace("path:modules/suspicious_downloads/SuspiciousDownloadUtils.tsx", "isSuspiciousDownload", (args, original) => (api.settings.get("files") ? null : original(...args)));
  },
});
