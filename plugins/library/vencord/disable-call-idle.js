// Discord leaves a call you are alone in with a timer whose function is named
// "disconnect". That timer is never started.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-disable-call-idle",
  name: "Stay in idle calls",
  description: "Discord no longer hangs up a call after a few minutes alone in it.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "DisableCallIdle", by: ["Nuckyz"], differs: "Being moved to a server's AFK channel is decided by Discord's servers and still happens." },
  start(api) {
    api.metro.waitFor(api.metro.filters.byProps("Timeout"), (module) => {
      const proto = module.Timeout && module.Timeout.prototype;
      if (!proto || typeof proto.start !== "function") return api.log.warn("Discord's timers changed; calls may still end by themselves");
      api.patcher.instead(proto, "start", function (args, original) {
        const run = args[1];
        if (typeof run === "function" && run.name === "disconnect") return undefined;
        return original.apply(this, args);
      });
    });
  },
});
