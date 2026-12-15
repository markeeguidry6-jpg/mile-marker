"use strict";
/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ago = (ts) => { const s = Math.max(0, (Date.now() - ts) / 1000); if (s < 60) return "just now"; if (s < 3600) return Math.floor(s / 60) + " min ago"; if (s < 86400) return Math.floor(s / 3600) + " hr ago"; return Math.floor(s / 86400) + " d ago"; };
const clock = (ts) => new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const when = (iso) => iso ? new Date(iso).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : "";
const opts = (arr, first) => (first ? `<option value="">${esc(first)}</option>` : "") + arr.map((a) => (typeof a === "string" ? `<option>${esc(a)}</option>` : `<option value="${esc(a.id)}">${esc(a.label)}</option>`)).join("");
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
let toastT;
function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 4500); }
async function api(path, opt = {}) {
  let r;
  try {
    r = await fetch("/api" + path, { method: opt.method || (opt.body ? "POST" : "GET"), headers: opt.body ? { "Content-Type": "application/json" } : {}, body: opt.body ? JSON.stringify(opt.body) : undefined, credentials: "same-origin" });
  } catch { throw new Error("No signal. Check your connection and try again."); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Something went wrong. Try again.");
  return j;
}
const run = (fn) => (...a) => Promise.resolve(fn(...a)).catch((e) => toast(e.message));
// Two-tap confirm for destructive buttons (no browser dialogs).
function armed(b, label) {
  if (b.dataset.arm) return true;
  b.dataset.arm = 1; const old = b.textContent; b.textContent = label;
  setTimeout(() => { delete b.dataset.arm; b.textContent = old; }, 3500);
  return false;
}
const initials = (h) => { const n = String(h || "D").replace(/[^A-Za-z0-9 ]/g, "").trim().split(/\s+/); return ((n[0] || "D")[0] + (n[1] ? n[1][0] : (n[0] || "")[1] || "")).toUpperCase(); };
const plaque = (h, sm) => `<span class="plaque${sm ? " sm" : ""}" aria-hidden="true">${esc(initials(h))}</span>`;
const rookie = (exp) => (exp === "0" ? ` <span class="pill rookie">Rookie</span>` : "");

/* ---------- state ---------- */
let me = null, posts = [], more = false, hazards = [], places = [];
let feedTag = "", svcCat = "";
const postNodes = new Map();
let chat = { kind: "room", id: "ch19" }, roomMsgs = [], dmMsgs = [], dmDriver = null, dmBlocked = false, convs = [];
const picked = { hazard: null, place: null };
let lastPos = null;

/* ---------- routing ---------- */
const VIEWS = ["feed", "map", "alerts", "chat", "services", "rookie", "profile"];
function route() {
  let v = location.hash.slice(1); if (!VIEWS.includes(v)) v = "feed";
  VIEWS.forEach((x) => $("#v-" + x).classList.toggle("on", x === v));
  $$("#nav a").forEach((a) => { const on = a.dataset.v === v; a.classList.toggle("on", on); on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"); });
  if (v === "map") showMap();
  if (v === "chat") openThread();
  if (v === "profile" && me) { loadBlocks(); loadReports(); }
}
window.addEventListener("hashchange", route);

/* ---------- static content ---------- */
const catLabel = (c) => (CATS.find((x) => x.id === c) || { label: "Other" }).label;
function initStatic() {
  $("#postTag").innerHTML = opts(TAGS);
  $("#alType").innerHTML = opts(ALERT_TYPES);
  for (const id of ["#alState", "#plState"]) $(id).innerHTML = opts(STATES, "--");
  $("#plCat").innerHTML = opts(CATS);
  for (const id of ["#alFilter", "#svcState", "#schState"]) $(id).innerHTML = opts(STATES, "All states");
  $("#wxState").innerHTML = opts(STATES, "Pick");
  $("#feedChips").innerHTML = `<button class="chip on" data-t="" type="button">Everything</button>` + TAGS.map((t) => `<button class="chip" data-t="${esc(t)}" type="button">${esc(t)}</button>`).join("");
  $("#svcChips").innerHTML = `<button class="chip on" data-c="" type="button">All</button>` + CATS.filter((c) => c.id !== "school").map((c) => `<button class="chip" data-c="${c.id}" type="button">${esc(c.label)}</button>`).join("");
  $("#tipList").innerHTML = TIPS.map((g) => `<div class="card"><h2>${esc(g.h)}</h2><ul>${g.t.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>`).join("");
  $("#roomList").innerHTML = ROOMS.map((r) => `<button class="item" data-room="${r.id}" type="button"><span class="hash">${esc(r.mark)}</span><span class="t"><b>${esc(r.name)}</b><span>${esc(r.sub)}</span></span></button>`).join("");
  $("#layerChips").innerHTML = LAYERS.map((l) => `<button class="chip${layerOn[l.id] ? " on" : ""}" data-l="${l.id}" type="button" aria-pressed="${!!layerOn[l.id]}">${esc(l.label)}</button>`).join("");
  renderDir(); renderSchools(); renderPlaces(); renderHazards(); renderFeed();
}
function renderDir() {
  $("#dirList").innerHTML = DIRECTORY.filter((d) => !svcCat || d.c === svcCat).map((d) => `<div class="card dir"><h3>${esc(d.n)} <span class="pill">${esc(catLabel(d.c))}</span></h3><p>${esc(d.d)}</p><div class="foot"><a class="btn" href="${esc(d.u)}" target="_blank" rel="noopener">Open site</a></div></div>`).join("");
}
function placeCard(p, bare) {
  const mine = me && (p.uid === me.id || me.role === "admin");
  return `<div class="dir${bare ? " card" : " sep"}" data-id="${p.id}"><h3>${esc(p.name)} <span class="pill">${esc(catLabel(p.cat))}</span></h3><p><b>${esc(p.city)}, ${esc(p.state)}</b>${p.road ? " &middot; " + esc(p.road) : ""}</p>${p.note ? `<p>${esc(p.note)}</p>` : ""}<div class="foot">Added by ${esc(p.handle)} &middot; ${ago(p.created)}${p.lat != null ? ` <button class="btn ghost" data-act="showplace" type="button">Show on map</button>` : ""}${mine ? ` <button class="btn ghost" data-act="delplace" type="button">Remove</button>` : me ? ` <button class="btn ghost" data-act="repplace" type="button">Report</button>` : ""}</div></div>`;
}
function renderPlaces() {
  const st = $("#svcState").value;
  const l = places.filter((p) => p.cat !== "school" && (!svcCat || p.cat === svcCat) && (!st || p.state === st));
  $("#placeList").innerHTML = l.length ? l.map((p) => placeCard(p)).join("") : `<p class="empty">No driver-recommended spots here yet. Know a good one? ${me ? "Add it below." : "Sign in and add it."}</p>`;
  $("#placeBox").hidden = !me;
  drawPlaces();
}
function renderSchools() {
  const st = $("#schState").value;
  const stat = SCHOOLS.filter((s) => !st || !s.s.length || s.s.includes(st)).map((s) => `<div class="card dir"><h3>${esc(s.n)}</h3><p><span class="pill">${esc(s.k)}</span> <b>${esc(s.w)}</b></p><p>${esc(s.d)}</p><div class="foot"><a class="btn" href="${esc(s.u)}" target="_blank" rel="noopener">Open site</a></div></div>`);
  const added = places.filter((p) => p.cat === "school" && (!st || p.state === st)).map((p) => placeCard(p, true));
  $("#schList").innerHTML = added.concat(stat).join("");
}

/* ---------- account ---------- */
function renderMe() {
  $("#joinBtn").hidden = !!me; $("#meChip").hidden = !me;
  $("#guestBox").hidden = !!me; $("#userBox").hidden = !me;
  $("#feedJoin").hidden = !!me; $("#chatJoin").hidden = !!me; $("#alertBox").hidden = !me;
  if (me) {
    $("#mePlaque").textContent = initials(me.handle); $("#meName").textContent = me.handle;
    $("#pfHandle").value = me.handle; $("#pfRig").value = me.rig; $("#pfBase").value = me.base; $("#pfExp").value = me.exp;
    $("#pfEmail").textContent = "Signed in as " + me.email;
    $("#adminBox").hidden = me.role !== "admin";
  }
  renderFeed(); renderHazards(); renderPlaces(); renderSchools(); renderThread();
}
async function signedIn(user) {
  me = user; renderMe(); connectEvents();
  await Promise.all([loadFeed(), loadHazards(), loadPlaces(), loadConvs()]);
  openThread();
}
$$("[data-auth]").forEach((b) => b.addEventListener("click", () => { const join = b.dataset.auth === "join"; $("#joinForm").hidden = !join; $("#loginForm").hidden = join; $$("[data-auth]").forEach((c) => c.classList.toggle("on", c === b)); }));
$("#joinForm").addEventListener("submit", run(async (e) => {
  e.preventDefault();
  const j = await api("/signup", { body: { handle: $("#jnHandle").value, exp: $("#jnExp").value, email: $("#jnEmail").value, password: $("#jnPass").value, agree: $("#jnAgree").checked } });
  e.target.reset(); toast("Welcome to the yard, " + j.user.handle + "."); await signedIn(j.user); location.hash = "feed";
}));
$("#loginForm").addEventListener("submit", run(async (e) => {
  e.preventDefault();
  const j = await api("/login", { body: { email: $("#liEmail").value, password: $("#liPass").value } });
  e.target.reset(); await signedIn(j.user); location.hash = "feed";
}));
$("#profForm").addEventListener("submit", run(async (e) => {
  e.preventDefault();
  me = (await api("/me", { method: "PATCH", body: { handle: $("#pfHandle").value, rig: $("#pfRig").value, base: $("#pfBase").value, exp: $("#pfExp").value } })).user;
  renderMe(); loadFeed(); toast("Saved. Drive safe, " + me.handle + ".");
}));
async function signedOut() { me = null; convs = []; if (es) { es.close(); es = null; } renderMe(); renderConvs(); await Promise.all([loadFeed(), loadHazards(), loadPlaces()]); }
$("#logoutBtn").addEventListener("click", run(async () => { await api("/logout", { method: "POST" }); await signedOut(); }));
$("#deleteForm").addEventListener("submit", run(async (e) => {
  e.preventDefault();
  await api("/me", { method: "DELETE", body: { password: $("#delPass").value } });
  e.target.reset(); await signedOut(); toast("Your account and everything in it has been deleted.");
}));
async function loadBlocks() {
  const { blocked } = await api("/blocks");
  $("#blockList").innerHTML = blocked.length ? blocked.map((u) => `<div class="row" data-id="${u.id}">${plaque(u.handle, 1)}<b style="flex:1">${esc(u.handle)}</b><button class="btn" data-act="unblock" type="button">Unblock</button></div>`).join("") : `<p class="small muted">You haven't blocked anyone.</p>`;
}
$("#blockList").addEventListener("click", run(async (e) => { const b = e.target.closest('[data-act="unblock"]'); if (!b) return; await api("/blocks/" + b.closest("[data-id]").dataset.id, { method: "POST" }); loadBlocks(); loadFeed(); loadHazards(); loadPlaces(); loadConvs(); }));
async function block(id, handle) { await api("/blocks/" + id, { method: "POST" }); toast("Blocked " + handle + ". You won't see each other's posts or messages."); loadFeed(); loadHazards(); loadPlaces(); loadConvs(); }
async function report(kind, id) { await api("/reports", { body: { kind, id } }); toast("Reported. A moderator will take a look."); }
async function loadReports() {
  if (!me || me.role !== "admin") return;
  const { reports } = await api("/admin/reports");
  $("#reportList").innerHTML = reports.length ? reports.map((r) => `<div class="stack sep" data-id="${r.id}"><div><span class="pill">${esc(r.kind)}</span> by <b>${esc(r.author || "unknown")}</b>, reported by ${esc(r.reporter)} ${ago(r.created)}</div>${r.content ? `<p>${esc(r.content)}</p>` : ""}<div class="row"><button class="btn" data-a="delete" type="button">Delete content</button><button class="btn" data-a="ban" type="button">Suspend driver</button><button class="btn" data-a="dismiss" type="button">Dismiss</button></div></div>`).join("") : `<p class="small muted">Nothing waiting.</p>`;
}
$("#reportList").addEventListener("click", run(async (e) => { const b = e.target.closest("[data-a]"); if (!b) return; if (b.dataset.a !== "dismiss" && !armed(b, "Tap again to confirm")) return; await api("/admin/reports/" + b.closest("[data-id]").dataset.id, { body: { action: b.dataset.a } }); loadReports(); }));

/* ---------- feed ---------- */
function makePostNode(p) {
  const n = document.createElement("article"); n.className = "card post"; n.dataset.id = p.id;
  n.innerHTML = `<header></header><p class="text"></p><div class="actions"><button class="btn ghost" data-act="like" type="button"></button><span class="small muted cc"></span><span style="flex:1"></span><button class="btn ghost" data-act="dm" type="button">Message</button><button class="btn ghost" data-act="report" type="button">Report</button><button class="btn ghost" data-act="block" type="button">Block</button><button class="btn ghost" data-act="del" type="button">Delete</button></div><div class="comments"></div><form class="cform"><input type="text" id="c-${p.id}" maxlength="400" placeholder="Reply" aria-label="Reply to this post" autocomplete="off"><button class="btn" type="submit">Reply</button></form>`;
  return n;
}
function updatePostNode(n, p) {
  $("header", n).innerHTML = `${plaque(p.handle)}<div class="who"><b>${esc(p.handle)}</b>${rookie(p.exp)}<div class="meta"><span class="pill">${esc(p.tag)}</span><span>${ago(p.created)}</span>${p.rig ? `<span>${esc(p.rig)}</span>` : ""}</div></div>`;
  $(".text", n).textContent = p.text;
  const lb = $('[data-act="like"]', n); lb.textContent = (p.liked ? "10-4'd" : "10-4") + (p.likes ? " · " + p.likes : ""); lb.classList.toggle("on", p.liked); lb.setAttribute("aria-pressed", p.liked);
  $(".cc", n).textContent = p.comments.length ? p.comments.length + (p.comments.length === 1 ? " reply" : " replies") : "";
  $(".comments", n).innerHTML = p.comments.map((c) => `<div class="cmt">${plaque(c.handle, 1)}<div class="bub"><b>${esc(c.handle)}</b> ${esc(c.text)} <span class="small muted">${ago(c.created)}</span></div></div>`).join("");
  const own = me && p.uid === me.id, other = me && !own;
  $('[data-act="del"]', n).hidden = !(own || (me && me.role === "admin"));
  for (const a of ["dm", "report", "block"]) $(`[data-act="${a}"]`, n).hidden = !other;
  $(".cform", n).hidden = !me;
}
function renderFeed() {
  const list = $("#feedList"), shown = posts.filter((p) => !feedTag || p.tag === feedTag), seen = new Set(); let prev = null;
  for (const p of shown) {
    let n = postNodes.get(p.id); if (!n) { n = makePostNode(p); postNodes.set(p.id, n); }
    updatePostNode(n, p);
    const want = prev ? prev.nextSibling : list.firstChild; if (want !== n) list.insertBefore(n, want);
    prev = n; seen.add(p.id);
  }
  for (const [id, n] of postNodes) if (!seen.has(id)) { n.remove(); postNodes.delete(id); }
  $("#welcome").hidden = !!feedTag; $("#postForm").hidden = !me; $("#moreBtn").hidden = !more;
}
async function loadFeed() {
  const j = await api("/posts"); const oldest = j.posts.length ? j.posts[j.posts.length - 1].id : 0;
  const hadOlder = posts.some((p) => p.id < oldest) && j.more;
  posts = j.posts.concat(hadOlder ? posts.filter((p) => p.id < oldest) : []);
  if (!hadOlder) more = j.more;
  renderFeed();
}
$("#moreBtn").addEventListener("click", run(async () => { const j = await api("/posts?before=" + posts[posts.length - 1].id); posts = posts.concat(j.posts); more = j.more; renderFeed(); }));
$("#feedChips").addEventListener("click", (e) => { const b = e.target.closest(".chip"); if (!b) return; feedTag = b.dataset.t; $$("#feedChips .chip").forEach((c) => c.classList.toggle("on", c === b)); renderFeed(); });
$("#postForm").addEventListener("submit", run(async (e) => {
  e.preventDefault(); const text = $("#postText").value.trim(); if (!text) return;
  const b = $("#postBtn"); b.disabled = true;
  try { await api("/posts", { body: { text, tag: $("#postTag").value } }); $("#postText").value = ""; await loadFeed(); } finally { b.disabled = false; }
}));
$("#feedList").addEventListener("click", run(async (e) => {
  const b = e.target.closest("[data-act]"); if (!b || !me) return;
  const id = Number(b.closest(".post").dataset.id), p = posts.find((x) => x.id === id); if (!p) return;
  const act = b.dataset.act;
  if (act === "like") { await api(`/posts/${id}/like`, { method: "POST" }); await loadFeed(); }
  else if (act === "dm") openDM(p.uid, p.handle);
  else if (act === "del") { if (armed(b, "Tap again to delete")) { await api("/posts/" + id, { method: "DELETE" }); await loadFeed(); } }
  else if (act === "report") { if (armed(b, "Tap again to report")) await report("post", id); }
  else if (act === "block") { if (armed(b, "Tap again to block")) await block(p.uid, p.handle); }
}));
$("#feedList").addEventListener("submit", run(async (e) => {
  e.preventDefault(); const f = e.target.closest(".cform"); if (!f) return;
  const inp = $("input", f), text = inp.value.trim(); if (!text) return;
  inp.value = "";
  try { await api(`/posts/${f.closest(".post").dataset.id}/comments`, { body: { text } }); await loadFeed(); } catch (err) { inp.value = text; throw err; }
}));

/* ---------- driver hazard reports ---------- */
const ACTIVE_MS = 12 * 3600e3;
const alType = (id) => ALERT_TYPES.find((t) => t.id === id) || ALERT_TYPES[ALERT_TYPES.length - 1];
const alActive = (a) => !a.cleared && Date.now() - a.bump < ACTIVE_MS;
function hazardCard(a) {
  const t = alType(a.type), act = alActive(a);
  return `<div class="card alert ${t.sev}${act ? "" : " old"}" data-id="${a.id}"><span class="diamond ${t.sev === "warn" ? "" : t.sev}" aria-hidden="true"><i>${t.sev === "info" ? "i" : "!"}</i></span><div class="stack" style="flex:1;min-width:0;gap:6px">
    <div class="where">${esc(t.label)} &middot; ${esc(a.road)}${a.dir ? " " + esc(a.dir) : ""}, ${esc(a.state)} ${a.mm ? `<span class="mm">MILE ${esc(a.mm)}</span>` : ""}</div>
    ${a.note ? `<p>${esc(a.note)}</p>` : ""}
    <div class="small muted">${a.cleared ? "Cleared &middot; " : act ? "" : "Expired &middot; "}Reported by ${esc(a.handle)} ${ago(a.created)}${a.ok ? ` &middot; ${a.ok} ${a.ok === 1 ? "driver confirms" : "drivers confirm"}` : ""}</div>
    <div class="row">${act && me ? `<button class="btn${a.mine ? " on" : ""}" data-act="ok" type="button">${a.mine ? "You confirmed" : "Still there"}</button><button class="btn" data-act="clear" type="button">Cleared</button>` : ""}${a.lat != null ? `<button class="btn ghost" data-act="show" type="button">Show on map</button>` : ""}${me && a.uid !== me.id ? `<button class="btn ghost" data-act="report" type="button">Report</button>` : ""}</div>
  </div></div>`;
}
function renderHazards() {
  const st = $("#alFilter").value;
  const all = hazards.filter((a) => !st || a.state === st), act = all.filter(alActive), old = all.filter((a) => !alActive(a));
  $("#alertList").innerHTML = (act.length ? act.map(hazardCard).join("") : `<p class="card empty">No active driver reports${st ? " for " + esc(st) : ""}. Quiet out there, or nobody has called it in yet.</p>`) + (old.length ? `<h2 style="font-size:16px" class="muted">Cleared or expired, last 48 hours</h2>` + old.map(hazardCard).join("") : "");
  const live = hazards.filter(alActive);
  $("#strip").hidden = !live.length;
  if (live.length) { const a = live[0]; $("#stripText").innerHTML = `<b>${live.length} active driver ${live.length === 1 ? "report" : "reports"}.</b> Newest: ${esc(alType(a.type).label)}, ${esc(a.road)} ${esc(a.state)}, ${ago(a.bump)}`; }
  drawHazards();
}
async function loadHazards() { hazards = (await api("/hazards")).hazards; renderHazards(); }
$("#alFilter").addEventListener("change", renderHazards);
$("#alertForm").addEventListener("submit", run(async (e) => {
  e.preventDefault(); const pos = picked.hazard || {};
  await api("/hazards", { body: { type: $("#alType").value, road: $("#alRoad").value, state: $("#alState").value, dir: $("#alDir").value, mm: $("#alMM").value, note: $("#alNote").value, lat: pos.lat ?? null, lon: pos.lon ?? null } });
  e.target.reset(); setPicked("hazard", null); $("#alertBox").open = false; toast("Report sent. Thanks for calling it in."); await loadHazards();
}));
$("#alertList").addEventListener("click", run(async (e) => {
  const b = e.target.closest("[data-act]"); if (!b) return; const id = Number(b.closest(".alert").dataset.id), a = hazards.find((x) => x.id === id);
  if (b.dataset.act === "show") return flyTo(a.lat, a.lon);
  if (b.dataset.act === "report") { if (armed(b, "Tap again to report")) await report("hazard", id); return; }
  await api(`/hazards/${id}/${b.dataset.act === "ok" ? "confirm" : "clear"}`, { method: "POST" }); await loadHazards();
}));

/* ---------- places ---------- */
async function loadPlaces() { places = (await api("/places")).places; renderPlaces(); renderSchools(); }
$("#svcChips").addEventListener("click", (e) => { const b = e.target.closest(".chip"); if (!b) return; svcCat = b.dataset.c; $$("#svcChips .chip").forEach((c) => c.classList.toggle("on", c === b)); renderDir(); renderPlaces(); });
$("#svcState").addEventListener("change", renderPlaces);
$("#schState").addEventListener("change", renderSchools);
$("#placeForm").addEventListener("submit", run(async (e) => {
  e.preventDefault(); const pos = picked.place || {};
  await api("/places", { body: { cat: $("#plCat").value, name: $("#plName").value, city: $("#plCity").value, state: $("#plState").value, road: $("#plRoad").value, note: $("#plNote").value, lat: pos.lat ?? null, lon: pos.lon ?? null } });
  e.target.reset(); setPicked("place", null); $("#placeBox").open = false; toast("Spot added."); await loadPlaces();
}));
const placeClick = run(async (e) => {
  const b = e.target.closest("[data-act]"); if (!b) return; const id = Number(b.closest("[data-id]").dataset.id), p = places.find((x) => x.id === id);
  if (b.dataset.act === "showplace") flyTo(p.lat, p.lon);
  else if (b.dataset.act === "delplace") { if (armed(b, "Tap again to remove")) { await api("/places/" + id, { method: "DELETE" }); await loadPlaces(); } }
  else if (b.dataset.act === "repplace") { if (armed(b, "Tap again to report")) await report("place", id); }
});
$("#placeList").addEventListener("click", placeClick); $("#schList").addEventListener("click", placeClick);

/* ---------- location ---------- */
function getPos() {
  return new Promise((ok, no) => {
    if (!navigator.geolocation) return no(new Error("This device can't share its location. Pick the spot on the map instead."));
    navigator.geolocation.getCurrentPosition((p) => { lastPos = { lat: p.coords.latitude, lon: p.coords.longitude }; ok(lastPos); }, () => no(new Error("Couldn't get your location. Allow location for Mile Marker, or pick the spot on the map.")), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
}
function setPicked(kind, pos) {
  picked[kind] = pos;
  $(`.locrow[data-for="${kind}"] .loctext`).textContent = pos ? `Map pin set at ${pos.lat.toFixed(4)}, ${pos.lon.toFixed(4)}.` : "No map pin yet.";
}
$$(".locrow").forEach((row) => row.addEventListener("click", run(async (e) => {
  const b = e.target.closest("[data-loc]"); if (!b) return; const kind = row.dataset.for;
  if (b.dataset.loc === "gps") setPicked(kind, await getPos());
  else { pick = { kind, back: location.hash }; $("#pickBanner").hidden = false; location.hash = "map"; }
})));

/* ---------- map ---------- */
const LAYERS = [
  { id: "hazards", label: "Driver reports" }, { id: "wx", label: "Weather warnings" }, { id: "truckstop", label: "Truck stops", pin: "T" },
  { id: "rest", label: "Rest areas", pin: "R" }, { id: "shower", label: "Showers", pin: "S" }, { id: "repair", label: "Truck repair", pin: "W" },
  { id: "parking", label: "Truck parking", pin: "P" }, { id: "spots", label: "Driver spots" },
];
const POI_KINDS = ["truckstop", "rest", "shower", "repair", "parking"];
const POI_NAME = { truckstop: "Truck stop", rest: "Rest area", shower: "Showers", repair: "Truck repair", parking: "Truck parking" };
const layerOn = store.get("mm_layers", { hazards: 1, wx: 1, truckstop: 1, rest: 1, shower: 1, repair: 0, parking: 0, spots: 1 });
let map = null, groups = {}, pick = null, meMarker = null, poiTimer, config = null;
const pin = (cls, ch) => L.divIcon({ className: "", html: `<span class="pin ${cls}">${ch}</span>`, iconSize: [26, 26], iconAnchor: [13, 13], popupAnchor: [0, -12] });
async function showMap() {
  if (!window.L) { $("#mapNote").textContent = "The map couldn't load. Check your connection and reload."; return; }
  if (!map) {
    config = config || (await api("/config").catch(() => ({ tileUrl: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", tileAttribution: "&copy; OpenStreetMap contributors" })));
    const v = store.get("mm_view", { c: [39.5, -98.35], z: 4 });
    map = L.map("map", { worldCopyJump: true }).setView(v.c, v.z);
    L.tileLayer(config.tileUrl, { maxZoom: 18, attribution: config.tileAttribution }).addTo(map);
    for (const l of LAYERS) { groups[l.id] = L.layerGroup(); if (layerOn[l.id]) groups[l.id].addTo(map); }
    map.on("moveend", () => { const c = map.getCenter(); store.set("mm_view", { c: [c.lat, c.lng], z: map.getZoom() }); clearTimeout(poiTimer); poiTimer = setTimeout(refreshMap, 400); });
    map.on("click", (e) => {
      if (!pick) return;
      const p = pick; pick = null; $("#pickBanner").hidden = true;
      setPicked(p.kind, { lat: e.latlng.lat, lon: e.latlng.lng }); location.hash = p.back.slice(1) || "feed";
    });
    drawHazards(); drawPlaces();
  }
  setTimeout(() => { map.invalidateSize(); refreshMap(); }, 50);
}
$("#pickCancel").addEventListener("click", () => { const p = pick; pick = null; $("#pickBanner").hidden = true; if (p) location.hash = p.back.slice(1) || "feed"; });
function flyTo(lat, lon) { location.hash = "map"; setTimeout(() => map && map.setView([lat, lon], 12), 150); }
$("#layerChips").addEventListener("click", (e) => {
  const b = e.target.closest(".chip"); if (!b) return; const id = b.dataset.l;
  layerOn[id] = layerOn[id] ? 0 : 1; store.set("mm_layers", layerOn); b.classList.toggle("on", !!layerOn[id]); b.setAttribute("aria-pressed", !!layerOn[id]);
  if (map) { layerOn[id] ? groups[id].addTo(map) : groups[id].remove(); refreshMap(); }
});
$("#locateBtn").addEventListener("click", run(async () => {
  const p = await getPos(); if (!map) return;
  map.setView([p.lat, p.lon], 10);
  if (meMarker) meMarker.remove();
  meMarker = L.circleMarker([p.lat, p.lon], { radius: 8, color: "#fff", weight: 3, fillColor: "#1f5fa8", fillOpacity: 1 }).addTo(map).bindPopup("You are here");
}));
function drawHazards() {
  if (!map) return; const g = groups.hazards; g.clearLayers();
  for (const a of hazards) {
    if (a.lat == null || !alActive(a)) continue; const t = alType(a.type);
    L.marker([a.lat, a.lon], { icon: pin("pin-haz " + t.sev, t.sev === "info" ? "i" : "!"), zIndexOffset: 500 }).addTo(g)
      .bindPopup(`<b>${esc(t.label)}</b><br>${esc(a.road)}${a.dir ? " " + esc(a.dir) : ""}, ${esc(a.state)}${a.mm ? " mile " + esc(a.mm) : ""}${a.note ? "<br>" + esc(a.note) : ""}<br><span class="muted">${esc(a.handle)}, ${ago(a.created)}</span>`);
  }
}
function drawPlaces() {
  if (!map) return; const g = groups.spots; g.clearLayers();
  for (const p of places) {
    if (p.lat == null) continue;
    L.marker([p.lat, p.lon], { icon: pin("pin-spot", "&#9733;") }).addTo(g).bindPopup(`<b>${esc(p.name)}</b><br>${esc(catLabel(p.cat))} &middot; ${esc(p.city)}, ${esc(p.state)}${p.note ? "<br>" + esc(p.note) : ""}<br><span class="muted">Recommended by ${esc(p.handle)}</span>`);
  }
}
const SEV_COLOR = { Extreme: "#bf2a1f", Severe: "#bf2a1f", Moderate: "#f5b400", Minor: "#1f5fa8", Unknown: "#59625d" };
async function refreshMap() {
  if (!map || !$("#v-map").classList.contains("on")) return;
  const b = map.getBounds(), bbox = [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map((n) => n.toFixed(3)).join(",");
  const notes = [];
  if (layerOn.wx) {
    try {
      const { alerts } = await api("/weather/alerts?bbox=" + bbox); groups.wx.clearLayers();
      for (const a of alerts) L.geoJSON(a.geometry, { style: { color: SEV_COLOR[a.severity] || SEV_COLOR.Unknown, weight: 2, fillOpacity: 0.22 } }).addTo(groups.wx)
        .bindPopup(`<b>${esc(a.event)}</b><br>${esc(a.area)}${a.ends ? "<br>Until " + esc(when(a.ends)) : ""}${a.instruction ? "<br><br>" + esc(a.instruction) : ""}`);
    } catch (e) { notes.push(e.message); }
  }
  const want = POI_KINDS.filter((k) => layerOn[k]);
  if (want.length) {
    if (map.getZoom() < 9) notes.push("Zoom in to see truck stops, rest areas and showers.");
    else try {
      const { poi } = await api("/poi?bbox=" + bbox);
      for (const k of POI_KINDS) groups[k].clearLayers();
      for (const p of poi) {
        // A truck stop that has showers also counts for the Showers layer.
        const kinds = p.kind === "truckstop" && p.showers ? ["truckstop", "shower"] : [p.kind];
        const k = kinds.find((x) => layerOn[x]); if (!k) continue;
        L.marker([p.lat, p.lon], { icon: pin("pin-" + p.kind, LAYERS.find((l) => l.id === p.kind).pin) }).addTo(groups[k])
          .bindPopup(`<b>${esc(p.name || POI_NAME[p.kind])}</b><br>${esc(POI_NAME[p.kind])}${p.showers ? " &middot; showers" : ""}${p.hours ? "<br>Hours: " + esc(p.hours) : ""}${p.phone ? "<br>" + esc(p.phone) : ""}${p.site ? `<br><a href="${esc(p.site)}" target="_blank" rel="noopener">Website</a>` : ""}<br><a href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}" target="_blank" rel="noopener">Directions</a>`);
      }
    } catch (e) { notes.push(e.message); }
  }
  $("#mapNote").textContent = notes.join(" ") || "Shaded areas are active weather warnings. Map data from OpenStreetMap; call ahead before counting on a stop.";
}

/* ---------- live weather ---------- */
function wxCard(a) {
  const sev = a.severity === "Extreme" || a.severity === "Severe" ? "crit" : a.severity === "Moderate" ? "warn" : "info";
  return `<details class="card alert ${sev} wx"><summary><span class="where">${esc(a.event)}</span> <span class="pill">${esc(a.severity)}</span><span class="small muted wxarea">${esc(a.area)}${a.ends ? " &middot; until " + esc(when(a.ends)) : ""}</span></summary><div class="stack small">${a.headline ? `<p><b>${esc(a.headline)}</b></p>` : ""}<p class="pre">${esc(a.description)}</p>${a.instruction ? `<p class="pre"><b>What to do:</b> ${esc(a.instruction)}</p>` : ""}</div></details>`;
}
function renderWx(alerts, label) {
  $("#wxList").innerHTML = alerts.length ? alerts.map(wxCard).join("") : `<p class="empty">No active weather alerts ${esc(label)}.</p>`;
}
async function loadWxState(st) {
  if (!st) return; $("#wxList").innerHTML = `<p class="empty">Loading alerts for ${esc(st)}.</p>`;
  try { renderWx((await api("/weather/alerts?state=" + st)).alerts, "in " + st); } catch (e) { $("#wxList").innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
}
$("#wxState").addEventListener("change", (e) => { store.set("mm_state", e.target.value); $("#forecast").hidden = true; loadWxState(e.target.value); });
$("#wxNear").addEventListener("click", run(async () => {
  const p = await getPos(), qs = `lat=${p.lat.toFixed(4)}&lon=${p.lon.toFixed(4)}`;
  $("#wxList").innerHTML = `<p class="empty">Loading weather for your location.</p>`;
  const [fc, al] = await Promise.allSettled([api("/weather/forecast?" + qs), api("/weather/alerts?" + qs)]);
  if (al.status === "fulfilled") renderWx(al.value.alerts, "where you are"); else $("#wxList").innerHTML = `<p class="empty">${esc(al.reason.message)}</p>`;
  if (fc.status === "fulfilled") {
    const f = fc.value, html = `<h3>${esc(f.place || "Your location")}</h3><div class="fc">${f.periods.map((x) => `<div class="fcp"><b>${esc(x.name)}</b><span class="temp">${esc(x.temp)}&deg;${esc(x.unit)}</span><span>${esc(x.short)}</span><span class="muted">Wind ${esc(x.wind)}</span></div>`).join("")}</div>`;
    $("#forecast").innerHTML = html; $("#forecast").hidden = false;
    const n = f.periods[0]; if (n) $("#railWx").innerHTML = `<b>${esc(f.place)}</b><br>${esc(n.name)}: ${esc(n.temp)}&deg;${esc(n.unit)}, ${esc(n.short)}. Wind ${esc(n.wind)}.`;
  } else toast(fc.reason.message);
}));

/* ---------- chat ---------- */
function renderConvs() {
  $("#convList").innerHTML = !me ? `<p class="small muted pad">Sign in to message drivers privately.</p>` : convs.length ? convs.map((c) => `<button class="item${chat.kind === "dm" && chat.id === c.uid ? " on" : ""}" data-peer="${c.uid}" data-name="${esc(c.handle)}" type="button">${plaque(c.handle)}<span class="t"><b>${esc(c.handle)}</b><span>${esc((c.from_id === me.id ? "You: " : "") + c.text)}</span></span>${c.unread ? '<span class="dot" aria-label="Unread"></span>' : ""}</button>`).join("") : `<p class="small muted pad">No private messages yet. Find a driver below or tap Message on a post.</p>`;
  $$("#roomList .item").forEach((b) => b.classList.toggle("on", chat.kind === "room" && chat.id === b.dataset.room));
  const n = convs.filter((c) => c.unread).length, b = $("#chatBadge"); b.hidden = !n; b.textContent = n;
}
async function loadConvs() { if (!me) return; convs = (await api("/dm")).conversations; renderConvs(); }
function msgHtml(m, mine, handle, room) {
  return `<div class="msg${mine ? " me" : ""}" data-id="${m.id}">${mine ? "" : plaque(handle, 1)}<div class="bub">${mine ? "" : `<b>${esc(handle)}</b>`}${esc(m.text)}<time>${clock(m.created)}${room && !mine ? ` <button class="flag" data-act="flag" type="button">Report</button>` : ""}</time></div></div>`;
}
function renderThread(stick) {
  const box = $("#msgs"), near = stick || box.scrollHeight - box.scrollTop - box.clientHeight < 80; let h = "";
  const isDm = chat.kind === "dm";
  $("#thReport").hidden = $("#thBlock").hidden = !(isDm && me);
  if (!isDm) {
    const r = ROOMS.find((x) => x.id === chat.id) || ROOMS[0];
    $("#thTitle").textContent = r.name; $("#thSub").textContent = r.sub + ". Everyone on the network can read this room.";
    h = !me ? `<p class="empty">Sign in to join the room.</p>` : roomMsgs.length ? roomMsgs.map((m) => msgHtml(m, m.uid === me.id, m.handle, 1)).join("") : `<p class="empty">Nobody's keyed up yet. Break the silence.</p>`;
    $("#chatInput").placeholder = "Message " + r.name;
  } else {
    const name = (dmDriver && dmDriver.handle) || chat.name || "Driver";
    $("#thTitle").textContent = name; $("#thSub").textContent = "Private. Only you and " + name + " can read this.";
    $("#thBlock").textContent = dmBlocked ? "Unblock" : "Block";
    h = dmMsgs.length ? dmMsgs.map((m) => msgHtml(m, m.from_id === me.id, name)).join("") : `<p class="empty">Say hello. This conversation is private.</p>`;
    $("#chatInput").placeholder = "Private message to " + name;
  }
  box.innerHTML = h; $("#chatForm").hidden = !me || (isDm && dmBlocked);
  if (near) box.scrollTop = box.scrollHeight;
}
async function openThread() {
  renderConvs();
  if (!me) return renderThread();
  try {
    if (chat.kind === "room") roomMsgs = (await api(`/rooms/${chat.id}/messages`)).messages;
    else { const j = await api("/dm/" + chat.id); dmMsgs = j.messages; dmDriver = j.driver; dmBlocked = j.blocked; loadConvs(); }
  } catch (e) { toast(e.message); }
  renderThread(true);
}
function openRoom(id) { chat = { kind: "room", id }; $("#chatBox").classList.add("open"); if (location.hash !== "#chat") location.hash = "chat"; else openThread(); }
function openDM(id, name) {
  if (!me || id === me.id) return;
  chat = { kind: "dm", id, name }; dmMsgs = []; dmDriver = null; dmBlocked = false; $("#chatBox").classList.add("open");
  if (location.hash !== "#chat") location.hash = "chat"; else openThread();
}
$("#roomList").addEventListener("click", (e) => { const b = e.target.closest(".item"); if (b) openRoom(b.dataset.room); });
const peerClick = (e) => { const b = e.target.closest(".item"); if (b) openDM(Number(b.dataset.peer), b.dataset.name); };
$("#convList").addEventListener("click", peerClick); $("#driverResults").addEventListener("click", peerClick);
$("#chatBack").addEventListener("click", () => $("#chatBox").classList.remove("open"));
$("#rookieRoom").addEventListener("click", (e) => { e.preventDefault(); openRoom("rookie"); });
let qT;
$("#driverQ").addEventListener("input", (e) => {
  clearTimeout(qT); const s = e.target.value.trim();
  qT = setTimeout(run(async () => {
    if (!me) { $("#driverResults").innerHTML = `<p class="small muted pad">Sign in to find drivers.</p>`; return; }
    if (!s) { $("#driverResults").innerHTML = ""; return; }
    const { drivers } = await api("/drivers?q=" + encodeURIComponent(s));
    $("#driverResults").innerHTML = drivers.length ? drivers.map((d) => `<button class="item" data-peer="${d.id}" data-name="${esc(d.handle)}" type="button">${plaque(d.handle)}<span class="t"><b>${esc(d.handle)}</b><span>${esc([d.rig, d.base].filter(Boolean).join(" · ") || "Driver")}</span></span></button>`).join("") : `<p class="small muted pad">No driver by that handle.</p>`;
  }), 250);
});
$("#chatForm").addEventListener("submit", run(async (e) => {
  e.preventDefault(); const inp = $("#chatInput"), text = inp.value.trim(); if (!text || !me) return;
  inp.value = "";
  try {
    const { msg } = await api(chat.kind === "room" ? `/rooms/${chat.id}/messages` : "/dm/" + chat.id, { body: { text } });
    addMsg(chat.kind === "room" ? roomMsgs : dmMsgs, msg); renderThread(true);
    if (chat.kind === "dm") loadConvs();
  } catch (err) { inp.value = text; throw err; }
}));
function addMsg(list, msg) { if (!list.some((m) => m.id === msg.id)) list.push(msg); }
$("#msgs").addEventListener("click", run(async (e) => { const b = e.target.closest('[data-act="flag"]'); if (b && armed(b, "Tap again")) await report("room", Number(b.closest(".msg").dataset.id)); }));
$("#thReport").addEventListener("click", run(async (e) => { if (armed(e.currentTarget, "Tap again to report")) await report("user", chat.id); }));
$("#thBlock").addEventListener("click", run(async (e) => {
  if (!dmBlocked && !armed(e.currentTarget, "Tap again to block")) return;
  const j = await api("/blocks/" + chat.id, { method: "POST" }); dmBlocked = j.blocked; renderThread(); loadConvs(); loadFeed();
}));

/* ---------- live updates ---------- */
let es = null; const pending = {};
const soon = (key, fn) => { clearTimeout(pending[key]); pending[key] = setTimeout(run(fn), 300); };
function connectEvents() {
  if (es || !me || !window.EventSource) return;
  es = new EventSource("/api/events");
  es.onmessage = (e) => {
    let ev; try { ev = JSON.parse(e.data); } catch { return; }
    if (ev.t === "feed") soon("feed", loadFeed);
    else if (ev.t === "hazards") soon("hazards", loadHazards);
    else if (ev.t === "places") soon("places", loadPlaces);
    else if (ev.t === "room") { if (chat.kind === "room" && chat.id === ev.room) { addMsg(roomMsgs, ev.msg); renderThread(); } }
    else if (ev.t === "dm") {
      const open = chat.kind === "dm" && chat.id === ev.with && $("#v-chat").classList.contains("on");
      if (open) { addMsg(dmMsgs, ev.msg); renderThread(); if (ev.msg.from_id !== me.id) soon("thread", openThread); }
      soon("convs", loadConvs);
    }
  };
}

/* ---------- boot ---------- */
async function boot() {
  initStatic(); route();
  try { me = (await api("/me")).user; } catch { toast("Can't reach Mile Marker right now. Showing what works offline."); }
  renderMe();
  await Promise.allSettled([loadFeed(), loadHazards(), loadPlaces(), loadConvs()]);
  if (me) { connectEvents(); if ($("#v-chat").classList.contains("on")) openThread(); }
  const st = store.get("mm_state", ""); if (st) { $("#wxState").value = st; loadWxState(st); }
  setInterval(() => {
    renderHazards();
    if (!document.activeElement || !document.activeElement.closest("#feedList")) renderFeed();
    if (!me) { loadFeed().catch(() => {}); loadHazards().catch(() => {}); }
  }, 60000);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
}
boot();
