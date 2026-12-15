import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "./db.js";
import * as weather from "./weather.js";
import { poiInBox } from "./poi.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROD = process.env.NODE_ENV === "production";
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").toLowerCase();
const TILE_URL = process.env.TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTR = process.env.TILE_ATTRIBUTION || "&copy; OpenStreetMap contributors";
const tileSrc = (/^https:\/\/[^/]+/.exec(TILE_URL.replace("{s}", "*")) || ["https://tile.openstreetmap.org"])[0];

const STATES = new Set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));
const TAGS = new Set(["Road talk", "Question", "Equipment", "Parking", "Shout-out"]);
const ROOMS = new Set(["ch19", "rookie", "shop", "offduty"]);
const HAZARDS = new Set(["closed", "crash", "ice", "wind", "fog", "flood", "work", "debris", "scale", "parking", "other"]);
const CATS = new Set(["parts", "tow", "roadside", "shower", "lodging", "parking", "school"]);
const EXP = new Set(["0", "1", "5", "15"]);

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set({
    "Content-Security-Policy": `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: ${tileSrc}; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "geolocation=(self)",
  });
  if (PROD) res.set("Strict-Transport-Security", "max-age=31536000");
  next();
});
app.use(express.json({ limit: "20kb" }));

/* ---------- small helpers ---------- */
class Bad extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }
const wrap = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
const str = (v, max, name, required) => {
  const s = typeof v === "string" ? v.trim() : "";
  if (required && !s) throw new Bad(`${name} is required.`);
  if (s.length > max) throw new Bad(`${name} is too long (limit ${max} characters).`);
  return s;
};
const num = (v, lo, hi) => { const n = Number(v); return v !== null && v !== "" && v !== undefined && Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const hashPass = (pw) => { const salt = crypto.randomBytes(16); return salt.toString("hex") + ":" + crypto.scryptSync(pw, salt, 64).toString("hex"); };
const checkPass = (pw, stored) => { const [s, h] = stored.split(":"); const a = crypto.scryptSync(pw, Buffer.from(s, "hex"), 64), b = Buffer.from(h, "hex"); return a.length === b.length && crypto.timingSafeEqual(a, b); };

const buckets = new Map();
function limit(key, max, windowMs) {
  const now = Date.now(), b = buckets.get(key);
  if (!b || now > b.reset) { buckets.set(key, { n: 1, reset: now + windowMs }); return; }
  if (++b.n > max) throw new Bad("Slow down, driver. Try again in a few minutes.", 429);
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now > b.reset) buckets.delete(k); }, 60e3).unref();

/* ---------- sessions ---------- */
const COOKIE = "mm_s", SESSION_MS = 60 * 24 * 3600e3;
const q = {
  session: db.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?"),
  userByEmail: db.prepare("SELECT * FROM users WHERE email=?"),
  userById: db.prepare("SELECT * FROM users WHERE id=?"),
};
app.use((req, res, next) => {
  const m = /(?:^|;\s*)mm_s=([a-f0-9]{64})/.exec(req.headers.cookie || "");
  if (m) { const u = q.session.get(sha(m[1]), Date.now()); if (u && !u.banned) { req.user = u; req.token = m[1]; } }
  next();
});
function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)").run(sha(token), userId, Date.now() + SESSION_MS);
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: PROD, maxAge: SESSION_MS, path: "/" });
}
const auth = (req, res, next) => (req.user ? next() : next(new Bad("Sign in first.", 401)));
const admin = (req, res, next) => (req.user?.role === "admin" ? next() : next(new Bad("Not allowed.", 403)));
const pub = (u) => ({ id: u.id, handle: u.handle, rig: u.rig, base: u.base, exp: u.exp });
const mine = (u) => ({ ...pub(u), email: u.email, role: u.role });
const uid = (req) => req.user?.id || 0;

/* ---------- live events (server-sent events) ---------- */
const streams = new Map(); // userId -> Set<res>
function send(res, ev) { res.write(`data: ${JSON.stringify(ev)}\n\n`); }
function broadcast(ev) { for (const set of streams.values()) for (const r of set) send(r, ev); }
function sendTo(userId, ev) { for (const r of streams.get(userId) || []) send(r, ev); }
app.get("/api/events", auth, (req, res) => {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  res.write("retry: 5000\n\n");
  const id = req.user.id;
  if (!streams.has(id)) streams.set(id, new Set());
  streams.get(id).add(res);
  const ping = setInterval(() => res.write(": ping\n\n"), 25000);
  req.on("close", () => { clearInterval(ping); streams.get(id)?.delete(res); if (!streams.get(id)?.size) streams.delete(id); });
});

/* ---------- config + account ---------- */
app.get("/api/config", (req, res) => res.json({ tileUrl: TILE_URL, tileAttribution: TILE_ATTR }));
app.get("/api/me", (req, res) => res.json({ user: req.user ? mine(req.user) : null }));

const handleOk = (h) => /^[A-Za-z0-9][A-Za-z0-9 _.'-]{2,23}$/.test(h);
app.post("/api/signup", wrap((req, res) => {
  limit("signup:" + req.ip, 8, 3600e3);
  const email = str(req.body.email, 120, "Email", true).toLowerCase();
  const handle = str(req.body.handle, 24, "Handle", true);
  const password = typeof req.body.password === "string" ? req.body.password : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Bad("That email address doesn't look right.");
  if (!handleOk(handle)) throw new Bad("Handles are 3 to 24 letters, numbers or spaces.");
  if (password.length < 8 || password.length > 200) throw new Bad("Use a password of at least 8 characters.");
  if (req.body.agree !== true) throw new Bad("You need to accept the terms to join.");
  if (q.userByEmail.get(email)) throw new Bad("That email already has an account. Sign in instead.");
  if (db.prepare("SELECT 1 FROM users WHERE handle=?").get(handle)) throw new Bad("Another driver already has that handle.");
  const role = ADMIN_EMAIL && email === ADMIN_EMAIL ? "admin" : "driver";
  const info = db.prepare("INSERT INTO users(email,pass,handle,rig,base,exp,role,created) VALUES(?,?,?,?,?,?,?,?)")
    .run(email, hashPass(password), handle, str(req.body.rig, 40, "Rig"), str(req.body.base, 40, "Home base"), EXP.has(req.body.exp) ? req.body.exp : "1", role, Date.now());
  startSession(res, info.lastInsertRowid);
  res.json({ user: mine(q.userById.get(info.lastInsertRowid)) });
}));
app.post("/api/login", wrap((req, res) => {
  limit("login:" + req.ip, 20, 900e3);
  const u = q.userByEmail.get(str(req.body.email, 120, "Email", true));
  if (!u || !checkPass(String(req.body.password || ""), u.pass)) throw new Bad("Wrong email or password.", 401);
  if (u.banned) throw new Bad("This account has been suspended.", 403);
  startSession(res, u.id);
  res.json({ user: mine(u) });
}));
app.post("/api/logout", (req, res) => {
  if (req.token) db.prepare("DELETE FROM sessions WHERE token=?").run(sha(req.token));
  res.clearCookie(COOKIE, { path: "/" });
  res.json({ ok: true });
});
app.patch("/api/me", auth, wrap((req, res) => {
  const handle = str(req.body.handle, 24, "Handle", true);
  if (!handleOk(handle)) throw new Bad("Handles are 3 to 24 letters, numbers or spaces.");
  if (db.prepare("SELECT 1 FROM users WHERE handle=? AND id<>?").get(handle, req.user.id)) throw new Bad("Another driver already has that handle.");
  db.prepare("UPDATE users SET handle=?,rig=?,base=?,exp=? WHERE id=?")
    .run(handle, str(req.body.rig, 40, "Rig"), str(req.body.base, 40, "Home base"), EXP.has(req.body.exp) ? req.body.exp : "1", req.user.id);
  res.json({ user: mine(q.userById.get(req.user.id)) });
}));
app.delete("/api/me", auth, wrap((req, res) => {
  if (!checkPass(String(req.body.password || ""), req.user.pass)) throw new Bad("Wrong password.", 401);
  db.prepare("DELETE FROM users WHERE id=?").run(req.user.id); // cascades to everything the driver wrote
  res.clearCookie(COOKIE, { path: "/" });
  res.json({ ok: true });
}));

/* ---------- drivers, blocks, reports ---------- */
app.get("/api/drivers", auth, wrap((req, res) => {
  const s = str(req.query.q, 24, "Search");
  const rows = s
    ? db.prepare("SELECT * FROM users WHERE banned=0 AND id<>? AND handle LIKE ? ESCAPE '\\' ORDER BY handle LIMIT 20").all(req.user.id, "%" + s.replace(/[\\%_]/g, "\\$&") + "%")
    : db.prepare("SELECT * FROM users WHERE banned=0 AND id<>? ORDER BY created DESC LIMIT 12").all(req.user.id);
  res.json({ drivers: rows.map(pub), total: db.prepare("SELECT COUNT(*) n FROM users WHERE banned=0").get().n });
}));
app.get("/api/blocks", auth, (req, res) => res.json({ blocked: db.prepare("SELECT u.id,u.handle FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.user_id=?").all(req.user.id) }));
app.post("/api/blocks/:id", auth, wrap((req, res) => {
  const id = Number(req.params.id);
  if (!q.userById.get(id) || id === req.user.id) throw new Bad("No such driver.", 404);
  const on = db.prepare("SELECT 1 FROM blocks WHERE user_id=? AND blocked_id=?").get(req.user.id, id);
  db.prepare(on ? "DELETE FROM blocks WHERE user_id=? AND blocked_id=?" : "INSERT INTO blocks(user_id,blocked_id) VALUES(?,?)").run(req.user.id, id);
  res.json({ blocked: !on });
}));
app.post("/api/reports", auth, wrap((req, res) => {
  limit("report:" + req.user.id, 30, 3600e3);
  const kind = req.body.kind;
  if (!["post", "comment", "room", "hazard", "place", "user"].includes(kind)) throw new Bad("Unknown report type.");
  db.prepare("INSERT INTO reports(user_id,kind,target_id,reason,created) VALUES(?,?,?,?,?)").run(req.user.id, kind, Number(req.body.id) || 0, str(req.body.reason, 300, "Reason"), Date.now());
  res.json({ ok: true });
}));

/* ---------- feed ---------- */
const NOT_BLOCKED = "u.banned=0 AND u.id NOT IN (SELECT blocked_id FROM blocks WHERE user_id=@me)";
app.get("/api/posts", wrap((req, res) => {
  const me = uid(req), before = Number(req.query.before) || 0;
  const posts = db.prepare(`SELECT p.id,p.text,p.tag,p.created,u.id uid,u.handle,u.rig,u.exp,
      (SELECT COUNT(*) FROM likes WHERE post_id=p.id) likes,
      EXISTS(SELECT 1 FROM likes WHERE post_id=p.id AND user_id=@me) liked
    FROM posts p JOIN users u ON u.id=p.user_id
    WHERE (@before=0 OR p.id<@before) AND ${NOT_BLOCKED} ORDER BY p.id DESC LIMIT 30`).all({ me, before });
  const byId = new Map(posts.map((p) => [p.id, Object.assign(p, { liked: !!p.liked, comments: [] })]));
  if (posts.length) {
    const cs = db.prepare(`SELECT c.id,c.post_id,c.text,c.created,u.id uid,u.handle FROM comments c JOIN users u ON u.id=c.user_id
      WHERE c.post_id IN (${posts.map(() => "?").join(",")}) AND u.banned=0 AND u.id NOT IN (SELECT blocked_id FROM blocks WHERE user_id=?) ORDER BY c.id`).all(...posts.map((p) => p.id), me);
    for (const c of cs) byId.get(c.post_id).comments.push(c);
  }
  res.json({ posts, more: posts.length === 30 });
}));
app.post("/api/posts", auth, wrap((req, res) => {
  limit("post:" + req.user.id, 20, 600e3);
  const text = str(req.body.text, 1000, "Post", true);
  const tag = TAGS.has(req.body.tag) ? req.body.tag : "Road talk";
  const info = db.prepare("INSERT INTO posts(user_id,text,tag,created) VALUES(?,?,?,?)").run(req.user.id, text, tag, Date.now());
  broadcast({ t: "feed" });
  res.json({ id: info.lastInsertRowid });
}));
app.delete("/api/posts/:id", auth, wrap((req, res) => {
  const p = db.prepare("SELECT user_id FROM posts WHERE id=?").get(req.params.id);
  if (!p) throw new Bad("That post is already gone.", 404);
  if (p.user_id !== req.user.id && req.user.role !== "admin") throw new Bad("Not your post.", 403);
  db.prepare("DELETE FROM posts WHERE id=?").run(req.params.id);
  broadcast({ t: "feed" });
  res.json({ ok: true });
}));
app.post("/api/posts/:id/like", auth, wrap((req, res) => {
  if (!db.prepare("SELECT 1 FROM posts WHERE id=?").get(req.params.id)) throw new Bad("That post is gone.", 404);
  const on = db.prepare("SELECT 1 FROM likes WHERE post_id=? AND user_id=?").get(req.params.id, req.user.id);
  db.prepare(on ? "DELETE FROM likes WHERE post_id=? AND user_id=?" : "INSERT INTO likes(post_id,user_id) VALUES(?,?)").run(req.params.id, req.user.id);
  broadcast({ t: "feed" });
  res.json({ liked: !on });
}));
app.post("/api/posts/:id/comments", auth, wrap((req, res) => {
  limit("comment:" + req.user.id, 60, 600e3);
  if (!db.prepare("SELECT 1 FROM posts WHERE id=?").get(req.params.id)) throw new Bad("That post is gone.", 404);
  db.prepare("INSERT INTO comments(post_id,user_id,text,created) VALUES(?,?,?,?)").run(req.params.id, req.user.id, str(req.body.text, 400, "Reply", true), Date.now());
  broadcast({ t: "feed" });
  res.json({ ok: true });
}));

/* ---------- driver-reported hazards ---------- */
app.get("/api/hazards", wrap((req, res) => {
  const me = uid(req);
  const hazards = db.prepare(`SELECT h.id,h.type,h.road,h.state,h.dir,h.mm,h.note,h.lat,h.lon,h.created,h.bump,h.cleared,u.id uid,u.handle,
      (SELECT COUNT(*) FROM hazard_ok WHERE hazard_id=h.id) ok,
      EXISTS(SELECT 1 FROM hazard_ok WHERE hazard_id=h.id AND user_id=@me) mine
    FROM hazards h JOIN users u ON u.id=h.user_id WHERE h.created>@since AND ${NOT_BLOCKED} ORDER BY h.id DESC LIMIT 300`).all({ me, since: Date.now() - 48 * 3600e3 });
  res.json({ hazards: hazards.map((h) => ({ ...h, mine: !!h.mine, cleared: !!h.cleared })) });
}));
app.post("/api/hazards", auth, wrap((req, res) => {
  limit("hazard:" + req.user.id, 15, 3600e3);
  const b = req.body;
  if (!HAZARDS.has(b.type)) throw new Bad("Pick what kind of hazard it is.");
  if (!STATES.has(b.state)) throw new Bad("Pick a state.");
  const now = Date.now();
  db.prepare("INSERT INTO hazards(user_id,type,road,state,dir,mm,note,lat,lon,created,bump) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .run(req.user.id, b.type, str(b.road, 20, "Road", true).toUpperCase(), b.state, ["NB", "SB", "EB", "WB"].includes(b.dir) ? b.dir : "", str(String(b.mm ?? ""), 6, "Mile marker"), str(b.note, 200, "Details"), num(b.lat, -90, 90), num(b.lon, -180, 180), now, now);
  broadcast({ t: "hazards" });
  res.json({ ok: true });
}));
app.post("/api/hazards/:id/confirm", auth, wrap((req, res) => {
  db.prepare("INSERT OR IGNORE INTO hazard_ok(hazard_id,user_id) VALUES(?,?)").run(req.params.id, req.user.id);
  db.prepare("UPDATE hazards SET bump=? WHERE id=? AND cleared=0").run(Date.now(), req.params.id);
  broadcast({ t: "hazards" });
  res.json({ ok: true });
}));
app.post("/api/hazards/:id/clear", auth, wrap((req, res) => {
  db.prepare("UPDATE hazards SET cleared=1 WHERE id=?").run(req.params.id);
  broadcast({ t: "hazards" });
  res.json({ ok: true });
}));

/* ---------- driver-recommended places ---------- */
app.get("/api/places", wrap((req, res) => {
  res.json({ places: db.prepare(`SELECT p.id,p.cat,p.name,p.city,p.state,p.road,p.note,p.lat,p.lon,p.created,u.id uid,u.handle
    FROM places p JOIN users u ON u.id=p.user_id WHERE ${NOT_BLOCKED} ORDER BY p.id DESC LIMIT 2000`).all({ me: uid(req) }) });
}));
app.post("/api/places", auth, wrap((req, res) => {
  limit("place:" + req.user.id, 20, 3600e3);
  const b = req.body;
  if (!CATS.has(b.cat)) throw new Bad("Pick a type.");
  if (!STATES.has(b.state)) throw new Bad("Pick a state.");
  db.prepare("INSERT INTO places(user_id,cat,name,city,state,road,note,lat,lon,created) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run(req.user.id, b.cat, str(b.name, 60, "Name", true), str(b.city, 40, "City", true), b.state, str(b.road, 30, "Road"), str(b.note, 200, "Note"), num(b.lat, -90, 90), num(b.lon, -180, 180), Date.now());
  broadcast({ t: "places" });
  res.json({ ok: true });
}));
app.delete("/api/places/:id", auth, wrap((req, res) => {
  const p = db.prepare("SELECT user_id FROM places WHERE id=?").get(req.params.id);
  if (!p) throw new Bad("Already removed.", 404);
  if (p.user_id !== req.user.id && req.user.role !== "admin") throw new Bad("Not your spot.", 403);
  db.prepare("DELETE FROM places WHERE id=?").run(req.params.id);
  broadcast({ t: "places" });
  res.json({ ok: true });
}));

/* ---------- open rooms ---------- */
const roomRow = (m) => ({ id: m.id, text: m.text, created: m.created, uid: m.uid, handle: m.handle });
app.get("/api/rooms/:room/messages", auth, wrap((req, res) => {
  if (!ROOMS.has(req.params.room)) throw new Bad("No such room.", 404);
  const rows = db.prepare(`SELECT m.id,m.text,m.created,u.id uid,u.handle FROM room_msgs m JOIN users u ON u.id=m.user_id
    WHERE m.room=@room AND ${NOT_BLOCKED} ORDER BY m.id DESC LIMIT 100`).all({ room: req.params.room, me: req.user.id });
  res.json({ messages: rows.reverse().map(roomRow) });
}));
app.post("/api/rooms/:room/messages", auth, wrap((req, res) => {
  if (!ROOMS.has(req.params.room)) throw new Bad("No such room.", 404);
  limit("room:" + req.user.id, 40, 60e3);
  const text = str(req.body.text, 2000, "Message", true), created = Date.now();
  const info = db.prepare("INSERT INTO room_msgs(room,user_id,text,created) VALUES(?,?,?,?)").run(req.params.room, req.user.id, text, created);
  const msg = { id: info.lastInsertRowid, text, created, uid: req.user.id, handle: req.user.handle };
  // Skip listeners who have blocked the sender.
  const blockers = new Set(db.prepare("SELECT user_id FROM blocks WHERE blocked_id=?").all(req.user.id).map((r) => r.user_id));
  for (const [id, set] of streams) if (!blockers.has(id)) for (const r of set) send(r, { t: "room", room: req.params.room, msg });
  res.json({ msg });
}));

/* ---------- private messages: only the two drivers in a conversation can fetch them ---------- */
app.get("/api/dm", auth, wrap((req, res) => {
  const me = req.user.id;
  const convs = db.prepare(`SELECT d.id,d.text,d.created,d.from_id,u.id uid,u.handle,u.rig,
      (SELECT COUNT(*) FROM dms WHERE to_id=@me AND from_id=u.id AND read=0) unread
    FROM dms d JOIN users u ON u.id=CASE WHEN d.from_id=@me THEN d.to_id ELSE d.from_id END
    WHERE d.id IN (SELECT MAX(id) FROM dms WHERE from_id=@me OR to_id=@me GROUP BY CASE WHEN from_id=@me THEN to_id ELSE from_id END)
      AND u.id NOT IN (SELECT blocked_id FROM blocks WHERE user_id=@me)
    ORDER BY d.id DESC LIMIT 100`).all({ me });
  res.json({ conversations: convs });
}));
app.get("/api/dm/:id", auth, wrap((req, res) => {
  const me = req.user.id, other = Number(req.params.id);
  const u = q.userById.get(other);
  if (!u || other === me) throw new Bad("No such driver.", 404);
  const rows = db.prepare("SELECT id,from_id,text,created FROM dms WHERE (from_id=@me AND to_id=@other) OR (from_id=@other AND to_id=@me) ORDER BY id DESC LIMIT 200").all({ me, other });
  db.prepare("UPDATE dms SET read=1 WHERE to_id=? AND from_id=? AND read=0").run(me, other);
  res.json({ driver: pub(u), blocked: !!db.prepare("SELECT 1 FROM blocks WHERE user_id=? AND blocked_id=?").get(me, other), messages: rows.reverse() });
}));
app.post("/api/dm/:id", auth, wrap((req, res) => {
  const me = req.user.id, other = Number(req.params.id);
  const u = q.userById.get(other);
  if (!u || u.banned || other === me) throw new Bad("No such driver.", 404);
  if (db.prepare("SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)").get(me, other, other, me)) throw new Bad("You can't message this driver.", 403);
  limit("dm:" + me, 40, 60e3);
  const text = str(req.body.text, 2000, "Message", true), created = Date.now();
  const info = db.prepare("INSERT INTO dms(from_id,to_id,text,created) VALUES(?,?,?,?)").run(me, other, text, created);
  const msg = { id: info.lastInsertRowid, from_id: me, text, created };
  sendTo(other, { t: "dm", with: me, msg });
  sendTo(me, { t: "dm", with: other, msg });
  res.json({ msg });
}));

/* ---------- live weather + map data ---------- */
const box = (req) => {
  const p = String(req.query.bbox || "").split(",").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isFinite(n)) || p[0] >= p[2] || p[1] >= p[3]) throw new Bad("Bad map area.");
  return p;
};
const upstream = (what) => (e) => { if (e instanceof Bad) throw e; console.error(what, e.message); throw new Bad(`${what} isn't answering right now. Try again in a minute.`, 502); };
app.get("/api/weather/alerts", wrap(async (req, res) => {
  limit("wx:" + req.ip, 120, 60e3);
  if (req.query.bbox) return res.json({ alerts: await weather.alertsInBox(...box(req)).catch(upstream("The National Weather Service")) });
  const lat = num(req.query.lat, 15, 72), lon = num(req.query.lon, -180, -60);
  if (lat !== null && lon !== null) return res.json({ alerts: await weather.alertsByPoint(lat, lon).catch(upstream("The National Weather Service")) });
  const state = String(req.query.state || "").toUpperCase();
  if (!STATES.has(state)) throw new Bad("Pick a state.");
  res.json({ alerts: await weather.alertsByState(state).catch(upstream("The National Weather Service")) });
}));
app.get("/api/weather/forecast", wrap(async (req, res) => {
  limit("wx:" + req.ip, 120, 60e3);
  const lat = num(req.query.lat, 15, 72), lon = num(req.query.lon, -180, -60);
  if (lat === null || lon === null) throw new Bad("Forecasts cover the United States only.");
  res.json(await weather.forecast(lat, lon).catch(upstream("The National Weather Service")));
}));
app.get("/api/poi", wrap(async (req, res) => {
  limit("poi:" + req.ip, 60, 60e3);
  res.json({ poi: await poiInBox(...box(req)).catch(upstream("The map data service")) });
}));

/* ---------- moderation ---------- */
const TARGET = { post: "posts", comment: "comments", room: "room_msgs", hazard: "hazards", place: "places" };
app.get("/api/admin/reports", auth, admin, wrap((req, res) => {
  const rows = db.prepare("SELECT r.*,u.handle reporter FROM reports r JOIN users u ON u.id=r.user_id WHERE r.resolved=0 ORDER BY r.id DESC LIMIT 100").all();
  for (const r of rows) {
    if (r.kind === "user") { const u = q.userById.get(r.target_id); r.author = u?.handle; r.author_id = u?.id; r.content = ""; continue; }
    const t = TARGET[r.kind];
    const row = t && db.prepare(`SELECT x.*,u.handle author FROM ${t} x JOIN users u ON u.id=x.user_id WHERE x.id=?`).get(r.target_id);
    r.author = row?.author; r.author_id = row?.user_id;
    r.content = row ? row.text || [row.name, row.road, row.note].filter(Boolean).join(" · ") : "(already deleted)";
  }
  res.json({ reports: rows });
}));
app.post("/api/admin/reports/:id", auth, admin, wrap((req, res) => {
  const r = db.prepare("SELECT * FROM reports WHERE id=?").get(req.params.id);
  if (!r) throw new Bad("No such report.", 404);
  const act = req.body.action;
  if (act === "delete" && TARGET[r.kind]) db.prepare(`DELETE FROM ${TARGET[r.kind]} WHERE id=?`).run(r.target_id);
  if (act === "ban") {
    const authorId = r.kind === "user" ? r.target_id : TARGET[r.kind] && db.prepare(`SELECT user_id FROM ${TARGET[r.kind]} WHERE id=?`).get(r.target_id)?.user_id;
    if (authorId && authorId !== req.user.id) { db.prepare("UPDATE users SET banned=1 WHERE id=?").run(authorId); db.prepare("DELETE FROM sessions WHERE user_id=?").run(authorId); }
  }
  db.prepare("UPDATE reports SET resolved=1 WHERE id=?").run(r.id);
  broadcast({ t: "feed" }); broadcast({ t: "hazards" }); broadcast({ t: "places" });
  res.json({ ok: true });
}));

/* ---------- static files ---------- */
app.use("/api", (req, res) => res.status(404).json({ error: "Not found." }));
app.use("/vendor/leaflet", express.static(path.join(root, "node_modules/leaflet/dist"), { maxAge: "30d" }));
app.use(express.static(path.join(root, "public"), { extensions: ["html"], setHeaders: (res, p) => { if (/sw\.js$|\.html$/.test(p)) res.set("Cache-Control", "no-cache"); } }));
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed" || err.type === "entity.too.large") return res.status(400).json({ error: "That request was too big or not readable." });
  if (!(err instanceof Bad)) console.error(err);
  res.status(err instanceof Bad ? err.status : 500).json({ error: err instanceof Bad ? err.message : "Something broke on our end. Try again." });
});

setInterval(() => db.prepare("DELETE FROM sessions WHERE expires<?").run(Date.now()), 3600e3).unref();
app.listen(PORT, () => console.log(`Mile Marker is on the air at http://localhost:${PORT}`));
