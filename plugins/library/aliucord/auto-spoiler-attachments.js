// Discord shows a file as a spoiler when its name starts with SPOILER_.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-auto-spoiler-attachments",
  name: "Auto spoiler attachments",
  description: "Every file you send is a spoiler.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "AutoSpoilerAttachments", by: ["RazerTexz"] },
  start(api) {
    api.discord.onUpload((upload) => {
      if (typeof upload.filename === "string" && upload.filename.indexOf("SPOILER_") !== 0) upload.filename = "SPOILER_" + upload.filename;
    });
  },
});
