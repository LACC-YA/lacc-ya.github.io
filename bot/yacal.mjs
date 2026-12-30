#!/usr/bin/env node
// yacal — command-line access to the LA Central Young Adult calendar (https://lacc-ya.github.io)
// for a bot account (Stephen). Needs Node 18+; no packages to install.
//
// Sign-in: set YACAL_EMAIL and YACAL_PASSWORD, or put {"email": "...", "password": "..."}
// in ~/.config/yacal.json (chmod 600). Reading needs no sign-in.
//
//   node yacal.mjs list [--from 2027-01-01] [--to 2027-01-31]   events in a date range (default: next 60 days)
//   node yacal.mjs get <id>
//   node yacal.mjs add '<json>'            e.g. '{"title":"YA Fellowship","date":"2027-01-09","start":"18:00","category":"Young Adults"}'
//   node yacal.mjs edit <id> '<json>'      only the fields to change; a church event (id c_...) gets an edited copy
//   node yacal.mjs delete <id> [--date YYYY-MM-DD]   --date skips just that day of a repeating event
//   node yacal.mjs help
// Add --dry to add/edit/delete to print what would be written without writing.
// Every change shows up in the site's Change history as "stephen", where Noah can bring it back.
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { randomBytes } from "node:crypto";

const PROJECT = "lacc-ya-calendar", API_KEY = "AIzaSyAXdWH9ZLdZOnlZHGbVn3HZ3syfKtUrtBc";
const SITE = "https://lacc-ya.github.io";
const DB = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const CATEGORIES = ["Bible Seminar", "Church", "Young Adults", "College Ministry", "Details", "STAFF"];
const GROUPS = ["Salt", "Light"]; // optional, mostly for duties; "YA" (the old everyone group) is still accepted and means no group
const RULES = { d1: "every day", w1: "every week", w2: "every 2 weeks", w3: "every 3 weeks", w4: "every 4 weeks", m1: "every month (same date)", mw: "every month (same weekday, e.g. 2nd Sat)", y1: "every year" };
const FIELDS = ["title", "date", "endDate", "allDay", "start", "end", "groups", "kind", "category", "who", "location", "notes", "repeat"];

// ---------- args ----------
const argv = process.argv.slice(2);
const flags = {}, pos = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) { const k = argv[i].slice(2); flags[k] = argv[i + 1] && !argv[i + 1].startsWith("--") && k !== "dry" ? argv[++i] : true; }
  else pos.push(argv[i]);
}
const [cmd, ...rest] = pos;
const out = x => console.log(JSON.stringify(x, null, 2));
const fail = msg => { console.error("Error: " + msg); process.exit(1); };

// ---------- Firestore value conversion ----------
function toVal(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toVal) } };
  return { mapValue: { fields: toFields(v) } };
}
const toFields = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, toVal(v)]));
function fromVal(v) {
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("stringValue" in v) return v.stringValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromVal);
  if ("mapValue" in v) return fromFields(v.mapValue.fields || {});
  return null;
}
const fromFields = f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, fromVal(v)]));
const docOf = d => ({ id: d.name.split("/").pop(), ...fromFields(d.fields || {}) });

// ---------- auth ----------
let session = null;
async function signIn() {
  if (session) return session;
  let email = process.env.YACAL_EMAIL, password = process.env.YACAL_PASSWORD;
  const cfg = `${homedir()}/.config/yacal.json`;
  if ((!email || !password) && existsSync(cfg)) ({ email, password } = JSON.parse(readFileSync(cfg, "utf8")));
  if (!email || !password) fail("not signed in: set YACAL_EMAIL and YACAL_PASSWORD (or ~/.config/yacal.json)");
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  const j = await r.json();
  if (!r.ok) fail("sign-in failed: " + (j.error?.message || r.status));
  return (session = { token: j.idToken, email: j.email });
}
async function api(path, opts = {}, auth = false) {
  const headers = { "content-type": "application/json" };
  if (auth) headers.authorization = "Bearer " + (await signIn()).token;
  const r = await fetch(path.startsWith("http") ? path : DB + path, { ...opts, headers });
  const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = j.error?.message || String(r.status);
    fail(/PERMISSION_DENIED|insufficient permissions/i.test(m) ? "permission denied: this account is not allowed to change the calendar (check the Firestore rules)" : m);
  }
  return j;
}
const newId = () => { const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"; return [...randomBytes(20)].map(b => a[b % 62]).join(""); };

// ---------- data ----------
// Keep this in step with the copies in app.js, scripts/names.mjs and bot/yacal.mjs.
// Salt / Light start on Sunday 1/3/2027. All of 2026 and Saturday 1/2/2027 stay Faith / Love.
// Group tags are always Salt / Light inside (colors, filters); the names people read follow the date.
const NEW_NAMES_FROM = "2027-01-03";
const NEW_NAME = { faith: "Salt", love: "Light" };
const OLD_NAME = { salt: "Faith", light: "Love" };
const namesOn = date => date && date < NEW_NAMES_FROM ? OLD_NAME : NEW_NAME;
const groupText = (s, names) => {
  if (typeof s !== "string") return s;
  const any = Object.keys(names).join("|"), swap = g => names[g.toLowerCase()];
  return s
    .replace(new RegExp(`^((?:sun(?:day)?\\s*)?(?:cook|clean)ing\\s*[-–:]\\s*(?:all\\s+)?)(${any})\\b`, "i"), (m, a, g) => a + swap(g))
    .replace(new RegExp(`\\b(${any})(?=\\s+(?:group|brothers|sisters)\\b|\\s*\\((?:b|s|all)\\))`, "gi"), m => swap(m))
    .replace(new RegExp(`^(\\s*(?:all\\s+)?)(${any})(\\s*(?:all\\s*)?)$`, "i"), (m, a, g, z) => a + swap(g) + z);
};
const newNames = ev => !ev ? ev : { ...ev, title: groupText(ev.title, namesOn(ev.date)),
  ...(ev.who ? { who: groupText(ev.who, namesOn(ev.date)) } : {}),
  ...(Array.isArray(ev.groups) ? { groups: ev.groups.map(g => NEW_NAME[String(g).toLowerCase()] || g) } : {}) };
// To keep database reads low, start from the saved copy the site publishes and ask only for what changed since
// (see sync.js). Deleted events stay in the database as { gone: true } markers, so everyone hears about them.
const GONE = { title: "Deleted", date: "2000-01-01", groups: [], kind: "event", deleted: true, gone: true };
async function ownEvents() {
  const list = new Map();
  const saved = await fetch(`${SITE}/backups/events.json?t=${Date.now()}`).then(r => r.ok ? r.json() : null).catch(() => null);
  const since = saved?.events && saved.asOf;
  if (since) saved.events.forEach(e => list.set(e.id, newNames(e)));
  const where = since ? { where: { fieldFilter: { field: { fieldPath: "updatedAt" }, op: "GREATER_THAN", value: { timestampValue: since } } } } : {};
  const res = await api(":runQuery", { method: "POST", body: JSON.stringify({ structuredQuery: { from: [{ collectionId: "events" }], ...where } }) });
  for (const { document } of res) {
    if (!document) continue;
    const e = docOf(document);
    e.gone ? list.delete(e.id) : list.set(e.id, newNames(e));
  }
  return [...list.values()];
}
async function churchEvents() {
  try { const r = await fetch(`${SITE}/church-events.json?t=${Date.now()}`); return r.ok ? ((await r.json()).events || []).map(newNames) : []; }
  catch { return []; }
}
async function getOwn(id) {
  const r = await fetch(`${DB}/events/${encodeURIComponent(id)}`);
  const e = r.ok ? docOf(await r.json()) : null;
  return e && !e.gone ? newNames(e) : null;
}
// What the site shows: own events (minus deleted markers) + church events that weren't replaced.
async function visible() {
  const [own, church] = await Promise.all([ownEvents(), churchEvents()]);
  const replaced = new Set(own.filter(e => e.replaces).map(e => e.replaces));
  return [...own.filter(e => !e.deleted), ...church.filter(c => !replaced.has(c.id)).map(c => ({ ...c, source: "church" }))];
}

// ---------- validation ----------
const isDate = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + "T00:00"));
const isTime = s => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
function normalize(ev) {
  const unknown = Object.keys(ev).filter(k => !FIELDS.includes(k) && !["replaces", "deleted", "source", "seriesId"].includes(k));
  if (unknown.length) fail(`unknown field(s): ${unknown.join(", ")}. Allowed: ${FIELDS.join(", ")}`);
  if (typeof ev.title !== "string" || !ev.title.trim() || ev.title.length > 200) fail("title is required (max 200 characters)");
  ev.title = ev.title.trim();
  ev = newNames(ev); // "Faith" and "Love" are still accepted and saved as Salt and Light
  if (!isDate(ev.date)) fail("date must be YYYY-MM-DD");
  if (ev.endDate != null && ev.endDate !== "") { if (!isDate(ev.endDate)) fail("endDate must be YYYY-MM-DD"); if (ev.endDate < ev.date) fail("endDate is before date"); if (ev.endDate === ev.date) ev.endDate = null; }
  else ev.endDate = null;
  for (const k of ["start", "end"]) { if (ev[k] === "" || ev[k] === undefined) ev[k] = null; if (ev[k] != null && !isTime(ev[k])) fail(`${k} must be 24-hour HH:MM, e.g. 19:30`); }
  if (ev.end && !ev.start) fail("end time needs a start time");
  ev.allDay = !ev.start;
  if (ev.allDay) ev.end = null;
  ev.groups = ev.groups ?? [];
  if (Array.isArray(ev.groups) && ev.groups.includes("YA")) ev.groups = [];
  if (!Array.isArray(ev.groups) || ev.groups.some(g => !GROUPS.includes(g))) fail(`groups must be a list from ${GROUPS.join(", ")}`);
  ev.kind = ev.kind ?? "event";
  if (!["event", "duty"].includes(ev.kind)) fail('kind must be "event" or "duty" (duty = a person\'s assignment, shown under events)');
  ev.category = ev.category ?? (ev.kind === "duty" ? "Details" : "Young Adults");
  if (!CATEGORIES.includes(ev.category)) fail(`category must be one of: ${CATEGORIES.join(", ")}`);
  for (const k of ["who", "location", "notes"]) { if (ev[k] == null || ev[k] === "") ev[k] = null; else if (typeof ev[k] !== "string") fail(`${k} must be text`); }
  if (ev.repeat == null || ev.repeat === "none") ev.repeat = null;
  else {
    if (typeof ev.repeat === "string") ev.repeat = { rule: ev.repeat };
    if (!RULES[ev.repeat.rule]) fail(`repeat.rule must be one of: ${Object.keys(RULES).join(", ")}`);
    if (ev.repeat.until != null && !isDate(ev.repeat.until)) fail("repeat.until must be YYYY-MM-DD or null (never ends)");
    ev.repeat = { rule: ev.repeat.rule, until: ev.repeat.until || null, exdates: ev.repeat.exdates || [] };
  }
  return ev;
}
const strip = e => { const { id, updatedAt, updatedBy, source, ...r } = e; return r; };
const parseJson = s => { if (!s) fail("missing JSON argument"); try { return JSON.parse(s); } catch (e) { fail("bad JSON: " + e.message); } };

// ---------- writing (event change + history entry in one commit) ----------
async function commit(label, changes) {
  if (flags.dry) { out({ dryRun: true, label, changes }); return; }
  const { email } = await signIn();
  const base = `projects/${PROJECT}/databases/(default)/documents`;
  const writes = [];
  for (const c of changes) {
    writes.push({ update: { name: `${base}/events/${c.id}`, fields: toFields({ ...(c.type === "remove" ? GONE : c.after), updatedBy: email }) },
      updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }] });
  }
  writes.push({ update: { name: `${base}/history/${newId()}`, fields: toFields({ label, changes, count: changes.length, by: email }) },
    updateTransforms: [{ fieldPath: "at", setToServerValue: "REQUEST_TIME" }] });
  await api(`https://firestore.googleapis.com/v1/${base}:commit`, { method: "POST", body: JSON.stringify({ writes }) }, true);
}
const pretty = e => `${e.title} on ${e.date}${e.endDate ? "–" + e.endDate : ""}`;

// ---------- commands ----------
async function list() {
  const pad = n => String(n).padStart(2, "0"), d = new Date(), ymd = x => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
  const from = flags.from || ymd(d), to = flags.to || ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 60));
  if (!isDate(from) || !isDate(to)) fail("--from/--to must be YYYY-MM-DD");
  const all = await visible();
  const hit = all.filter(e => {
    const end = e.endDate || e.date;
    if (e.repeat && e.repeat.rule) return e.date <= to && (!e.repeat.until || e.repeat.until >= from);
    return e.date <= to && end >= from;
  }).sort((a, b) => a.date.localeCompare(b.date) || (a.start || "").localeCompare(b.start || ""));
  out({ from, to, note: "Repeating events are listed once with their repeat rule; their date is the first occurrence.",
    events: hit.map(e => ({ id: e.id, title: e.title, date: e.date, endDate: e.endDate || null, start: e.start || null, end: e.end || null,
      category: e.category || null, groups: e.groups, kind: e.kind, who: e.who || null, location: e.location || null, notes: e.notes || null,
      repeat: e.repeat || null, source: e.source === "church" ? "church calendar (read-only original; edit makes a copy)" : "YA calendar" })) });
}
async function find(id) {
  if (!id) fail("missing event id");
  if (id.startsWith("c_")) {
    const own = await ownEvents(), copy = own.find(e => e.replaces === id);
    const orig = (await churchEvents()).find(c => c.id === id);
    if (!orig && !copy) fail("no church event with id " + id);
    return { church: orig, copy };
  }
  const ev = await getOwn(id);
  if (!ev) fail("no event with id " + id + " (use list to see ids)");
  return { ev };
}
async function add() {
  const ev = normalize(parseJson(rest[0]));
  const id = newId();
  await commit(`Added ${ev.title}`, [{ type: "add", id, before: null, after: ev }]);
  if (!flags.dry) out({ ok: true, id, added: pretty(ev) });
}
async function edit() {
  const [id, json] = rest, changes = parseJson(json);
  if ("id" in changes) fail("can't change an event's id");
  const { ev, church, copy } = await find(id);
  if (church || copy) {
    if (copy) { // already has an edited copy: edit that copy
      const after = normalize({ ...strip(copy), ...changes, replaces: id, deleted: undefined });
      delete after.deleted;
      await commit(`Edited ${after.title}`, [{ type: "update", id: copy.id, before: strip(copy), after }]);
      if (!flags.dry) out({ ok: true, id: copy.id, edited: pretty(after) });
    } else {
      const { id: _i, source, ...orig } = church;
      const after = normalize({ ...orig, ...changes, repeat: null, replaces: id });
      const nid = newId();
      await commit(`Edited ${after.title}`, [{ type: "add", id: nid, before: null, after }]);
      if (!flags.dry) out({ ok: true, id: nid, edited: pretty(after), note: "church event replaced by an edited copy" });
    }
    return;
  }
  const after = normalize({ ...strip(ev), ...changes });
  await commit(`Edited ${after.title}`, [{ type: "update", id, before: strip(ev), after }]);
  if (!flags.dry) out({ ok: true, id, edited: pretty(after) });
}
async function del() {
  const [id] = rest;
  const { ev, church, copy } = await find(id);
  if (church || copy) {
    if (copy?.deleted) return out({ ok: true, note: "already deleted" });
    const src = copy || church;
    const { id: _i, source, updatedAt, updatedBy, ...base } = src;
    const after = { ...base, repeat: null, replaces: id, deleted: true };
    if (copy) await commit(`Deleted ${src.title}`, [{ type: "update", id: copy.id, before: strip(copy), after }]);
    else await commit(`Deleted ${src.title}`, [{ type: "add", id: newId(), before: null, after }]);
    if (!flags.dry) out({ ok: true, deleted: pretty(src), note: "church event hidden on the YA calendar; Noah can bring it back from Change history" });
    return;
  }
  if (flags.date) {
    if (!ev.repeat?.rule) fail("--date only works on repeating events");
    if (!isDate(flags.date)) fail("--date must be YYYY-MM-DD");
    const after = { ...strip(ev), repeat: { ...ev.repeat, exdates: [...new Set([...(ev.repeat.exdates || []), flags.date])] } };
    await commit(`Removed ${ev.title} on ${flags.date}`, [{ type: "update", id, before: strip(ev), after }]);
    if (!flags.dry) out({ ok: true, removed: `${ev.title} on ${flags.date} (rest of the series kept)` });
    return;
  }
  await commit(`Deleted ${ev.title}`, [{ type: "remove", id, before: strip(ev), after: null }]);
  if (!flags.dry) out({ ok: true, deleted: pretty(ev) + (ev.repeat?.rule ? " (whole repeating series)" : "") });
}
function help() {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").filter(l => l.startsWith("//")).slice(0, 16).map(l => l.slice(3)).join("\n"));
  console.log(`\nFields: title (required), date (YYYY-MM-DD, required), endDate (multi-day), start/end (24h HH:MM; leave out = all day),
  category (${CATEGORIES.join(" | ")}), groups (list of ${GROUPS.join(", ")}; optional, mostly for duties),
  kind ("event" | "duty"), who, location, notes,
  repeat ({"rule": "${Object.keys(RULES).join('" | "')}", "until": "YYYY-MM-DD" or null for never})`);
}

const cmds = { list, get: async () => out(await find(rest[0])), add, edit, delete: del, help };
if (!cmds[cmd]) { help(); process.exit(cmd ? 1 : 0); }
await cmds[cmd]();
