typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-currency-conversions",
  name: "Currency conversions",
  description: "Shows prices in messages in your currency too, such as $25 (≈ €22.62).",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Currency Conversions", by: ["adrian"] },
  settings: {
    items: [
      { type: "select", key: "currency", title: "Your currency", description: "Automatic takes the one of your phone's region", options: ["Automatic"].concat("AUD BRL CAD CHF CNY CZK DKK EUR GBP HKD HUF IDR ILS INR ISK JPY KRW MXN MYR NOK NZD PHP PLN RON SAR SEK SGD THB TRY USD ZAR".split(" ")), default: "Automatic" },
      { type: "info", title: "Rates", description: "From frankfurter.dev, asked for twice a day at most. No part of a message is sent." },
    ],
  },
  start(api) {
    const d = api.discord;
    const CODES = "AUD BRL CAD CHF CNY CZK DKK EUR GBP HKD HUF IDR ILS INR ISK JPY KRW MXN MYR NOK NZD PHP PLN RON SAR SEK SGD THB TRY USD ZAR".split(" ");
    const SIGNS = { "$": "USD", "us$": "USD", "a$": "AUD", "au$": "AUD", "c$": "CAD", "ca$": "CAD", "nz$": "NZD", "hk$": "HKD", "s$": "SGD", "r$": "BRL", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR", "₩": "KRW", "₺": "TRY", "₱": "PHP", "₪": "ILS", "zł": "PLN", "kč": "CZK", "ft": "HUF" };
    const EURO = "AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK";
    const REGIONS = { AU: "AUD", BR: "BRL", CA: "CAD", CH: "CHF", LI: "CHF", CN: "CNY", CZ: "CZK", DK: "DKK", GB: "GBP", HK: "HKD", HU: "HUF", ID: "IDR", IL: "ILS", IN: "INR", IS: "ISK", JP: "JPY", KR: "KRW", MX: "MXN", MY: "MYR", NO: "NOK", NZ: "NZD", PH: "PHP", PL: "PLN", RO: "RON", SA: "SAR", SE: "SEK", SG: "SGD", TH: "THB", TR: "TRY", US: "USD", ZA: "ZAR" };
    const KEEP_MS = 12 * 3600000;
    const RETRY_MS = 10 * 60000;
    const NUMBER = "(\\d{1,3}(?:[.,]\\d{3}){1,4}(?:[.,]\\d{1,2})?|\\d{1,12}(?:[.,]\\d{1,2})?)([km])?";
    const PRICE = new RegExp("(^|[^\\w$€£¥.,])(?:(us\\$|au?\\$|ca?\\$|nz\\$|hk\\$|s\\$|r\\$|[$€£¥₹₩₺₱₪]|(?:" + CODES.join("|") + ")\\s?)" + NUMBER + "|" + NUMBER + "\\s?(€|zł|kč|ft|" + CODES.join("|") + "))(?![\\w$€£¥]|[.,]\\d)", "gi");
    const KEPT = /(https?:\/\/\S+|<[^>\n]{1,100}>)/;
    let rates = api.storage.get("rates");
    let asked = 0;
    function load() {
      const now = Date.now();
      if (now - asked < RETRY_MS || (rates && now - rates.at < KEEP_MS)) return;
      asked = now;
      d.fetchJson("https://api.frankfurter.dev/v2/rates?base=EUR&quotes=" + CODES.filter((c) => c !== "EUR").join(",")).then((list) => {
        const by = { EUR: 1 };
        list.forEach((r) => { if (r.base === "EUR" && CODES.indexOf(r.quote) !== -1 && r.rate > 0) by[r.quote] = r.rate; });
        const first = !rates;
        rates = { at: Date.now(), by: by };
        api.storage.set("rates", rates);
        if (first) d.redrawChat();
      }).then(undefined, (e) => api.log.warn("the rates could not be loaded:", e));
    }
    function mine() {
      const chosen = api.settings.get("currency");
      if (chosen !== "Automatic") return chosen;
      const locales = d.props("getSystemLocale", "intl");
      const region = (/[-_]([A-Z]{2})\b/.exec(String((locales && locales.getSystemLocale()) || "")) || [])[1];
      return REGIONS[region] || (EURO.indexOf(region) !== -1 && region ? "EUR" : "USD");
    }
    function amountOf(text) {
      const comma = text.lastIndexOf(",");
      const dot = text.lastIndexOf(".");
      if (comma === -1 && dot === -1) return Number(text);
      if (comma !== -1 && dot !== -1) return Number(comma > dot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, ""));
      const parts = text.split(comma === -1 ? "." : ",");
      return Number(parts.length > 2 || parts[1].length === 3 ? parts.join("") : parts.join("."));
    }
    function written(amount, code) {
      try {
        return new Intl.NumberFormat("en", { style: "currency", currency: code }).format(amount);
      } catch (_) {
        return amount.toFixed(2) + " " + code;
      }
    }
    function convert(text, to) {
      return text.replace(PRICE, (all, lead, before, n1, k1, n2, k2, after) => {
        const label = (before || after).trim().toLowerCase();
        const from = SIGNS[label] || label.toUpperCase();
        if (from === to || !rates.by[from] || !rates.by[to]) return all;
        const times = { k: 1000, m: 1000000 }[(k1 || k2 || "").toLowerCase()] || 1;
        return all + " (≈ " + written(amountOf(n1 || n2) * times / rates.by[from] * rates.by[to], to) + ")";
      });
    }
    d.beforeRow((data) => {
      const m = data.message;
      if (typeof m.content !== "string" || !/\d/.test(m.content)) return;
      load();
      if (!rates) return;
      const to = mine();
      const content = d.outsideCode(m.content, (part) => part.split(KEPT).map((p, i) => (i % 2 ? p : convert(p, to))).join(""));
      if (content !== m.content) data.message = Object.assign(Object.create(Object.getPrototypeOf(m)), m, { content: content });
    });
  },
});
