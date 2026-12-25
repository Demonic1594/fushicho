typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-google-that",
  name: "Google that",
  description: "/googlethat sends a link to a web search.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "GoogleThat", by: ["Samwich", "KrystalSkull"] },
  settings: {
    items: [
      { type: "select", key: "engine", title: "Search engine", options: ["Google", "Bing", "Yahoo", "DuckDuckGo", "Baidu", "Yandex", "Ecosia", "Ask", "AOL", "Let me Google that for you"], default: "Google" },
      { type: "text", key: "custom", title: "Another search engine", description: "Its address up to where the search words go. Used instead of the one above", default: "", placeholder: "https://example.com/?q=" },
      { type: "switch", key: "hyperlink", title: "Show the search words as the link", default: false },
      { type: "switch", key: "embed", title: "With a preview", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    const ENGINES = {
      Google: "https://www.google.com/search?q=", Bing: "https://www.bing.com/search?q=", Yahoo: "https://search.yahoo.com/search?p=", DuckDuckGo: "https://duckduckgo.com/?q=", Baidu: "https://www.baidu.com/s?wd=",
      Yandex: "https://yandex.com/search/?text=", Ecosia: "https://www.ecosia.org/search?q=", Ask: "https://www.ask.com/web?q=", AOL: "https://search.aol.com/aol/search?q=", "Let me Google that for you": "https://letmegooglethat.com/?q=",
    };
    d.addCommand({
      name: "googlethat", description: "Send a link to a web search",
      options: [{ name: "input", description: "What to search for", required: true }],
      run(args) {
        const url = (String(api.settings.get("custom")).trim() || ENGINES[api.settings.get("engine")]) + encodeURIComponent(args.input);
        const link = api.settings.get("embed") ? url : "<" + url + ">";
        return api.settings.get("hyperlink") ? "[" + args.input + "](" + link + ")" : link;
      },
    });
  },
});
