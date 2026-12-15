// End-to-end API check. Starts the server on a throwaway database and walks the main flows.
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
const PORT = 3111, base = `http://localhost:${PORT}/api`;
process.env.DB_FILE = ":memory:";
const srv = spawn("node", ["server/index.js"], { env: { ...process.env, PORT, DB_FILE: ":memory:", ADMIN_EMAIL: "boss@example.com" }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((ok) => srv.stdout.on("data", ok));
function client() {
  let cookie = "";
  return async (path, body, method) => {
    const r = await fetch(base + path, { method: method || (body ? "POST" : "GET"), headers: { ...(body ? { "Content-Type": "application/json" } : {}), cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
    return { status: r.status, ...(await r.json()) };
  };
}
let n = 0; const ok = (name) => console.log(`ok ${++n} ${name}`);
try {
  const a = client(), b = client(), boss = client(), guest = client();
  assert.equal((await a("/signup", { email: "a@example.com", password: "short", handle: "Rubber Duck", agree: true })).status, 400);
  const ja = await a("/signup", { email: "a@example.com", password: "longenough1", handle: "Rubber Duck", exp: "0", agree: true });
  assert.equal(ja.user.handle, "Rubber Duck"); assert.equal(ja.user.role, "driver");
  assert.equal((await b("/signup", { email: "b@example.com", password: "longenough1", handle: "rubber duck", agree: true })).status, 400);
  const jb = await b("/signup", { email: "b@example.com", password: "longenough1", handle: "Night Owl", agree: true });
  const jboss = await boss("/signup", { email: "boss@example.com", password: "longenough1", handle: "Dispatch", agree: true });
  assert.equal(jboss.user.role, "admin"); ok("sign-up, duplicate handle refused, admin role");
  assert.equal((await client()("/login", { email: "a@example.com", password: "wrong" })).status, 401);
  assert.equal((await client()("/login", { email: "A@Example.com", password: "longenough1" })).user.handle, "Rubber Duck"); ok("login");

  assert.equal((await guest("/posts", { text: "hi" })).status, 401);
  const p = await a("/posts", { text: "Chain law on Donner <b>tonight</b>", tag: "Question" });
  await b(`/posts/${p.id}/like`, null, "POST"); await b(`/posts/${p.id}/comments`, { text: "Plenty of room" });
  let feed = await a("/posts");
  assert.equal(feed.posts[0].likes, 1); assert.equal(feed.posts[0].liked, false); assert.equal(feed.posts[0].comments[0].handle, "Night Owl");
  assert.equal((await guest("/posts")).posts.length, 1);
  assert.equal((await b(`/posts/${p.id}`, null, "DELETE")).status, 403); ok("feed: post, like, reply, guests read only, can't delete others' posts");

  await a("/hazards", { type: "ice", road: "i-80", state: "WY", dir: "WB", mm: "284", note: "Black ice", lat: 41.1, lon: -104.8 });
  await b("/hazards/1/confirm", null, "POST");
  const hz = (await b("/hazards")).hazards[0];
  assert.equal(hz.road, "I-80"); assert.equal(hz.ok, 1); assert.equal(hz.mine, true); assert.equal(hz.lat, 41.1);
  assert.equal((await a("/hazards", { type: "ice", road: "I-80", state: "ZZ" })).status, 400); ok("hazards");

  await a("/places", { cat: "shower", name: "Big Rig Wash", city: "Cheyenne", state: "WY", lat: 41.1, lon: -104.8 });
  assert.equal((await guest("/places")).places[0].name, "Big Rig Wash"); ok("places");

  await a("/rooms/ch19/messages", { text: "Breaker one-nine" });
  assert.equal((await b("/rooms/ch19/messages")).messages[0].handle, "Rubber Duck");
  assert.equal((await guest("/rooms/ch19/messages")).status, 401); ok("rooms");

  await a(`/dm/${jb.user.id}`, { text: "Private hello" });
  assert.equal((await b("/dm")).conversations[0].unread, 1);
  assert.equal((await b(`/dm/${ja.user.id}`)).messages[0].text, "Private hello");
  assert.equal((await b("/dm")).conversations[0].unread, 0);
  assert.equal((await boss(`/dm/${ja.user.id}`)).messages.length, 0); // even the admin can't read someone else's thread
  assert.equal((await boss("/dm")).conversations.length, 0); ok("private messages stay between two drivers");

  await b(`/blocks/${ja.user.id}`, null, "POST");
  assert.equal((await b("/posts")).posts.length, 0);
  assert.equal((await a(`/dm/${jb.user.id}`, { text: "still there?" })).status, 403);
  await b(`/blocks/${ja.user.id}`, null, "POST"); ok("block hides posts and stops messages");

  await b("/reports", { kind: "post", id: p.id, reason: "test" });
  assert.equal((await a("/admin/reports")).status, 403);
  const rep = (await boss("/admin/reports")).reports[0];
  assert.equal(rep.author, "Rubber Duck");
  await boss(`/admin/reports/${rep.id}`, { action: "ban" });
  assert.equal((await a("/me")).user, null); assert.equal((await guest("/posts")).posts.length, 0); ok("report, review, suspend");

  assert.equal((await b("/me", { password: "nope" }, "DELETE")).status, 401);
  await b("/me", { password: "longenough1" }, "DELETE");
  assert.equal((await b("/me")).user, null);
  assert.equal((await client()("/login", { email: "b@example.com", password: "longenough1" })).status, 401); ok("account deletion");
  const { parseOverpass } = await import("../server/poi.js");
  const poi = parseOverpass({ elements: [
    { type: "node", id: 1, lat: 41.1, lon: -104.8, tags: { amenity: "fuel", hgv: "yes", brand: "Example Fuel", shower: "yes" } },
    { type: "way", id: 2, center: { lat: 41.2, lon: -104.7 }, tags: { highway: "rest_area", name: "Lincoln Rest Area" } },
    { type: "node", id: 3, lat: 41.3, lon: -104.6, tags: { amenity: "cafe" } },
  ] });
  assert.deepEqual(poi.map((x) => [x.id, x.kind, x.name, x.showers]), [["n1", "truckstop", "Example Fuel", true], ["w2", "rest", "Lincoln Rest Area", false]]); ok("map data parsing");
  console.log("All checks passed.");
} catch (e) { console.error("FAILED:", e); process.exitCode = 1; } finally { srv.kill(); }
