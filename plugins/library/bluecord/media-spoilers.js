// Discord asks for the cover when the upload's `spoiler` is set. Versions without it go by a name that starts with SPOILER_.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "bluecord-media-spoilers",
  name: "Media spoilers",
  description: "Pictures and videos you send are spoilers.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "bluecord", plugin: "Media Spoilers", by: ["Blue"] },
  start(api) {
    const isMedia = (u) => /^(image|video)\//.test(u.mimeType || "") || /\.(png|jpe?g|webp|gif|avif|heic|mp4|mov|webm|mkv)$/i.test(u.filename);
    api.discord.onUpload((upload) => {
      if (typeof upload.filename !== "string" || !isMedia(upload)) return;
      if ("spoiler" in upload) upload.spoiler = true;
      else if (upload.filename.indexOf("SPOILER_") !== 0) upload.filename = "SPOILER_" + upload.filename;
    });
  },
});
