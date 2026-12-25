typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-ignore-calls",
  name: "Ignore calls",
  description: "Calls from people or groups you pick don't ring, for now or for good.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "IgnoreCalls", by: ["TheArmagan", "thororen"], differs: "In the menu of a message in that chat. \"For now\" lasts until Discord restarts. A call that comes in while Discord is closed still rings: Android shows it." },
  settings: {
    items: [{ type: "text", key: "always", title: "Always ignored", description: "IDs of direct messages and groups; a message's menu adds and removes them", default: "" }],
  },
  start(api) {
    const d = api.discord;
    const forNow = new Set();
    const always = () => d.ids(api.settings.get("always"));
    const ignored = (id) => forNow.has(id) || always().indexOf(id) !== -1;
    // Discord rings while the user's own ID is in one of these.
    d.intercept(["CALL_CREATE", "CALL_UPDATE"], (event) => {
      const me = (d.me() || {}).id;
      if (!ignored(event.channelId)) return;
      if (Array.isArray(event.ringing)) event.ringing = event.ringing.filter((id) => id !== me);
      if (Array.isArray(event.ongoingRings)) event.ongoingRings = event.ongoingRings.filter((id) => id !== me);
      else if (event.ongoingRings) {
        event.ongoingRings = Object.assign({}, event.ongoingRings);
        delete event.ongoingRings[me];
      }
    });
    const direct = (m) => { const c = d.channel(m.channel_id); return !!c && !c.guild_id; };
    const row = (label, show, run) => d.addMessageAction({ label: label, icon: "PhoneCallIcon", show: (m) => direct(m) && show(m.channel_id), run: (m) => run(m.channel_id) });
    row("Ignore calls for now", (id) => !ignored(id), (id) => { forNow.add(id); api.ui.toast("Calls here don't ring until Discord restarts"); });
    row("Always ignore calls", (id) => !ignored(id), (id) => { api.settings.set("always", always().concat(id).join(", ")); api.ui.toast("Calls here don't ring any more"); });
    row("Stop ignoring calls", ignored, (id) => {
      forNow.delete(id);
      api.settings.set("always", always().filter((x) => x !== id).join(", "));
      api.ui.toast("Calls here ring again");
    });
  },
});
