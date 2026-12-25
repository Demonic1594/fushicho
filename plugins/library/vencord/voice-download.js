typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-voice-download",
  name: "Voice download",
  description: "Adds a download to voice messages.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "VoiceDownload", by: ["puv"], differs: "In the message's menu; opens the file in your browser, like the original." },
  start(api) {
    const d = api.discord;
    const voice = (m) => (m.attachments || []).filter((a) => a.waveform || /^voice-message\.ogg$/.test(a.filename || ""))[0];
    d.addMessageAction({ label: "Download voice message", icon: "DownloadIcon", show: (m) => !!voice(m), run: (m) => d.openUrl(voice(m).url) });
  },
});
