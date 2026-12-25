typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-favorite-emoji-first",
  name: "Favorite emoji first",
  description: "Puts your favourite emojis first in the suggestions while you type.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "FavoriteEmojiFirst", by: ["Aria", "Ven"] },
  start(api) {
    const d = api.discord;
    const MANY = 500;
    const key = (e) => e.id || e.uniqueName || e.name;
    d.replace("store:EmojiStore", "searchWithoutFetchingLatest", (args, original) => {
      const o = args[0];
      if (!o || !("matchComparator" in o)) return original(args); // the emoji picker's own search
      const context = d.store("EmojiStore").getDisambiguatedEmojiContext((o.channel || {}).guild_id);
      const favorites = ((context && context.favoriteEmojisWithoutFetchingLatest) || []).map(key);
      if (!favorites.length) return original(args);
      const found = original([Object.assign({}, o, { count: MANY })].concat(args.slice(1)));
      const liked = (e) => favorites.indexOf(key(e)) !== -1;
      const list = found.unlocked || [];
      // As found, but the liked ones before the others.
      const first = list.filter(liked).sort((a, b) => favorites.indexOf(key(a)) - favorites.indexOf(key(b)));
      return Object.assign({}, found, { unlocked: first.concat(list.filter((e) => !liked(e))).slice(0, o.count || MANY), locked: (found.locked || []).slice(0, o.count || MANY) });
    });
  },
});
