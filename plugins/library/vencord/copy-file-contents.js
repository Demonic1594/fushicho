typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-copy-file-contents",
  name: "Copy file contents",
  description: "Copies what is in a text file of a message.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "CopyFileContents", by: ["Obsidian", "Nuckyz"], differs: "In the message's menu instead of on the file. Files up to 500 KB." },
  start(api) {
    const d = api.discord;
    const LARGEST = 500 * 1024;
    const NAME = /\.(txt|md|log|json|js|jsx|ts|tsx|css|html?|xml|ya?ml|toml|ini|cfg|conf|csv|py|rb|go|rs|java|kt|c|h|cpp|cs|php|sh|bat|ps1|lua|sql|diff|patch)$/i;
    const file = (m) => (m.attachments || []).filter((a) => (/^(text\/|application\/(json|javascript|xml))/.test(a.content_type || "") || NAME.test(a.filename || "")) && a.size <= LARGEST)[0];
    d.addMessageAction({ label: "Copy file contents", icon: "CopyIcon", show: (m) => !!file(m), run: (m) => d.fetchText(file(m).url, { limit: LARGEST }).then((text) => d.copy(text)) });
  },
});
