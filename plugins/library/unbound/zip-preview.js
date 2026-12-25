typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-zip-preview",
  name: "Zip preview",
  description: "Lists the files in zip archives people send, without downloading the archive.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Zip Preview", by: ["justjxke", "adrian"], differs: "Loads only the list at the end of the archive, not all of it." },
  start(api) {
    const d = api.discord;
    const MOST_BYTES = 25 * 1024 * 1024;
    const FIRST_BYTES = 70 * 1024; // the end record with the longest comment, and a list of the usual length
    const MOST_LINES = 300;
    const END = 0x06054b50;
    const ENTRY = 0x02014b50;
    const isZip = (a) => /\.(?:zip|jar|apk|ipa|xpi|docx|xlsx|pptx|epub)$/i.test(a.filename || "") || (a.content_type || "") === "application/zip";
    const zips = (m) => (m.attachments || []).filter((a) => a.url && isZip(a) && (a.size || 0) <= MOST_BYTES);

    function load(url, bytes) {
      return fetch(url, { headers: { Range: "bytes=-" + bytes } }).then((r) => {
        if (r.status !== 206 && r.status !== 200) throw new Error("the answer was " + r.status);
        return r.arrayBuffer();
      }).then((buffer) => new DataView(buffer));
    }
    function nameAt(view, at, length) {
      let hex = "";
      for (let i = 0; i < length; i++) hex += "%" + ("0" + view.getUint8(at + i).toString(16)).slice(-2);
      try {
        return decodeURIComponent(hex); // UTF-8
      } catch (_) {
        return hex.replace(/%(..)/g, (all, h) => String.fromCharCode(parseInt(h, 16)));
      }
    }
    /** The archive's files from its last bytes; a number when that many are needed, null when it is no zip. */
    function read(view) {
      let end = view.byteLength - 22;
      while (end >= 0 && view.getUint32(end, true) !== END) end--;
      if (end < 0) return null;
      const size = view.getUint32(end + 12, true);
      let at = end - size;
      if (at < 0) return size + view.byteLength - end;
      const files = [];
      for (let left = view.getUint16(end + 10, true); left > 0; left--) {
        if (at + 46 > end || view.getUint32(at, true) !== ENTRY) return null;
        const length = view.getUint16(at + 28, true);
        if (at + 46 + length > end) return null;
        const name = nameAt(view, at + 46, length);
        if (!/\/$/.test(name)) files.push({ name: name, size: view.getUint32(at + 24, true) });
        at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      }
      return files;
    }
    function list(a) {
      return load(a.url, FIRST_BYTES).then(read).then((v) => {
        if (typeof v !== "number") return v;
        if (v > MOST_BYTES) return null;
        return load(a.url, v).then(read).then((again) => (typeof again === "number" ? null : again));
      });
    }
    const rounded = (n) => Math.round(n * 10) / 10;
    const sizeOf = (n) => (n < 1024 ? n + " bytes" : n < 1048576 ? rounded(n / 1024) + " KB" : rounded(n / 1048576) + " MB");
    function show(a) {
      return list(a).then((files) => {
        if (!files) return api.ui.toast(a.filename + " isn't a zip archive that can be read");
        const root = files.length ? files[0].name.slice(0, files[0].name.indexOf("/") + 1) : "";
        const shared = root && files.every((f) => f.name.indexOf(root) === 0) ? root : "";
        const lines = files.slice(0, MOST_LINES).map((f) => f.name.slice(shared.length) + "  " + sizeOf(f.size));
        const body = (files.length === 1 ? "1 file" : files.length + " files") + (shared ? " in " + shared : "") + "\n\n" + lines.join("\n") + (files.length > MOST_LINES ? "\nand " + (files.length - MOST_LINES) + " more" : "");
        return d.confirm({ title: a.filename, body: body, confirm: "Copy list", cancel: "Close" }).then((yes) => { if (yes) d.copy(files.map((f) => f.name).join("\n")); });
      }, (e) => { api.ui.toast("The list could not be loaded: " + e.message); });
    }
    [0, 1, 2].forEach((i) => d.addMessageAction({ label: (m) => "Show files in " + zips(m)[i].filename, icon: "FolderIcon", show: (m) => zips(m).length > i, run: (m) => show(zips(m)[i]) }));
  },
});
