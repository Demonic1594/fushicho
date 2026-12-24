typeof fushicho === "object" && fushicho.plugins.register({
  id: "bluecord-anti-reaction-delete",
  name: "Anti reaction delete",
  description: "Reactions that others take away stay visible.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "bluecord", plugin: "Anti Reaction Delete", by: ["Blue"] },
  start(api) {
    const d = api.discord;
    const MOST = 2000;
    // Reactions Discord still counts though they were taken away, by message:
    // when the same person adds one again, it must not count twice.
    const kept = new Map(); // message id -> map of "user emoji" -> the event that was kept back
    const nameOf = (event) => event.userId + " " + ((event.emoji || {}).id || (event.emoji || {}).name) + (event.burst ? " super" : "");
    d.intercept(["MESSAGE_REACTION_REMOVE"], (event) => {
      if (event.userId === (d.me() || {}).id) return true;
      if (!kept.has(event.messageId)) kept.set(event.messageId, new Map());
      kept.get(event.messageId).set(nameOf(event), event);
      if (kept.size > MOST) kept.delete(kept.keys().next().value);
      return false;
    });
    d.intercept(["MESSAGE_REACTION_ADD"], (event) => {
      const names = kept.get(event.messageId);
      return !(names && names.delete(nameOf(event)));
    });
    this.undo = () => { // turned off: Discord hears of them after all
      kept.forEach((events) => events.forEach((event) => d.dispatch(event)));
      kept.clear();
    };
    // From here on Discord's own count is the real one again.
    d.on("MESSAGE_REACTION_REMOVE_ALL", (event) => kept.delete(event.messageId));
    d.on("MESSAGE_REACTION_REMOVE_EMOJI", (event) => kept.delete(event.messageId));
    d.on("LOAD_MESSAGES_SUCCESS", (event) => (event.messages || []).forEach((m) => { if (m) kept.delete(m.id); }));
  },
  stop() {
    if (this.undo) this.undo();
    this.undo = null;
  },
});
