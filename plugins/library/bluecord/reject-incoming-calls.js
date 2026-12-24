typeof fushicho === "object" && fushicho.plugins.register({
  id: "bluecord-reject-incoming-calls",
  name: "Reject incoming calls",
  description: "Rejects every call as soon as it comes in.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "bluecord", plugin: "Reject Incoming Calls", by: ["Blue"], differs: "It works while Discord runs; a call that arrives as a notification while Discord is closed still shows." },
  start(api) {
    const d = api.discord;
    const rejected = new Map();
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
    function nameOf(channelId) {
      const channel = d.channel(channelId) || {};
      return channel.name || (channel.recipients || []).map((id) => d.nameOf(d.user(id))).join(", ") || "someone";
    }
    d.intercept(["CALL_CREATE", "CALL_UPDATE"], (event) => {
      const id = event.channelId;
      const rings = silence(event);
      // A new call, or a ring after one that ended, is rejected at once. More news of the same ring isn't answered again.
      if (!rings || event.type === "CALL_CREATE") rejected.delete(id);
      if (!rings || Date.now() - (rejected.get(id) || 0) < 30000) return;
      rejected.set(id, Date.now());
      d.later(0, () => {
        const calls = d.props("call", "ring", "stopRinging");
        if (calls) calls.stopRinging(id);
        api.ui.toast("Rejected a call from " + nameOf(id));
      });
    });
  },
});
