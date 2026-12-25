typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-game-activity-toggle",
  name: "Game activity toggle",
  description: "/gameactivity turns showing others what you play on or off.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "GameActivityToggle", by: ["Nuckyz", "RuukuLada"], differs: "A command instead of a button. Not for Spotify." },
  start(api) {
    const d = api.discord;
    d.addCommand({
      name: "gameactivity", description: "Show or hide what you play",
      run() {
        const setting = (d.props("ShowCurrentGame") || {}).ShowCurrentGame;
        if (!setting) return { local: "Can't do that: Discord's setting was not found in this version." };
        const on = !setting.getSetting();
        setting.updateSetting(on);
        return { local: on ? "Others see what you play again." : "Others no longer see what you play." };
      },
    });
  },
});
