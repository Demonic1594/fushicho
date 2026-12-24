// Plugins have no text field of their own in Discord's menus, so the message
// is picked in its long-press menu and the word is typed as /spell.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-spell-with-reactions",
  name: "Spell with reactions",
  description: "/spell puts a word on a message, letter by letter, as reactions.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Spell With Reactions", by: ["adrian"], differs: "Pick the message in its menu and type the word with /spell; there is no preview. Without a pick it takes the newest message." },
  start(api) {
    const d = api.discord;
    const MOST = 20; // different reactions Discord allows on one message
    const PAUSE_MS = 400;
    const ALIKE = { a: "🅰️", b: "🅱️", c: "©️", h: "♓", i: "ℹ️", m: "Ⓜ️", o: "⭕ 🅾️", p: "🅿️", r: "®️", s: "💲", t: "✝️", x: "❌ ✖️", z: "💤", "!": "❗ ❕", "?": "❓ ❔" };
    let picked = null;
    const choices = (c) => (c >= "a" && c <= "z" ? [String.fromCodePoint(0x1F1E6 + c.charCodeAt(0) - 97)] : c >= "0" && c <= "9" ? [c + "\uFE0F\u20E3"] : []).concat(ALIKE[c] ? ALIKE[c].split(" ") : []);
    const wait = (ms) => new Promise((resolve) => d.later(ms, resolve));

    d.addMessageAction({
      label: "Spell a word on this", icon: "ReactionIcon",
      run(m) {
        picked = { channelId: m.channel_id, id: m.id };
        api.ui.toast("Now type /spell and your word");
      },
    });
    d.addCommand({
      name: "spell", description: "Put a word on a message as reactions",
      options: [{ name: "word", description: "Letters, numbers, ! and ?", required: true }],
      run(args, at) {
        const store = d.store("MessageStore");
        const list = store && store.getMessages(at.channelId);
        const loaded = list && list.hasMoreAfter ? [] : d.loaded(at.channelId); // scrolled up: the last one here isn't the newest
        const target = picked && picked.channelId === at.channelId ? d.message(picked.channelId, picked.id) : loaded[loaded.length - 1];
        if (!target) return { local: "Pick a message first: long-press it, then \"Spell a word on this\"." };
        const used = (target.reactions || []).map((r) => r.emoji && r.emoji.name);
        const missing = [];
        const emoji = [];
        Array.from(String(args.word).toLowerCase()).filter((c) => c.trim()).forEach((c) => {
          const next = choices(c).filter((e) => used.indexOf(e) === -1)[0];
          if (!next) return void missing.push(c);
          used.push(next);
          emoji.push(next);
        });
        if (missing.length) return { local: "There is no reaction left that looks like " + missing.join(", ") + "." };
        if (used.length > MOST) return { local: "Too long: a message takes " + MOST + " different reactions." };
        const reactions = d.props("addReaction", "removeReaction");
        if (!reactions) return { local: "Can't do that: Discord's reactions were not found in this version." };
        picked = null;
        return emoji.reduce((before, name) => before.then(() => reactions.addReaction(target.channel_id, target.id, { id: null, name: name })).then(() => wait(PAUSE_MS)), Promise.resolve())
          .then(() => undefined);
      },
    });
  },
});
