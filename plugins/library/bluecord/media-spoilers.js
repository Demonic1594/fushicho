// Discord shows a file as a spoiler when its name starts with SPOILER_.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "bluecord-media-spoilers",
  name: "Media spoilers",
  description: "Pictures and videos you send are spoilers.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "bluecord", plugin: "Media Spoilers", by: ["Blue"] },
  start(api) {
    const isMedia = (u) => /^(image|video)\//.test(u.mimeType || "") || /\.(png|jpe?g|webp|gif|avif|heic|mp4|mov|webm|mkv)$/i.test(u.filename);
    api.discord.onUpload((upload) => {
      if (typeof upload.filename === "string" && isMedia(upload) && upload.filename.indexOf("SPOILER_") !== 0) upload.filename = "SPOILER_" + upload.filename;
    });
  },
});
