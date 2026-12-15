// Live weather from the US National Weather Service (api.weather.gov). Free, no key.
// NWS asks every client to identify itself with a User-Agent that includes a contact.
const UA = `MileMarker/1.0 (${process.env.CONTACT_EMAIL || "contact not set"})`;
const BASE = "https://api.weather.gov";
const cache = new Map();

async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  try {
    const value = await fn();
    cache.set(key, { at: Date.now(), value });
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    return value;
  } catch (e) {
    if (hit) return hit.value; // serve stale data rather than nothing
    throw e;
  }
}

async function nws(url) {
  const r = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/geo+json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`NWS answered ${r.status}`);
  return r.json();
}

const SEV = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4 };
const cut = (s, n) => (s && s.length > n ? s.slice(0, n).trimEnd() + "…" : s || "");

export function trimAlert(f, withGeometry) {
  const p = f.properties || {};
  const a = {
    id: p.id || f.id,
    event: p.event || "Weather alert",
    severity: p.severity || "Unknown",
    headline: p.headline || "",
    area: cut(p.areaDesc, 300),
    onset: p.onset || p.effective || null,
    ends: p.ends || p.expires || null,
    description: cut(p.description, 1200),
    instruction: cut(p.instruction, 600),
  };
  if (withGeometry) a.geometry = f.geometry || null;
  return a;
}
const bySeverity = (a, b) => (SEV[a.severity] ?? 4) - (SEV[b.severity] ?? 4);

export async function alertsByState(state) {
  return cached("st:" + state, 3 * 60e3, async () => {
    const j = await nws(`${BASE}/alerts/active?area=${state}`);
    return (j.features || []).map((f) => trimAlert(f)).sort(bySeverity);
  });
}

export async function alertsByPoint(lat, lon) {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  return cached("pt:" + key, 3 * 60e3, async () => {
    const j = await nws(`${BASE}/alerts/active?point=${key}`);
    return (j.features || []).map((f) => trimAlert(f)).sort(bySeverity);
  });
}

function bboxOf(geom) {
  let s = 90, w = 180, n = -90, e = -180;
  const walk = (c) => {
    if (typeof c[0] === "number") {
      if (c[0] < w) w = c[0]; if (c[0] > e) e = c[0];
      if (c[1] < s) s = c[1]; if (c[1] > n) n = c[1];
    } else c.forEach(walk);
  };
  walk(geom.coordinates || []);
  return [s, w, n, e];
}

// Alerts that carry a drawn shape (storm-based warnings), for the map.
// Zone-wide alerts such as most winter storm warnings have no shape and show in the list instead.
export async function alertsInBox(s, w, n, e) {
  const all = await cached("national", 3 * 60e3, async () => {
    const j = await nws(`${BASE}/alerts/active?status=actual`);
    return (j.features || [])
      .filter((f) => f.geometry)
      .map((f) => ({ box: bboxOf(f.geometry), alert: trimAlert(f, true) }));
  });
  return all
    .filter(({ box }) => box[0] <= n && box[2] >= s && box[1] <= e && box[3] >= w)
    .map((x) => x.alert)
    .sort(bySeverity)
    .slice(0, 150);
}

export async function forecast(lat, lon) {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  return cached("fc:" + key, 20 * 60e3, async () => {
    const pt = await nws(`${BASE}/points/${key}`);
    const pp = pt.properties || {};
    const loc = pp.relativeLocation?.properties || {};
    const fc = await nws(pp.forecast);
    return {
      place: [loc.city, loc.state].filter(Boolean).join(", "),
      state: loc.state || "",
      periods: (fc.properties?.periods || []).slice(0, 6).map((p) => ({
        name: p.name,
        temp: p.temperature,
        unit: p.temperatureUnit,
        wind: [p.windSpeed, p.windDirection].filter(Boolean).join(" "),
        short: p.shortForecast,
        detail: p.detailedForecast,
      })),
    };
  });
}
