// Tags are kept in the plugin's storage; each is a slash command of its own.
// $word in a tag's text becomes an option of its command, $word(text) one with
// a default.
typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-custom-commands",
  name: "Custom commands",
  description: "Make your own slash commands that send a text you saved.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "CustomCommands", by: ["Ven", "Luna"], differs: "Create, list and delete are choices of /tags instead of sub-commands." },
  start(api) {
    const d = api.discord;
    const HOLES = /\$([a-z][\w-]{0,31})(?:\(([^()\n]*)\))?/gi;
    const commands = {};
    const tags = () => api.storage.get("tags") || {};

    function add(name, text) {
      const options = [];
      text.replace(HOLES, (whole, hole, standard) => {
        const option = hole.toLowerCase();
        if (option !== "ephemeral" && !options.some((o) => o.name === option)) options.push({ name: option, description: standard === undefined ? option : "Without it: " + (standard || "nothing"), required: standard === undefined });
        return "";
      });
      options.sort((a, b) => (b.required ? 1 : 0) - (a.required ? 1 : 0)); // Discord wants those first
      options.push({ name: "ephemeral", description: "Show it only to me", type: "switch" });
      commands[name] = d.addCommand({
        name: name, description: text.slice(0, 90), options: options,
        run(args) {
          const out = text.replace(HOLES, (whole, hole, standard) => {
            const value = args[hole.toLowerCase()];
            return value !== undefined ? String(value) : standard !== undefined ? standard : whole;
          }).replace(/\\n/g, "\n");
          return args.ephemeral ? { local: out } : out;
        },
      });
    }
    function drop(name) {
      if (commands[name]) commands[name]();
      delete commands[name];
    }
    function save(name, text) {
      const all = Object.assign({}, tags());
      if (text === null) delete all[name];
      else all[name] = text;
      api.storage.set("tags", all);
    }

    Object.keys(tags()).forEach((name) => add(name, tags()[name]));
    d.addCommand({
      name: "tags", description: "Your own commands",
      options: [
        { name: "action", description: "What to do", required: true, choices: ["create", "list", "delete"] },
        { name: "name", description: "The command's name" },
        { name: "message", description: "What it sends; $word asks for a word, $word(text) has a default, \\n is a new line" },
      ],
      run(args) {
        const name = String(args.name || "").toLowerCase();
        const all = tags();
        if (args.action === "list") {
          const names = Object.keys(all);
          return { local: names.length ? names.map((n) => "`/" + n + "`: " + all[n].slice(0, 72) + (all[n].length > 72 ? "…" : "")).join("\n") : "You have no tags yet. Make one with /tags create." };
        }
        if (args.action === "delete") {
          if (all[name] === undefined) return { local: "There is no tag called " + (name || "that") + "." };
          drop(name);
          save(name, null);
          return { local: "Deleted /" + name + "." };
        }
        if (!/^[a-z0-9_-]{1,32}$/.test(name) || name === "tags") return { local: "A tag's name is up to 32 letters, numbers, - and _." };
        if (!args.message) return { local: "Give the tag a message." };
        drop(name);
        save(name, args.message);
        add(name, args.message);
        return { local: "Saved. Use it as /" + name + "." };
      },
    });
  },
});
