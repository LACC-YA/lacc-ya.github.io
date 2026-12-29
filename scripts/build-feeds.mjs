// Hourly (from .github/workflows/feeds.yml):
//   calendar.ics           - subscribe link for Google / Apple / Outlook calendars (same events the site shows)
//   backups/latest.json    - every event editors saved in Firestore, plus the announcement
//   backups/YYYY-MM-DD.json - one dated copy per day (kept 90 days)
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { newNames } from "./names.mjs";

const PROJECT = "lacc-ya-calendar", API_KEY = "AIzaSyAXdWH9ZLdZOnlZHGbVn3HZ3syfKtUrtBc";
const ROOT = new URL("../", import.meta.url);
const pad = n => String(n).padStart(2, "0");
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const addMonths = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth() + n, 1); x.setDate(Math.min(d.getDate(), new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate())); return x; };
const dayIdx = (a, b) => Math.round((parse(a) - b) / 864e5);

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
    out.push({ ...ev, id: ev.id + "@" + ds, date: ds, endDate: de });
  }
  return out;
}
const isRepeating = ev => !!(ev.repeat && ev.repeat.rule && ev.repeat.rule !== "none");

// ---------- Firestore (public read) ----------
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
const base = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
async function loadCollection(name) {
  const out = []; let pageToken;
  do {
    const u = new URL(`${base}/${name}`);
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
async function loadDoc(path) {
  const r = await fetch(`${base}/${path}?key=${API_KEY}`);
  if (!r.ok) return null;
  const d = await r.json();
  return Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, fsValue(v)]));
}

const feed = f => existsSync(new URL(f, ROOT)) ? (JSON.parse(readFileSync(new URL(f, ROOT), "utf8")).events || []) : [];
// OWN_JSON=<file> lets the script run offline for testing
const own = process.env.OWN_JSON ? JSON.parse(readFileSync(process.env.OWN_JSON, "utf8")) : await loadCollection("events");
const announcement = process.env.OWN_JSON ? null : await loadDoc("config/announcement");

// ---------- backups ----------
mkdirSync(new URL("backups/", ROOT), { recursive: true });
const sortById = a => [...a].sort((x, y) => x.id.localeCompare(y.id));
const strip = e => { const { updatedAt, ...rest } = e; return rest; }; // keep backups from changing only because of timestamps
const backup = JSON.stringify({ events: sortById(own).map(strip), announcement: announcement ? strip(announcement) : null }, null, 1) + "\n";
const latest = new URL("backups/latest.json", ROOT);
const today = ymd(new Date(new Date().toLocaleString("en-US", { timeZone: "America/Los_Angeles" })));
if (!existsSync(latest) || readFileSync(latest, "utf8") !== backup) writeFileSync(latest, backup);
const dated = new URL(`backups/${today}.json`, ROOT);
if (!existsSync(dated) || readFileSync(dated, "utf8") !== backup) writeFileSync(dated, backup);
const keepFrom = ymd(addDays(parse(today), -90));
for (const f of readdirSync(new URL("backups/", ROOT))) if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) < keepFrom) unlinkSync(new URL(`backups/${f}`, ROOT));

// ---------- calendar.ics ----------
const FROM = ymd(addDays(parse(today), -120)), TO = ymd(addDays(parse(today), 400));
const replaced = new Set(own.filter(e => e.replaces).map(e => e.replaces));
const all = [
  ...feed("church-events.json")
].filter(e => !replaced.has(e.id)).concat(
  own.filter(e => !e.deleted).flatMap(ev => isRepeating(ev) ? occurrences(ev, FROM, TO) : [ev])
).filter(e => e.date && e.title && (e.endDate || e.date) >= FROM && e.date <= TO)
 .map(newNames)
 .sort((a, b) => a.date.localeCompare(b.date) || (a.start || "").localeCompare(b.start || "") || a.id.localeCompare(b.id));

const esc = s => String(s).replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");
const fold = line => { const out = []; let s = line; while (Buffer.byteLength(s) > 74) { let n = 74; while (Buffer.byteLength(s.slice(0, n)) > 74) n--; out.push(s.slice(0, n)); s = " " + s.slice(n); } out.push(s); return out.join("\r\n"); };
const dt = (d, t) => d.replace(/-/g, "") + (t ? "T" + t.replace(":", "") + "00" : "");
const plusHours = (d, t, h) => { const [H, M] = t.split(":").map(Number); const x = new Date(Date.UTC(...d.split("-").map((v, i) => i === 1 ? v - 1 : +v), H + h, M)); return [x.toISOString().slice(0, 10), x.toISOString().slice(11, 16)]; };
const lines = [
  "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//LA Central YA//Calendar//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
  "X-WR-CALNAME:LA Central Young Adult Calendar", "X-WR-TIMEZONE:America/Los_Angeles", "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H",
  "BEGIN:VTIMEZONE", "TZID:America/Los_Angeles",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:-0800", "TZOFFSETTO:-0700", "TZNAME:PDT", "DTSTART:19700308T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:-0700", "TZOFFSETTO:-0800", "TZNAME:PST", "DTSTART:19701101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD",
  "END:VTIMEZONE"
];
for (const e of all) {
  const L = ["BEGIN:VEVENT", `UID:${e.id.replace(/[^\w@.-]/g, "")}@lacc-ya.github.io`, "DTSTAMP:20260101T000000Z"];
  if (e.allDay || !e.start) {
    L.push(`DTSTART;VALUE=DATE:${dt(e.date)}`, `DTEND;VALUE=DATE:${dt(ymd(addDays(parse(e.endDate || e.date), 1)))}`);
  } else {
    const endDay = e.endDate || e.date;
    const [ed, et] = e.end ? [endDay, e.end] : plusHours(e.date, e.start, 1);
    L.push(`DTSTART;TZID=America/Los_Angeles:${dt(e.date, e.start)}`, `DTEND;TZID=America/Los_Angeles:${dt(ed, et)}`);
  }
  L.push(`SUMMARY:${esc(e.title)}`);
  const desc = [e.who ? `Who: ${e.who}` : null, e.category ? `Category: ${e.category}` : null, e.notes || null].filter(Boolean).join("\n");
  if (desc) L.push(`DESCRIPTION:${esc(desc)}`);
  if (e.location) L.push(`LOCATION:${esc(e.location)}`);
  if (e.category) L.push(`CATEGORIES:${esc(e.category)}`);
  L.push("END:VEVENT");
  lines.push(...L);
}
lines.push("END:VCALENDAR");
const ics = lines.map(fold).join("\r\n") + "\r\n";
const icsPath = new URL("calendar.ics", ROOT);
if (!existsSync(icsPath) || readFileSync(icsPath, "utf8") !== ics) writeFileSync(icsPath, ics);
console.log(`calendar.ics: ${all.length} events; backup: ${own.length} saved events`);
