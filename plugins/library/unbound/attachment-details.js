typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-attachment-details",
  name: "Attachment details",
  description: "Shows a message's files with type, size, dimensions, length and alt text, and copies their links.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Attachment Details", by: ["adrian"], differs: "All files of a message in one window." },
  start(api) {
    const d = api.discord;
    const SPOILER = 8;
    function sizeOf(bytes) {
      const units = ["bytes", "KB", "MB", "GB"];
      let i = 0;
      while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
      return (i ? Math.round(bytes * 10) / 10 : bytes) + " " + units[i];
    }
    function lengthOf(seconds) {
      const s = Math.round(seconds);
      const pad = (n) => (n < 10 ? "0" : "") + n;
      return (s >= 3600 ? Math.floor(s / 3600) + ":" + pad(Math.floor(s / 60) % 60) : Math.floor(s / 60)) + ":" + pad(s % 60);
    }
    function describe(a) {
      const type = a.content_type || a.contentType;
      const length = a.duration_secs || a.durationSecs;
      return [
        a.title ? a.title + " (" + a.filename + ")" : a.filename,
        type && "Type: " + type,
        a.original_content_type && a.original_content_type !== type && "Sent as: " + a.original_content_type,
        typeof a.size === "number" && "Size: " + sizeOf(a.size),
        a.width && a.height && "Dimensions: " + a.width + " × " + a.height,
        length && "Length: " + lengthOf(length),
        a.description && "Alt text: " + a.description,
        (a.spoiler || (a.flags & SPOILER) || /^SPOILER_/.test(a.filename || "")) && "Spoiler",
      ].filter(Boolean).join("\n");
    }
    d.addMessageAction({
      label: "Attachment details", icon: "CircleInformationIcon", show: (m) => (m.attachments || []).length > 0,
      run: (m) => d.confirm({ title: "Attachment details", body: m.attachments.map(describe).join("\n\n"), confirm: m.attachments.length > 1 ? "Copy links" : "Copy link", cancel: "Close" })
        .then((yes) => { if (yes) d.copy(m.attachments.map((a) => a.url).join("\n")); }),
    });
  },
});
