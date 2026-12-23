typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-streamer-mode-on-stream",
  name: "Streamer mode on stream",
  description: "Turns streamer mode on while you share your screen.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "StreamerModeOnStream", by: ["IcedMarina"] },
  start(api) {
    const d = api.discord;
    const set = (on) => (event) => {
      const me = d.me();
      if (!me || String(event.streamKey).split(":").pop() !== me.id) return;
      d.later(0, () => d.dispatch({ type: "STREAMER_MODE_UPDATE", key: "enabled", value: on })); // not inside another event
    };
    d.on("STREAM_CREATE", set(true));
    d.on("STREAM_DELETE", set(false));
  },
});
