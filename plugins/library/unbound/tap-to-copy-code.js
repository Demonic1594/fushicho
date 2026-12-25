typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-tap-to-copy-code",
  name: "Tap to copy code",
  description: "Copies `code` in a message with one tap.",
  version: "1.0.0",
  api: 3,
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Tap To Copy Code", by: ["adrian"] },
  start(api) {
    const d = api.discord;
    const SHOWN = 40;
    d.onTap("code", (event) => {
      const code = String((event.node || {}).content || "");
      if (!code) return undefined;
      d.copy(code, "Copied " + (code.length > SHOWN ? code.slice(0, SHOWN - 1) + "…" : code));
      return false;
    }, true);
  },
});
