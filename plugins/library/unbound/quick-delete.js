typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-quick-delete",
  name: "Quick delete",
  description: "Deletes messages at once, without Discord asking whether you are sure.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Quick Delete", by: ["The Sun", "adrian"] },
  start(api) {
    const d = api.discord;
    /** The question's title in the language Discord is in. */
    function title() {
      const texts = d.props("intl", "t");
      const message = texts && texts.t && texts.t.xwMqD7;
      return (message && texts.intl.string(message)) || "Delete Message";
    }
    d.replace(["openLazy", "close", "show", "confirm"], "show", (args, original) => {
      const o = args[0];
      if (!o || typeof o.onConfirm !== "function" || o.title !== title()) return original(...args);
      return o.onConfirm();
    });
  },
});
