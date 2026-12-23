typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-tone-indicators",
  name: "Tone indicators",
  description: "Writes out what /j, /srs and other tone tags mean.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Tone Indicators", by: ["justjxke", "adrian"], differs: "The meaning follows the tag as text instead of a pill you can tap." },
  settings: {
    items: [
      { type: "text", key: "custom", title: "Your own tags", description: "One per line, like rp=Roleplay", default: "", multiline: true },
    ],
  },
  start(api) {
    const d = api.discord;
    const TONES = new Map(("j joking|hj half joking|s sarcastic|sarc sarcastic|srs serious|nsrs not serious|lh light-hearted|g genuine|gen genuine|genq genuine question|gq genuine question|" +
      "rh rhetorical|rhet rhetorical|rq rhetorical question|pos positive|pc positive|neg negative|nc negative|neu neutral|nm not mad|nbh nobody here|nay not at you|ay at you|" +
      "nsx not sexual|sx sexual|t teasing|ref reference|lyr lyrics|ly lyrics|c copypasta|m metaphor|li literal|hyp hyperbole|f fake|th threat|cb clickbait|ij inside joke|" +
      "ot off topic|nf not forced|nsb not subtweeting|p platonic|r romantic|q quote|u upset|x exaggeration|info informative").split("|").map((t) => [t.slice(0, t.indexOf(" ")), t.slice(t.indexOf(" ") + 1)]));
    let read = null;
    let own = new Map();
    function meaning(tag) {
      const custom = api.settings.get("custom");
      if (custom !== read) {
        read = custom;
        own = new Map(String(custom).split("\n").filter((l) => l.indexOf("=") > 0).map((l) => [l.slice(0, l.indexOf("=")).trim().replace(/^\//, "").toLowerCase(), l.slice(l.indexOf("=") + 1).trim().toLowerCase()]));
      }
      return own.get(tag) || TONES.get(tag);
    }
    d.onRow((row, message) => {
      if (!message.content || message.content.indexOf("/") === -1) return;
      row.content = d.editText(row.content, (text) => text.replace(/(^|\s)\/([a-z]{1,8})(?=$|[\s.,!?;:)\]])/gi, (all, before, tag) => {
        const means = meaning(tag.toLowerCase());
        return means ? all + " (" + means + ")" : all;
      }));
    });
  },
});
