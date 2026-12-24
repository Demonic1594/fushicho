typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-link-unshortener",
  name: "Link unshortener",
  description: "Shows where a bit.ly or other short link leads before you open it.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Link Unshortener", by: ["adrian"], differs: "A row in the message's menu instead of the link's, and the sites on the way are asked, so they see that someone looked." },
  start(api) {
    const d = api.discord;
    const MOST = 5;
    const SHORT = new Set(("bit.ly bitly.com t.co tinyurl.com goo.gl ow.ly is.gd v.gd buff.ly rebrand.ly cutt.ly shorturl.at rb.gy t.ly tiny.cc lnkd.in dlvr.it s.id shorte.st adf.ly " +
      "trib.al amzn.to a.co spoti.fi qr.ae clck.ru surl.li youtu.be redd.it").split(" "));
    function shortLinks(text) {
      const links = ((text || "").match(/https?:\/\/[^\s<>)\]]+/g) || []).map((l) => l.replace(/[.,:;"'!?*~|]+$/, "")); // without the full stop after it
      return Array.from(new Set(links)).filter((l) => SHORT.has(l.split("/")[2].toLowerCase().replace(/^www\./, ""))).slice(0, MOST);
    }
    d.addMessageAction({
      label: "Unshorten link", icon: "LinkIcon", show: (m) => shortLinks(m.content).length > 0,
      run(m) {
        const links = shortLinks(m.content);
        return Promise.all(links.map((l) => d.finalUrl(l).then((url) => ({ url: url }), (e) => ({ error: e.message })))).then((ends) => {
          const known = ends.map((e) => e.url).filter(Boolean);
          return d.confirm({ title: "Where it leads", body: links.map((l, i) => l + "\n→ " + (ends[i].url || "can't tell: " + ends[i].error)).join("\n\n"), confirm: known.length ? "Copy" : "OK", cancel: "Close" })
            .then((yes) => { if (yes && known.length) d.copy(known.join("\n")); });
        });
      },
    });
  },
});
