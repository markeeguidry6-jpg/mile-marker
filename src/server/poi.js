// Truck stops, rest areas, showers, repair shops and truck parking from OpenStreetMap,
// fetched through the Overpass API one 1-degree cell at a time and kept in the database for two weeks.
import { db } from "./db.js";
// Public Overpass servers are shared and sometimes refuse or drop requests, so try several in turn.
const SERVERS = (process.env.OVERPASS_URLS || "https://overpass-api.de/api/interpreter,https://overpass.kumi.systems/api/interpreter,https://overpass.private.coffee/api/interpreter").split(",").map((u) => u.trim()).filter(Boolean);
db.exec("CREATE TABLE IF NOT EXISTS poi_cells(key TEXT PRIMARY KEY, at INTEGER NOT NULL, items TEXT NOT NULL)");
const getCell = db.prepare("SELECT at, items FROM poi_cells WHERE key=?");
const putCell = db.prepare("INSERT INTO poi_cells(key,at,items) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET at=excluded.at, items=excluded.items");
const UA = `MileMarker/1.0 (${process.env.CONTACT_EMAIL || "contact not set"})`;
const cells = new Map();
const FRESH = 14 * 24 * 3600e3; // truck stops don't move often

function classify(t) {
  if (t.amenity === "fuel") return "truckstop";
  if (t.highway === "rest_area" || t.highway === "services") return "rest";
  if (t.amenity === "shower") return "shower";
  if (t.shop === "truck_repair") return "repair";
  if (t.amenity === "parking") return "parking";
  return null;
}

export function parseOverpass(json) {
  const out = [];
  for (const el of json.elements || []) {
    const t = el.tags || {};
    const kind = classify(t);
    const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
    if (!kind || lat == null || lon == null) continue;
    out.push({
      id: el.type[0] + el.id,
      kind,
      name: t.name || t.brand || t.operator || "",
      lat, lon,
      showers: t.shower === "yes" || t.showers === "yes",
      hours: t.opening_hours || "",
      phone: t.phone || t["contact:phone"] || "",
      site: /^https:\/\//.test(t.website || "") ? t.website : "",
    });
  }
  return out;
}

async function loadCell(lat, lon) {
  const box = `${lat},${lon},${lat + 1},${lon + 1}`;
  const q = `[out:json][timeout:25];(
    nwr["amenity"="fuel"]["hgv"="yes"](${box});
    nwr["highway"="rest_area"](${box});
    nwr["highway"="services"](${box});
    nwr["amenity"="shower"](${box});
    nwr["shop"="truck_repair"](${box});
    nwr["amenity"="parking"]["hgv"~"^(yes|designated)$"](${box});
  );out center tags 600;`;
  let last;
  for (const url of SERVERS) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" },
        body: "data=" + encodeURIComponent(q),
        signal: AbortSignal.timeout(30000),
      });
      if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
      return parseOverpass(await r.json());
    } catch (e) { last = e; }
  }
  throw last;
}

export async function poiInBox(s, w, n, e) {
  const out = [], seen = new Set();
  const jobs = [];
  for (let la = Math.floor(s); la <= Math.floor(n); la++)
    for (let lo = Math.floor(w); lo <= Math.floor(e); lo++) jobs.push([la, lo]);
  if (jobs.length > 9) throw new Error("Zoom in to see truck stops and rest areas.");
  for (const [la, lo] of jobs) {
    const key = la + "," + lo;
    let hit = cells.get(key);
    if (!hit) { const row = getCell.get(key); if (row) { hit = { at: row.at, items: JSON.parse(row.items) }; cells.set(key, hit); } }
    if (!hit || Date.now() - hit.at > FRESH) {
      try {
        hit = { at: Date.now(), items: await loadCell(la, lo) };
        cells.set(key, hit); putCell.run(key, hit.at, JSON.stringify(hit.items));
        if (cells.size > 800) cells.delete(cells.keys().next().value);
      } catch (err) {
        if (!hit) throw err; // an old copy beats nothing
      }
    }
    for (const p of hit.items)
      if (!seen.has(p.id) && p.lat >= s && p.lat <= n && p.lon >= w && p.lon <= e) { seen.add(p.id); out.push(p); }
  }
  return out;
}
