typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-streamer-mode-on-stream",
  name: "Streamer mode on stream",
  description: "Turns streamer mode on while you share your screen.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "StreamerModeOnStream", by: ["IcedMarina"] },
  start(api) {
    const d = api.discord;
    let turnedOn = false;
    this.undo = () => { if (turnedOn) d.dispatch({ type: "STREAMER_MODE_UPDATE", key: "enabled", value: false }); };
    const set = (on) => (event) => {
      const me = d.me();
      if (!me || String(event.streamKey).split(":").pop() !== me.id) return;
      turnedOn = on;
      d.later(0, () => d.dispatch({ type: "STREAMER_MODE_UPDATE", key: "enabled", value: on })); // not inside another event
    };
    d.on("STREAM_CREATE", set(true));
    d.on("STREAM_DELETE", set(false));
  },
  stop() {
    if (this.undo) this.undo();
    this.undo = null;
  },
});
