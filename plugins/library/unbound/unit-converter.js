typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-unit-converter",
  name: "Unit converter",
  description: "Adds the other unit to lengths, weights, speeds and temperatures: 5 ft (≈ 1.52 m).",
  version: "1.1.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Unit Converter", by: ["sadan", "adrian"] },
  settings: {
    items: [
      { type: "select", key: "to", title: "Convert", default: "auto", options: [
        { label: "To your region's units", value: "auto", description: "ft, lb and °F in the USA, Liberia and Myanmar, m, kg and °C elsewhere" },
        { label: "To metric", value: "metric", description: "ft, lb and °F get m, kg and °C" }, { label: "To imperial", value: "imperial", description: "m, kg and °C get ft, lb and °F" }, { label: "Both ways", value: "both" },
      ] },
    ],
  },
  start(api) {
    const d = api.discord;
    // name: [what it measures, "m"etric or "i"mperial, how many of the base unit (m, kg, l, km/h, °C)]
    const UNITS = {
      mm: ["length", "m", 0.001], cm: ["length", "m", 0.01], m: ["length", "m", 1], km: ["length", "m", 1000],
      in: ["length", "i", 0.0254], ft: ["length", "i", 0.3048], yd: ["length", "i", 0.9144], mi: ["length", "i", 1609.344],
      g: ["mass", "m", 0.001], kg: ["mass", "m", 1], oz: ["mass", "i", 0.028349523125], lb: ["mass", "i", 0.45359237],
      ml: ["volume", "m", 0.001], l: ["volume", "m", 1], floz: ["volume", "i", 0.0295735295625], gal: ["volume", "i", 3.785411784],
      kmh: ["speed", "m", 1], mph: ["speed", "i", 1.609344], c: ["heat", "m", 1], f: ["heat", "i", 1],
    };
    const NAMES = new Map();
    ("mm millimeter millimeters millimetre millimetres|cm centimeter centimeters centimetre centimetres|m meter meters metre metres|km kilometer kilometers kilometre kilometres|" +
      "in inch inches|ft foot feet|yd yds yard yards|mi mile miles|g gram grams|kg kgs kilo kilos kilogram kilograms|oz ounce ounces|lb lbs pound pounds|" +
      "ml milliliter milliliters millilitre millilitres|l liter liters litre litres|floz fl.oz|gal gallon gallons|kmh km/h kph|mph|c °c celsius|f °f fahrenheit")
      .split("|").forEach((line) => line.split(" ").forEach((name, i, names) => NAMES.set(name, names[0])));
    // 5'11" or 5 ft 11 in, else a number and a word.
    const MEASURE = new RegExp("(?<![\\w.,:$/`'\"-])(?:" + [
      "(\\d{1,2})(?:'\\s?|\\s?(?:ft|foot|feet)\\s?)(\\d{1,2}(?:\\.\\d{1,2})?)(?:\"|''|\\s?(?:in|inch|inches)\\b)",
      "(-?\\d{1,12}(?:[.,]\\d{1,12})*)(\\s?)(fl\\.?\\s?oz|km\\/h|°\\s?[cf]|[a-z]{1,11})(?![\\w/²³#]|\\+\\+|['\u2019]\\w)",
    ].join("|") + ")", "gi");

    // A letter that is also a word or a size counts only where it is clearly a unit.
    function unitOf(word, space) {
      const name = NAMES.get(word.toLowerCase().replace(/\s/g, ""));
      if ((word.toLowerCase() === "in" || word.toLowerCase() === "l") && space) return undefined;
      if (word === "M" || word === "G" || (word === "m" && !space) || word === "c" || word === "f") return undefined;
      return name;
    }
    const number = (text) => Number(/^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(text) ? text.replace(/,/g, "") : text.replace(",", "."));
    const round = (n) => String(Number(n && Math.abs(n) < 0.1 ? n.toPrecision(2) : n.toFixed(Math.abs(n) >= 100 ? 0 : Math.abs(n) >= 10 ? 1 : 2)));
    function other(kind, system, base) { // the value in the other system, in a unit of a fitting size
      const size = Math.abs(base);
      const pick = (unit, label) => round(base / UNITS[unit][2]) + " " + (label || unit);
      if (kind === "heat") return system === "m" ? round(base * 9 / 5 + 32) + " °F" : round(base) + " °C";
      if (kind === "speed") return system === "m" ? pick("mph") : pick("kmh", "km/h");
      if (kind === "mass") return system === "m" ? (size < 0.4 ? pick("oz") : pick("lb")) : size < 0.4 ? pick("g") : pick("kg");
      if (kind === "volume") return system === "m" ? (size < 1 ? pick("floz", "fl oz") : pick("gal")) : size < 1 ? pick("ml") : pick("l");
      if (system === "m") return size < 0.3 ? pick("in") : size > 1000 ? pick("mi") : pick("ft");
      return size < 0.3 ? pick("cm") : size > 1000 ? pick("km") : pick("m");
    }
    let region = null; // by the phone's language: en-US
    function own() {
      if (region) return region;
      const locale = typeof Intl === "object" ? Intl.DateTimeFormat().resolvedOptions().locale : "";
      region = /[-_](?:US|LR|MM)\b/i.test(String(locale)) ? "imperial" : "metric";
      return region;
    }
    function wants(system) {
      const set = api.settings.get("to");
      const to = set === "auto" ? own() : set;
      return to === "both" || (to === "metric") === (system === "i");
    }
    const convert = (text) => text.replace(MEASURE, (all, feet, inches, value, space, word) => {
      const unit = UNITS[feet ? "ft" : unitOf(word, space)];
      const n = feet ? Number(feet) + inches / 12 : number(value);
      if (!unit || isNaN(n) || !wants(unit[1])) return all;
      return all + " (≈ " + other(unit[0], unit[1], unit === UNITS.f ? (n - 32) * 5 / 9 : n * unit[2]) + ")";
    });
    d.onRow((row) => { row.content = d.editText(row.content, convert); });
  },
});
