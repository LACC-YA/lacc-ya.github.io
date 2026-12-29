// Wakes Noah's OpenBot bots only when the YA calendar gives them real work.
// Runs hourly from .github/workflows/notify-bots.yml. Reads the same data the site shows:
// church-events.json + the public Firestore "events" collection (repeating events expanded the same way app.js does).
//
// Signals (signed OpenBot webhooks; each has a fixed delivery ID, so a repeat is ignored by OpenBot):
//   Stephen  - calendar_changed       when events in the next ~4 months were added, removed or changed
//   Baruch   - staff_meeting_prep     8 PM the night before a weekday YA staff meeting (2027+)
//              staff_meeting_wrapup   9 AM the morning after it
//              first_saturday_nudge   Wednesday noon before each 1st Saturday (2027+)
//   Nehemiah - event_kickoff          special event 28 days or fewer away (2027+)
//              event_update           Mondays 8 AM, and daily 8 AM in the final 7 days
//              event_after            8 AM the day after it ends
//              event_removed          a kicked-off event disappeared from the calendar
//
// Usage: node scripts/notify-bots.mjs <state.json>   (env: STEPHEN_SECRET, BARUCH_SECRET, NEHEMIAH_SECRET;
//        DRY_RUN=1 prints instead of sending; NOW=2027-01-05T20:30 fakes the Los Angeles time for tests)
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { newNames } from "./names.mjs";
import { createHmac } from "node:crypto";

const STATE = process.argv[2] || "state.json";
const PROJECT = "lacc-ya-calendar", API_KEY = "AIzaSyAXdWH9ZLdZOnlZHGbVn3HZ3syfKtUrtBc";
const START_2027 = "2027-01-01";
const BOTS = {
       stephen: { url: "https://signal.openbot.run/v1/webhooks/0f48ae50-8dd9-4a84-af30-d0fc67d33f73", secret: process.env.STEPHEN_SECRET },
     baruch: { url: "https://signal.openbot.run/v1/webhooks/21e30a35-9f90-4ed8-8541-a00303fe9f13", secret: process.env.BARUCH_SECRET },
     nehemiah: { url: "https://signal.openbot.run/v1/webhooks/3c10e643-5f48-4d17-8f8e-5e1221f353f1", secret: process.env.NEHEMIAH_SECRET },
};
const DRY = !!process.env.DRY_RUN;

// ---------- dates (Los Angeles) ----------
const pad = n => String(n).padStart(2, "0");
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, d.getDate());
const dayIdx = (a, b) => Math.round((parse(typeof a === "string" ? a : ymd(a)) - b) / 864e5);
function laNow() {
  if (process.env.NOW) { const [d, t = "00:00"] = process.env.NOW.split("T"); return { date: d, hour: +t.split(":")[0], dow: parse(d).getDay() }; }
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false, weekday: "short" }).formatToParts(new Date()).map(x => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, hour: p.hour === "24" ? 0 : +p.hour, dow: parse(date).getDay() };
}
const now = laNow(), today = parse(now.date);
const WIN_FROM = ymd(addDays(today, -10)), WIN_TO = ymd(addDays(today, 120));

// ---------- repeating events (same rules as app.js) ----------
const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();
function nthInfo(d) { const n = Math.ceil(d.getDate() / 7); return { n: d.getDate() + 7 > daysIn(d.getFullYear(), d.getMonth()) ? 5 : n, dow: d.getDay() }; }
function stepDate(base, rule, i) {
  if (rule === "d1") return addDays(base, i);
  if (rule[0] === "w") return addDays(base, 7 * +rule[1] * i);
  if (rule === "m1") return addMonths(base, i);
  if (rule === "y1") return addMonths(base, 12 * i);
  if (rule === "mw") {
    const { n, dow } = nthInfo(base), y = base.getFullYear(), m = base.getMonth() + i, first = new Date(y, m, 1);
    if (n >= 5) { const last = new Date(y, m + 1, 0); return addDays(last, -((last.getDay() - dow + 7) % 7)); }
    return addDays(first, ((dow - first.getDay() + 7) % 7) + 7 * (n - 1));
  }
  return base;
}
const isMulti = ev => ev.endDate && ev.endDate > ev.date;
function occurrences(ev, from, to) {
  const r = ev.repeat, base = parse(ev.date), out = [];
  const span = isMulti(ev) ? dayIdx(ev.endDate, base) : 0;
  const until = r.until || "9999-12-31", ex = new Set(r.exdates || []);
  let i = 0;
  const stepDays = r.rule === "d1" ? 1 : r.rule[0] === "w" ? 7 * +r.rule[1] : 0;
  if (stepDays) i = Math.max(0, Math.floor((dayIdx(from, base) - span) / stepDays) - 1);
  for (let guard = 0; guard < 2000; guard++, i++) {
    const d = stepDate(base, r.rule, i), ds = ymd(d);
    if (ds > until || ds > to) break;
    const de = span ? ymd(addDays(d, span)) : null;
    if ((de || ds) < from || ex.has(ds)) continue;
    out.push({ ...ev, id: ev.id + "@" + ds, masterId: ev.id, date: ds, endDate: de });
  }
  return out;
}
const isRepeating = ev => !!(ev.repeat && ev.repeat.rule && ev.repeat.rule !== "none");

// ---------- load ----------
function fsValue(v) {
  if (!v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return +v.integerValue;
  if ("doubleValue" in v) return v.doubleValue;
  if ("nullValue" in v) return null;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fsValue);
  if ("mapValue" in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, fsValue(x)]));
  return null;
}
async function loadOwn() {
  const out = [];
  let pageToken;
  do {
    const u = new URL(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/events`);
    u.searchParams.set("key", API_KEY); u.searchParams.set("pageSize", "300");
    if (pageToken) u.searchParams.set("pageToken", pageToken);
    const r = await fetch(u);
    if (!r.ok) throw new Error(`Firestore read failed: ${r.status} ${await r.text()}`);
    const j = await r.json();
    for (const d of j.documents || []) out.push({ id: d.name.split("/").pop(), ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, fsValue(v)])) });
    pageToken = j.nextPageToken;
  } while (pageToken);
  return out;
}
const feedFile = f => existsSync(new URL(f, import.meta.url)) ? (JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8")).events || []) : [];
const church = feedFile("../church-events.json");
const own = await loadOwn();
const replaced = new Set(own.filter(e => e.replaces).map(e => e.replaces));
const all = [
  ...church.filter(e => !replaced.has(e.id)),
  ...own.filter(e => !e.deleted).flatMap(ev => isRepeating(ev) ? occurrences(ev, WIN_FROM, WIN_TO) : [ev]),
].filter(e => e.date && (e.endDate || e.date) >= WIN_FROM && e.date <= WIN_TO).map(newNames);

const slim = e => ({ date: e.date, endDate: e.endDate || null, title: (e.title || "").trim(), start: e.start || null, end: e.end || null,
  location: e.location || null, notes: e.notes ? String(e.notes).slice(0, 300) : null, groups: e.groups || [], kind: e.kind || "event", category: e.category || null });
const snapshot = Object.fromEntries(all.map(e => [e.id, slim(e)]));

// ---------- state ----------
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8") || "{}") : {};
state.sent ||= {}; state.kicked ||= {};
const firstRun = !state.snapshot;
if (state.snapshot) for (const [id, e] of Object.entries(state.snapshot)) state.snapshot[id] = newNames(e); // a renamed group is not a change

// ---------- sending ----------
const outbox = [];
const queue = (bot, id, type, data) => { if (!state.sent[id]) outbox.push({ bot, id, type, data }); };
async function send({ bot, id, type, data }) {
  const b = BOTS[bot];
  const body = JSON.stringify({ type, occurredAt: new Date().toISOString(), data });
  if (DRY || !b.secret) { console.log(`${DRY ? "DRY" : "NO SECRET (skipped)"} -> ${bot} ${id} ${body.slice(0, 400)}`); return DRY ? true : null; }
  const ts = String(Math.floor(Date.now() / 1000)), deliveryId = id.replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 200);
  const sig = "sha256=" + createHmac("sha256", b.secret).update(`${ts}.${deliveryId}.${body}`).digest("hex");
  const r = await fetch(b.url, { method: "POST", headers: { "content-type": "application/json", "x-openbot-timestamp": ts, "x-openbot-delivery-id": deliveryId, "x-openbot-signature": sig }, body });
  console.log(`${bot} ${deliveryId} -> ${r.status}`);
  return r.status === 200 || r.status === 202; // 200 = already delivered
}

// ---------- 1. Stephen: calendar changes ----------
const horizonFrom = now.date;
if (!firstRun) {
  const prev = state.snapshot, changes = [], prevTo = state.winTo || WIN_TO;
  const fields = ["date", "endDate", "title", "start", "end", "location", "groups", "kind"];
  for (const [id, e] of Object.entries(snapshot)) {
    if (e.date < horizonFrom) continue;
    const p = prev[id];
    if (!p) { if (e.date <= prevTo) changes.push({ op: "added", ...e }); } // past the old window's end = just came into view, not new
    else if (fields.some(f => JSON.stringify(p[f]) !== JSON.stringify(e[f]))) changes.push({ op: "changed", ...e, before: Object.fromEntries(fields.map(f => [f, p[f]])) });
  }
  for (const [id, p] of Object.entries(prev)) if (!snapshot[id] && p.date >= horizonFrom && p.date <= WIN_TO) changes.push({ op: "removed", ...p });
  if (changes.length) {
    changes.sort((a, b) => a.date.localeCompare(b.date));
    const key = createHmac("sha256", "x").update(JSON.stringify(changes)).digest("hex").slice(0, 16);
    queue("stephen", `cal-${now.date}-${key}`, "calendar_changed", { count: changes.length, changes: changes.slice(0, 60).map(({ notes, ...c }) => c) });
  }
}

// ---------- 2. Baruch: staff meetings ----------
const STAFF = /staff\s*(meeting|mtg)|officers?\s*meeting/i;
const staff = all.filter(e => STAFF.test(e.title || "") && e.date >= START_2027 && parse(e.date).getDay() !== 0);
const tomorrow = ymd(addDays(today, 1)), yesterday = ymd(addDays(today, -1));
for (const m of staff) {
  const data = { date: m.date, title: m.title, start: m.start || null, location: m.location || null, notes: m.notes || null };
  if (m.date === tomorrow && now.hour >= 20) queue("baruch", `prep-${m.date}`, "staff_meeting_prep", data);
  if (m.date === yesterday && now.hour >= 9) queue("baruch", `wrapup-${m.date}`, "staff_meeting_wrapup", { date: m.date });
}
if (now.dow === 3 && now.hour >= 12) {
  const sat = ymd(addDays(today, 3));
  if (sat >= START_2027 && parse(sat).getDate() <= 7) queue("baruch", `nudge-${sat}`, "first_saturday_nudge", { saturday: sat });
}

// ---------- 3. Nehemiah: special events ----------
const SPECIAL = /seminar|retreat|camp\b|camping|joint|\bWC\b|west coast|outdoor|outing|beach|sports|barbecue|bbq|picnic|hike|praise (night|day)|evangelism day/i;
const REGULAR = /^((\d{1,2}(:\d{2})?\s*[ap]m)\s*)?(ya\s*)?(all[- ]?together|group|cell group)\s+fellowship$/i;
const slug = s => s.toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
const specials = all.filter(e => e.date >= START_2027 && e.kind !== "duty" && e.category !== "STAFF" && !STAFF.test(e.title || "") && !/pastor|staff/i.test(e.title || "")
  && SPECIAL.test(e.title || "") && !REGULAR.test((e.title || "").trim()));
// one event per title: join days that touch or follow each other (multi-day seminars/retreats)
const groups = {};
for (const e of specials.sort((a, b) => a.date.localeCompare(b.date))) {
  const s = slug(e.title), end = e.endDate || e.date, list = (groups[s] ||= []), last = list[list.length - 1];
  if (last && dayIdx(e.date, parse(last.end)) <= 1) { if (end > last.end) last.end = end; }
  else list.push({ key: `${s}-${e.date}`, title: e.title.trim(), start: e.date, end, location: e.location || null, notes: e.notes || null });
}
const events = Object.values(groups).flat();
if (process.env.DEBUG) { console.log("STAFF:", staff.map(m => `${m.date} ${m.start} ${m.title}`).join(" | ")); console.log("SPECIAL:", events.map(e => `${e.start}..${e.end} ${e.title}`).join(" | ")); }
for (const ev of events) {
  const daysTo = dayIdx(ev.start, today), afterEnd = dayIdx(now.date, parse(ev.end));
  if (now.hour < 8) continue;
  if (daysTo >= 0 && daysTo <= 28) { queue("nehemiah", `kick-${ev.key}`, "event_kickoff", ev); state.kicked[ev.key] = { title: ev.title, start: ev.start, end: ev.end }; }
  if (state.kicked[ev.key] && daysTo > 0) {
    if (daysTo <= 7) queue("nehemiah", `upd-${ev.key}-${now.date}`, "event_update", { ...ev, finalWeek: true });
    else if (now.dow === 1) queue("nehemiah", `upd-${ev.key}-${now.date}`, "event_update", { ...ev, finalWeek: false });
  }
  if (afterEnd === 1 && state.kicked[ev.key]) queue("nehemiah", `after-${ev.key}`, "event_after", ev);
}
const liveKeys = new Set(events.map(e => e.key));
for (const [key, k] of Object.entries(state.kicked)) {
  if (!liveKeys.has(key) && k.end >= now.date) queue("nehemiah", `rm-${key}`, "event_removed", { key, ...k });
  if (k.end < ymd(addDays(today, -14))) delete state.kicked[key];
}

// ---------- test ping (manual run with "ping" ticked): bots ignore type "ping" ----------
if (process.env.TEST_PING === "true") for (const bot of Object.keys(BOTS)) outbox.push({ bot, id: `ping-${bot}-${Date.now()}`, type: "ping", data: {} });

// ---------- send + save ----------
let failed = 0;
for (const m of outbox) { const ok = await send(m); if (ok && m.type !== "ping") state.sent[m.id] = now.date; else if (ok === false) failed++; }
const cutoff = ymd(addDays(today, -60));
for (const [id, d] of Object.entries(state.sent)) if (d < cutoff) delete state.sent[id];
state.snapshot = snapshot; state.winTo = WIN_TO;
writeFileSync(STATE, JSON.stringify(state));
console.log(`${now.date} ${now.hour}h LA: ${all.length} events in window, ${staff.length} staff meetings, ${events.length} special events, ${outbox.length} signals, ${failed} not sent${firstRun ? " (first run: snapshot only, no change signal)" : ""}`);
if (failed && !DRY) process.exitCode = 1;
