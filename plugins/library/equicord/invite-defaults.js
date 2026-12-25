typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-invite-defaults",
  name: "Invite defaults",
  description: "New server invites expire when you say and can be used as often as you say.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "InviteDefaults", by: ["VillainsRule"] },
  settings: {
    items: [
      { type: "select", key: "age", title: "Expires after", options: [{ label: "30 minutes", value: 1800 }, { label: "1 hour", value: 3600 }, { label: "6 hours", value: 21600 }, { label: "12 hours", value: 43200 }, { label: "1 day", value: 86400 }, { label: "7 days", value: 604800 }, { label: "Never", value: 0 }], default: 0 },
      { type: "select", key: "uses", title: "Can be used", options: [{ label: "Without limit", value: 0 }, { label: "Once", value: 1 }].concat([5, 10, 25, 50, 100].map((n) => ({ label: n + " times", value: n }))), default: 0 },
      { type: "switch", key: "temporary", title: "Temporary members", description: "They leave when they go offline, unless they got a role", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    let chosen = false; // the user set something in the open sheet, so the next request is as they want it
    d.on("CREATE_INVITE_MODAL_UPDATE_SETTINGS", () => { chosen = true; });
    ["INIT", "OPEN", "RESET_SETTINGS", "CLOSE"].forEach((what) => d.on("CREATE_INVITE_MODAL_" + what, () => { chosen = false; }));
    d.onRequest(["post"], (request) => {
      const body = request.body;
      if (!/^\/channels\/\d+\/invites$/.test(request.url) || !body || body.max_age === undefined) return;
      const own = chosen;
      chosen = false;
      if (own || body.target_type) return; // an invite to a stream or an activity isn't one to a server
      request.body = Object.assign({}, body, { max_age: api.settings.get("age"), max_uses: api.settings.get("uses"), temporary: api.settings.get("temporary") });
    });
  },
});
