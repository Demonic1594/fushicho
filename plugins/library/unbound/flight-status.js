typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-flight-status",
  name: "Flight status",
  description: "Shows where a flight in a message is now: height, speed, direction and plane.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Flight Status", by: ["adrian"], differs: "Up to three flights of a message in one window." },
  start(api) {
    const d = api.discord;
    const MOST = 3;
    const LEVEL = 300; // feet a minute
    // The two letters on tickets, and the three that planes report.
    const AIRLINES = {};
    ("AA AAL AC ACA AF AFR AI AIC AK AXM AM AMX AR ARG AS ASA AT RAM AV AVA AY FIN AZ ITY B6 JBU BA BAW BR EVA BT BTI CA CCA CI CAL CM CMP CX CPA CZ CSN DE CFG DL DAL DY NOZ EI EIN EK UAE ET ETH EW EWG EY ETD F9 FFT FI ICE FR RYR FZ FDB G4 AAY GA GIA HA HAL HU CHH IB IBE JL JAL JQ JST KE KAL KL KLM KQ KQA LA LAN LH DLH LO LOT LX SWR LY ELY MH MAS " +
      "MS MSR MU CES NH ANA NK NKS NZ ANZ OS AUA OZ AAR PC PGT PR PAL QF QFA QR QTR RJ RJA RO ROT S7 SBI SA SAA SK SAS SN BEL SQ SIA SU AFL SV SVA TG THA TK THY TP TAP U2 EZY UA UAL UX AEA VA VOZ VN HVN VS VIR VY VLG W6 WZZ WN SWA WS WJA XQ SXS").split(" ").forEach((code, i, all) => { if (i % 2) AIRLINES[all[i - 1]] = code; });
    const REPORTED = new Set(Object.keys(AIRLINES).map((k) => AIRLINES[k]));
    function flightsIn(text) {
      const found = {};
      const add = (sign, name) => { if (!found[sign]) found[sign] = { sign: sign, name: name }; };
      const bare = String(text || "").replace(/https?:\/\/\S+|<[^>\n]{1,100}>/g, " ");
      const ticket = /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b/g;
      const reported = /\b([A-Z]{3})(\d{1,4}[A-Z]{0,2})\b/g;
      let m;
      while ((m = ticket.exec(bare))) if (AIRLINES[m[1]]) add(AIRLINES[m[1]] + m[2], m[1] + m[2]);
      while ((m = reported.exec(bare))) if (REPORTED.has(m[1])) add(m[0], m[0]);
      return Object.keys(found).slice(0, MOST).map((k) => found[k]);
    }
    const thousands = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ",");
    function describe(planes) {
      const p = (planes || [])[0];
      if (!p) return "not in the air right now, or out of reach of the receivers";
      const plane = p.t ? "\n" + p.t + (p.r ? " (" + p.r + ")" : "") : "";
      if (typeof p.alt_baro !== "number") return "on the ground" + plane;
      const to = typeof p.track === "number" ? " to the " + ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(p.track / 45) % 8] : "";
      const rate = p.baro_rate || 0;
      return "in the air at " + thousands(Math.round(p.alt_baro / 100) * 100) + " ft, " + Math.round(p.gs || 0) + " kn" + to + (rate > LEVEL ? ", climbing" : rate < -LEVEL ? ", descending" : "") + plane;
    }
    d.addMessageAction({
      label: "Flight status", icon: "MapIcon", show: (m) => flightsIn(m.content).length > 0,
      run(m) {
        const flights = flightsIn(m.content);
        return Promise.all(flights.map((f) => d.fetchJson("https://api.adsb.lol/v2/callsign/" + f.sign).then((v) => f.name + ": " + describe(v.ac), (e) => f.name + ": could not be looked up (" + e.message + ")")))
          .then((lines) => d.confirm({ title: "Flight status", body: lines.join("\n\n"), confirm: "Open tracker", cancel: "Close" }))
          .then((yes) => { if (yes) d.openUrl("https://www.flightradar24.com/data/flights/" + flights[0].name.toLowerCase()); });
      },
    });
  },
});
