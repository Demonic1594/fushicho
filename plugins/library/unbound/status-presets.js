typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-status-presets",
  name: "Status presets",
  description: "/status keeps custom statuses to set again later.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Status Presets", by: ["i am me", "adrian"], differs: "A slash command instead of a list on Discord's \"Set your status\" screen." },
  start(api) {
    const d = api.discord;
    const saved = () => api.storage.get("presets") || [];
    const show = (p) => ((p.emojiName ? (p.emojiId && p.emojiId !== "0" ? "<:" + p.emojiName + ":" + p.emojiId + ">" : p.emojiName) + " " : "") + (p.text || "")).trim();
    d.addCommand({
      name: "status", description: "Your saved custom statuses",
      options: [
        { name: "action", description: "list, if left out", choices: ["list", "save", "set", "remove"] },
        { name: "number", description: "Which one, for set and remove", type: "number" },
      ],
      run(args) {
        const module = d.props("CustomStatusSetting");
        const setting = module && module.CustomStatusSetting;
        const list = saved();
        const at = Number(args.number) - 1;
        if (args.action === "save") {
          const now = setting && setting.getSetting();
          if (!now || !(now.text || now.emojiName)) return { local: "You have no custom status to save right now." };
          const preset = { text: now.text || "", emojiId: String(now.emojiId || "0"), emojiName: now.emojiName || "" };
          if (!list.some((p) => show(p) === show(preset))) api.storage.set("presets", list.concat(preset));
          return { local: "Saved: " + show(preset) };
        }
        if (args.action === "set" || args.action === "remove") {
          const preset = list[at];
          if (!preset) return { local: "There is no saved status number " + (args.number || "without one given") + "." };
          if (args.action === "remove") {
            api.storage.set("presets", list.filter((p) => p !== preset));
            return { local: "Removed: " + show(preset) };
          }
          if (!setting) return { local: "Can't do that: Discord's status setting was not found in this version." };
          setting.updateSetting({ text: preset.text, emojiId: preset.emojiId, emojiName: preset.emojiName, expiresAtMs: "0", createdAtMs: String(Date.now()) });
          return { local: "Your status is now: " + show(preset) };
        }
        return { local: list.length ? list.map((p, i) => (i + 1) + ". " + show(p)).join("\n") + "\nUse one with /status set." : "You have no saved statuses. /status save keeps the one you have now." };
      },
    });
  },
});
