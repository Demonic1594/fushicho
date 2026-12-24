typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-aussie-speech",
  name: "Aussie speech",
  description: "Turns your messages into Aussie English.",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Aussie Speech", by: ["adrian"], differs: "Switched with /aussie or in the settings instead of with a button by the message box." },
  settings: {
    items: [
      { type: "switch", key: "on", title: "Change my messages", default: true },
      { type: "switch", key: "once", title: "Off again after one message", default: false },
    ],
  },
  start(api) {
    const d = api.discord;
    const WORDS = {
      "thank you": "cheers, legend", "thanks": "cheers", "i don't know": "dunno", "how are you": "how ya goin'", "good day": "g'day", "hello": "g'day", "hi": "g'day",
      "no problem": "no worries", "you're welcome": "no worries", "friend": "mate", "friends": "mates", "very": "bloody", "afternoon": "arvo", "breakfast": "brekkie", "barbecue": "barbie",
      "definitely": "defo", "mosquito": "mozzie", "mosquitoes": "mozzies", "sandwich": "sanga", "food": "tucker", "toilet": "dunny", "chicken": "chook", "football": "footy", "university": "uni", "gas station": "servo",
      "liquor store": "bottle-o", "sunglasses": "sunnies", "flip flops": "thongs", "swimsuit": "swimmers", "truck": "ute", "angry": "ropeable", "broken": "cactus", "tired": "stuffed", "amazing": "ripper", "awesome": "bonza",
      "crazy": "crackers", "cookie": "bikkie", "cookies": "bikkies", "candy": "lollies", "beer": "coldie", "really good": "ripper",
      "color": "colour", "colors": "colours", "favorite": "favourite", "favorites": "favourites", "center": "centre", "neighbor": "neighbour", "neighbors": "neighbours", "honor": "honour", "humor": "humour", "flavor": "flavour",
      "labor": "labour", "behavior": "behaviour", "gray": "grey", "mom": "mum", "organize": "organise", "realize": "realise", "recognize": "recognise", "apologize": "apologise", "traveling": "travelling", "liter": "litre", "theater": "theatre",
    };
    const LIMIT = 2000; // a message that fits isn't made too long to send
    const KEEP = /(https?:\/\/\S+|<[^<>\s]{1,100}>|:\w{2,32}:)/;
    const longest = Object.keys(WORDS).sort((a, b) => b.length - a.length).join("|").replace(/ /g, "\\s").replace(/'/g, "['\u2019]");
    const FIND = new RegExp("\\b(?:" + longest + ")\\b", "gi");
    function change(found, at, text) {
      const word = found.replace(/[\u2019]/g, "'");
      const next = WORDS[word.toLowerCase().replace(/\s/g, " ")] || found;
      if (word.length > 1 && word === word.toUpperCase() && word !== word.toLowerCase()) return next.toUpperCase();
      if (word.charAt(0) === "I" && /[^\s.!?]\s+$/.test(text.slice(0, at))) return next; // "I" has a capital in the middle of a sentence too
      return word.charAt(0) !== word.charAt(0).toLowerCase() ? next.charAt(0).toUpperCase() + next.slice(1) : next;
    }
    d.onSend((message) => {
      if (!api.settings.get("on") || !message.content) return;
      if (api.settings.get("once")) api.settings.set("on", false);
      const next = d.outsideCode(message.content, (text) => text.split(KEEP).map((part, i) => (i % 2 ? part : part.replace(FIND, change))).join(""));
      if (next.length <= LIMIT || message.content.length > LIMIT) message.content = next;
    });
    d.addCommand({
      name: "aussie", description: "Aussie English on or off",
      run() {
        const on = !api.settings.get("on");
        api.settings.set("on", on);
        return { local: on ? "G'day. Your messages are Aussie now." : "Your messages go out as you write them." };
      },
    });
  },
});
