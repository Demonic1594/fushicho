// Discord uploads a file under CloudUpload's filename.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-anonymise-file-names",
  name: "Anonymise file names",
  description: "Files you send get a random name, so the real one tells nobody anything.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "AnonymiseFileNames", by: ["fawn"], differs: "On or off for all files; there is no button on each file. Only the name changes, not what is saved inside the file." },
  settings: {
    items: [
      { type: "switch", key: "on", title: "Change file names", default: true },
      { type: "select", key: "method", title: "New name", default: "random", options: [
        { label: "Random letters", value: "random" }, { label: "Always the same", value: "same" }, { label: "The time", value: "time" },
      ] },
      { type: "number", key: "length", title: "How many random letters", default: 7, min: 1, max: 64, step: 1 },
      { type: "text", key: "name", title: "The same name", default: "image", maxLength: 80 },
    ],
  },
  start(api) {
    const LETTERS = "0123456789bcdfghjklmnpqrstvwxyz"; // no vowels: no words by accident
    function newName() {
      const method = api.settings.get("method");
      if (method === "same") return api.settings.get("name") || "image";
      if (method === "time") return String(Date.now());
      let out = "";
      for (let i = 0; i < api.settings.get("length"); i++) out += LETTERS.charAt(Math.floor(Math.random() * LETTERS.length));
      return out;
    }
    api.discord.onUpload((upload) => {
      const name = upload.filename;
      if (!api.settings.get("on") || typeof name !== "string") return;
      const ending = /(\.tar)?\.[^.\s/]{1,16}$/.exec(name);
      upload.filename = (name.indexOf("SPOILER_") === 0 ? "SPOILER_" : "") + newName() + (ending ? ending[0] : "");
    });
  },
});
