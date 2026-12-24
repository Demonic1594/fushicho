// Discord asks for the cover when the upload's `spoiler` is set. Versions without it go by a name that starts with SPOILER_.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "aliucord-auto-spoiler-attachments",
  name: "Auto spoiler attachments",
  description: "Every file you send is a spoiler.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "aliucord", plugin: "AutoSpoilerAttachments", by: ["RazerTexz"] },
  start(api) {
    api.discord.onUpload((upload) => {
      if ("spoiler" in upload) upload.spoiler = true;
      else if (typeof upload.filename === "string" && upload.filename.indexOf("SPOILER_") !== 0) upload.filename = "SPOILER_" + upload.filename;
    });
  },
});
