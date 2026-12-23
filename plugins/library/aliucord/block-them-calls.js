typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-block-them-calls",
  name: "Block them calls",
  description: "/blockcalls keeps the calls of a direct message or group from ringing.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "BlockThemCalls", by: ["RazerTexz"], differs: "A slash command instead of a row in the chat's menu, and it works in groups too." },
  start(api) {
    const d = api.discord;
    const blocked = () => api.storage.get("channels") || [];
    // Discord rings while the user's own ID is in the list.
    function silence(event) {
      const me = (d.me() || {}).id;
      const rings = (event.ringing || []).indexOf(me) !== -1 || !!(event.ongoingRings && event.ongoingRings[me]);
      if (!rings) return false;
      event.ringing = (event.ringing || []).filter((id) => id !== me);
      if (event.ongoingRings) {
        event.ongoingRings = Object.assign({}, event.ongoingRings);
        delete event.ongoingRings[me];
      }
      return true;
    }
    d.intercept(["CALL_CREATE", "CALL_UPDATE"], (event) => { if (blocked().indexOf(event.channelId) !== -1) silence(event); });
    d.addCommand({
      name: "blockcalls", description: "Calls here don't ring, or ring again",
      run(args, at) {
        if (at.channel && at.channel.guild_id) return { local: "Use this in a direct message or a group." };
        const block = blocked().indexOf(at.channelId) === -1;
        api.storage.set("channels", block ? blocked().concat(at.channelId) : blocked().filter((id) => id !== at.channelId));
        return { local: block ? "Calls here don't ring any more. You can still join them." : "Calls here ring again." };
      },
    });
  },
});
