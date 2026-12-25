typeof fushicho === "object" && fushicho.plugins.register({
  id: "equicord-custom-user-colors",
  name: "Custom user colors",
  description: "Gives a person's name the colour you choose.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "equicord", plugin: "CustomUserColors", by: ["mochienya"], differs: "Colours names in the chat, not in the lists of members and messages." },
  settings: {
    items: [{ type: "switch", key: "servers", title: "Also in servers", description: "Over the colour of their role", default: true }],
  },
  start(api) {
    const d = api.discord;
    const PICKER = "modules/color_picker/native/showCustomColorPickerActionSheet.tsx";
    const colors = () => api.settings.get("colors") || {};
    function set(id, hex) {
      const all = Object.assign({}, colors());
      if (hex) all[id] = hex;
      else delete all[id];
      api.settings.set("colors", all);
    }
    d.onRow((row, message) => {
      const hex = colors()[message.author.id];
      if (!hex) return;
      const channel = d.channel(message.channel_id);
      if (api.settings.get("servers") || !(channel && channel.guild_id)) d.colorName(row, hex);
    });
    d.addMessageAction({
      label: "Set name colour", icon: "PaintbrushThinIcon", show: (m) => !!m.author,
      run(m) {
        const picker = api.metro.findByPath(PICKER);
        const now = colors()[m.author.id];
        const show = picker && picker.default;
        if (typeof show !== "function") return api.ui.toast("Use /usercolor: Discord's colour picker was not found");
        return show({ color: now ? parseInt(now.slice(1), 16) : 0x5865f2, onSelect: (color) => set(m.author.id, "#" + (color & 0xffffff).toString(16).padStart(6, "0")) });
      },
    });
    d.addMessageAction({ label: "Remove name colour", icon: "TrashIcon", show: (m) => !!(m.author && colors()[m.author.id]), run: (m) => set(m.author.id, "") });
    d.addCommand({
      name: "usercolor", description: "Give someone's name a colour",
      options: [{ name: "user", description: "Who", type: "user", required: true }, { name: "color", description: "Like #ff8800. Left out, they get their own colour back" }],
      run(args) {
        const name = d.nameOf(d.user(args.user));
        const hex = /^#?([0-9a-f]{6})$/i.exec((args.color || "").trim());
        if (args.color && !hex) return { local: "Give the colour like #ff8800." };
        set(args.user, hex ? "#" + hex[1].toLowerCase() : "");
        return { local: hex ? name + " is #" + hex[1].toLowerCase() + " from now on." : name + " has their own colour again." };
      },
    });
  },
});
