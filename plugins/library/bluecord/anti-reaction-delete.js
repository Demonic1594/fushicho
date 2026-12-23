typeof fushicho === "object" && fushicho.plugins.register({
  id: "bluecord-anti-reaction-delete",
  name: "Anti reaction delete",
  description: "Reactions that others take away stay visible.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "bluecord", plugin: "Anti Reaction Delete", by: ["Blue"] },
  start(api) {
    const d = api.discord;
    d.intercept(["MESSAGE_REACTION_REMOVE"], (event) => event.userId === (d.me() || {}).id);
  },
});
