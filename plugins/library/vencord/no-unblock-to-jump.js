typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-no-unblock-to-jump",
  name: "No unblock to jump",
  description: "Jump to messages of people you blocked without unblocking them first.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "NoUnblockToJump", by: ["Rini"] },
  start(api) {
    api.discord.replace("path:modules/messages/validateJumpWithAlert.tsx", "default", () => true);
  },
});
