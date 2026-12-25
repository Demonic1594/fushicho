typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-map-previews",
  name: "Map previews",
  description: "Shows a small map under messages with coordinates or a link to a place on a map.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Map Previews", by: ["adrian"] },
  settings: { items: [{ type: "info", title: "Where the maps come from", description: "Your phone loads them from Yandex Maps, which sees the place and your IP address." }] },
  start(api) {
    const d = api.discord;
    const MOST = 2;
    const NUM = "(-?\\d{1,3}(?:\\.\\d{1,16})?)";
    const PAIR = NUM + "(?:,|%2C)(?:\\s|%20|\\+)?" + NUM;
    const HOSTS = /^https?:\/\/(?:(?:www\.|maps\.)?google\.[a-z.]{2,8}|maps\.apple\.com|(?:www\.)?openstreetmap\.org)(?=[/?#])/i;
    const AT = new RegExp("@" + PAIR + "(?:,(\\d{1,2}(?:\\.\\d{1,3})?)z)?");
    const QUERY = new RegExp("[?&](?:q|query|ll|sll|coordinate|center|destination)=" + PAIR);
    const ZOOM = /[?&](?:z|zoom)=(\d{1,2})/;
    const OSM = new RegExp("#map=(\\d{1,2})(?:\\.\\d{1,3})?/" + NUM + "/" + NUM);
    const MARKER = new RegExp("[?&]mlat=" + NUM + "&mlon=" + NUM);
    const LOOSE = /https?:\/\/[^\s<>()"']+|geo:(-?\d{1,3}(?:\.\d{1,16})?),(-?\d{1,3}(?:\.\d{1,16})?)|(^|[^\w.,-])(-?\d{1,3}\.\d{3,16}),\s?(-?\d{1,3}\.\d{3,16})(?![\w.]|,\d)/gi;
    function place(lat, lon, zoom) {
      const p = { lat: Number(lat), lon: Number(lon), zoom: Math.min(18, Math.max(1, Math.round(Number(zoom) || 15))) };
      return Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 ? p : null;
    }
    function fromLink(url) {
      if (!HOSTS.test(url)) return null;
      const zoom = (ZOOM.exec(url) || [])[1];
      const osm = OSM.exec(url);
      const m = MARKER.exec(url);
      if (m) return place(m[1], m[2], osm && osm[1]);
      if (osm) return place(osm[2], osm[3], osm[1]);
      const q = QUERY.exec(url);
      const at = AT.exec(url);
      return q ? place(q[1], q[2], zoom || (at && at[3])) : at ? place(at[1], at[2], at[3]) : null;
    }
    function placesIn(text) {
      const found = [];
      d.outsideCode(text, (part) => {
        let m;
        LOOSE.lastIndex = 0;
        while (found.length < MOST && (m = LOOSE.exec(part))) {
          const p = m[4] ? place(m[4], m[5]) : m[1] ? place(m[1], m[2]) : fromLink(m[0]);
          if (p && !found.some((f) => f.lat === p.lat && f.lon === p.lon)) found.push(p);
        }
        return part;
      });
      return found;
    }
    function card(p, id) {
      const point = p.lon + "," + p.lat;
      const url = "https://static-maps.yandex.ru/1.x/?ll=" + point + "&z=" + p.zoom + "&l=map&size=600,300&pt=" + point + ",pm2rdm&lang=en_US";
      return { id: "fushicho-map-" + id, type: "rich", fields: [], image: { url: url, proxyURL: url, width: 600, height: 300, srcIsAnimated: false, flags: 0 } };
    }
    d.beforeRow((data) => {
      const m = data.message;
      if (typeof m.content !== "string" || !/\d/.test(m.content)) return;
      const places = placesIn(m.content);
      if (places.length) data.message = Object.assign(Object.create(Object.getPrototypeOf(m)), m, { embeds: (m.embeds || []).concat(places.map((p, i) => card(p, m.id + "-" + i))) });
    });
  },
});
