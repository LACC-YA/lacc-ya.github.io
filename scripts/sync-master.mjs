// Builds master-events.json from the "2027 YA Master" Google Sheet:
//   Schedule tab      -> Saturday YA events (with sermon by), Cooking / Cleaning duties, Sun Dishes, Hymn Practice,
//                        and dated notes like "WC Staff Retreat (2/11–2/13)" become multi-day events
//   Staff & Roles tab -> Sunday dish duty from its Date / Dishes columns
// Usage: node scripts/sync-master.mjs <schedule.csv or URL> [staff-roles.csv or URL]
//   With no arguments it uses the repo variables MASTER_SCHEDULE_CSV / MASTER_ROLES_CSV (published-to-web CSV links).
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const YEAR = 2027;
const SAT_TIME = "19:30"; // YA All Together / YA Group Fellowship start
const OUT = new URL("../master-events.json", import.meta.url);

const src = [process.argv[2] || process.env.MASTER_SCHEDULE_CSV, process.argv[3] || process.env.MASTER_ROLES_CSV];
if (!src[0]) { console.log("No schedule source set; nothing to do."); process.exit(0); }
const load = async s => !s ? "" : /^https?:/.test(s) ? await (await fetch(s)).text() : readFileSync(s, "utf8");

function parseCSV(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map(r => r.map(x => x.trim()));
}
const pad = n => String(n).padStart(2, "0");
const md = s => { const m = String(s).match(/(\d{1,2})\/(\d{1,2})/); return m ? `${YEAR}-${pad(m[1])}-${pad(m[2])}` : null; };
const nextDay = ds => { const d = new Date(ds + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
const groupOf = s => /faith/i.test(s) && !/love/i.test(s) ? ["Faith"] : /love/i.test(s) && !/faith/i.test(s) ? ["Love"] : ["YA"];
const bs = s => /sister/i.test(s) ? "S" : /brother/i.test(s) ? "B" : "";

const events = [];
const add = ev => events.push({ allDay: true, start: null, end: null, endDate: null, location: null, notes: null, who: null,
  groups: ["YA"], kind: "event", category: "Young Adults", ...ev, source: "master" });

// ---- Schedule tab ----
const sched = parseCSV(await load(src[0]));
const H = sched[0].map(h => h.toLowerCase());
const col = name => H.findIndex(h => h.startsWith(name));
const C = { date: col("date"), event: col("event"), by: col("sermon"), cook: col("cooking"), clean: col("cleaning"), dish: col("sun dish"), hymn: col("hymn"), notes: col("notes") };
for (const r of sched.slice(1)) {
  const date = md(r[C.date] || ""); if (!date) continue;
  const get = k => C[k] >= 0 ? (r[C[k]] || "").trim() : "";
  const notes = get("notes");
  if (get("event")) {
    const by = get("by");
    add({ id: `m_${date}_${slug(get("event"))}`, title: by ? `${get("event")} (${by})` : get("event"), date, allDay: false, start: SAT_TIME });
  }
  for (const [k, label] of [["cook", "Cooking"], ["clean", "Cleaning"]]) {
    const who = get(k); if (!who) continue;
    const g = groupOf(who), tag = bs(who);
    add({ id: `m_${date}_${k}`, title: `${label} - ${g[0] === "YA" ? who : g[0]}${tag ? ` (${tag})` : ""}`, date, who, groups: g, kind: "duty", category: "Details" });
  }
  if (get("dish")) add({ id: `m_${nextDay(date)}_dish`, title: `Dish: ${get("dish")}`, date: nextDay(date), who: get("dish"), kind: "duty", category: "Details" });
  if (get("hymn")) add({ id: `m_${date}_hymn`, title: `Hymn Practice: ${get("hymn")}`, date, who: get("hymn"), kind: "duty", category: "Details" });
  if (notes) {
    // "Grand Bible Seminar (1/11–1/15: KR-P.Pedro / ...)" -> its own multi-day event
    const m = notes.match(/^(.+?)\s*\((\d{1,2}\/\d{1,2})\s*[–-]\s*(\d{1,2}\/\d{1,2})\s*:?\s*(.*)\)\s*$/);
    if (m) {
      const cat = /bible seminar/i.test(m[1]) ? "Bible Seminar" : /staff/i.test(m[1]) ? "STAFF" : "Church";
      add({ id: `m_${md(m[2])}_${slug(m[1])}`, title: m[1].trim(), date: md(m[2]), endDate: md(m[3]) > md(m[2]) ? md(m[3]) : null, notes: m[4] || null, category: cat });
    } else {
      const sat = events.find(e => e.date === date && e.kind === "event");
      if (sat) sat.notes = notes;
    }
  }
}

// ---- Staff & Roles tab: Sunday dishes (Date / Dishes columns) ----
if (src[1]) {
  const roles = parseCSV(await load(src[1]));
  for (let i = 0; i < roles.length; i++) {
    const r = roles[i], di = r.findIndex(x => /^dishes$/i.test(x)), dt = r.findIndex(x => /^date$/i.test(x));
    if (di < 0 || dt < 0) continue;
    for (const rr of roles.slice(i + 1)) {
      const date = md(rr[dt] || ""), who = (rr[di] || "").trim();
      if (date && who && !events.some(e => e.id === `m_${date}_dish`))
        add({ id: `m_${date}_dish`, title: `Dish: ${who}`, date, who, kind: "duty", category: "Details" });
    }
    break;
  }
}

events.sort((a, b) => a.date.localeCompare(b.date) || (a.start || "").localeCompare(b.start || ""));
const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : null;
if (prev && JSON.stringify(prev.events) === JSON.stringify(events)) { console.log("No changes"); process.exit(0); }
writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString(), source: "2027 YA Master", events }, null, 1) + "\n");
console.log(`Wrote ${events.length} events from the 2027 YA Master list`);
