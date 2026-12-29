// Pulls the church's calendar.online feed and writes church-events.json for the YA calendar.
// Usage: node scripts/sync-church.mjs [path-to-local.ics]
// With no argument it downloads the feed. Run daily by .github/workflows/sync-church.yml.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { newNames } from "./names.mjs";

const FEED = "https://export.calendar.online/ics/0/99447ac1698422f982f3/entirecalendar.ics?past_months=13&future_months=13";

// Only events in this date range are kept. Change these when you want a new year.
const FROM = "2026-01-01";
const TO = "2026-12-31";
const OUT = new URL("../church-events.json", import.meta.url);

// Titles to leave out (not part of YA / Salt / Light).
const SKIP = [];
// The church calendar has no College Ministry category, so these go by title.
const CM = /^(CM|College Ministry)\b/;

const text = process.argv[2] ? readFileSync(process.argv[2], "utf8") : await (await fetch(FEED)).text();
if (!text.includes("BEGIN:VCALENDAR")) throw new Error("Feed did not return a calendar");

const unfold = text.replace(/\r?\n[ \t]/g, "");
const unescape = s => s.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();
const pad = n => String(n).padStart(2, "0");
const ymd = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

function parseDate(v) {
  // 20261101 or 20261101T193000(Z)
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
  if (!m) return null;
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] ? `${m[4]}:${m[5]}` : null, utc: v.endsWith("Z") };
}
function laTime(v) { // convert a UTC timestamp to Los Angeles date/time
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour === "24" ? "00" : p.hour}:${p.minute}` };
}
function timeFromTitle(title) {
  // "@7:30pm", "@ 7:30 PM", "@11am", "@9pm"
  const m = title.match(/@\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?/i);
  if (!m) return { title, start: null };
  let h = +m[1]; const ap = m[3].toLowerCase();
  if (ap === "p" && h < 12) h += 12; if (ap === "a" && h === 12) h = 0;
  return { title: (title.slice(0, m.index) + title.slice(m.index + m[0].length)).replace(/\s{2,}/g, " ").trim(), start: `${pad(h)}:${m[2] || "00"}` };
}

const events = [];
for (const block of unfold.split("BEGIN:VEVENT").slice(1)) {
  const f = {};
  for (const line of block.split(/\r?\n/)) {
    const i = line.indexOf(":"); if (i < 0) continue;
    const key = line.slice(0, i).split(";")[0];
    if (!(key in f)) f[key] = line.slice(i + 1);
  }
  if (!f.SUMMARY || !f.DTSTART) continue;
  let title = unescape(f.SUMMARY);
  if (SKIP.some(r => r.test(title))) continue;

  let s = parseDate(f.DTSTART), e = f.DTEND ? parseDate(f.DTEND) : null;
  if (s.utc) s = { ...laTime(f.DTSTART), utc: false };
  if (e && e.utc) e = { ...laTime(f.DTEND), utc: false };
  let start = s.time, end = e?.time || null, allDay = !s.time;
  let endDate = null;
  if (e) {
    if (allDay) { // DTEND is exclusive for all-day events
      const d = new Date(e.date + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - 1);
      if (ymd(d) > s.date) endDate = ymd(d);
    } else if (e.date > s.date) endDate = e.date;
  }
  if (allDay) { const t = timeFromTitle(title); if (t.start) { title = t.title; start = t.start; allDay = false; } }

  // Location written as "@Corona"
  let location = null;
  const loc = title.match(/\s@\s*([A-Za-z][\w .'-]*)$/);
  if (loc) { location = loc[1].trim(); title = title.slice(0, loc.index).trim(); }

  title = newNames({ title, date: s.date }).title; // Faith / Love before 1/3/2027, Salt / Light after
  let groups = ["YA"];
  let kind = "event", who = null;
  const duty = title.match(/^(cooking|cleaning)\s*[-–]\s*(salt|light|faith|love)\s*\((b|s)\)/i);
  if (duty) { kind = "duty"; groups = [/salt|faith/i.test(duty[2]) ? "Salt" : "Light"]; who = duty[3].toUpperCase() === "B" ? "Brothers" : "Sisters"; }
  const dish = title.match(/^dish:\s*(.+)$/i);
  if (dish) { kind = "duty"; who = dish[1].trim(); }

  if ((endDate || s.date) < FROM || s.date > TO) continue;
  events.push({
    id: "c_" + (f.UID || `${s.date}_${title}`).replace(/[^\w-]/g, ""),
    title, date: s.date, endDate, allDay, start: allDay ? null : start, end: allDay ? null : end,
    groups, kind, who, location, category: CM.test(title) ? "College Ministry" : f.CATEGORIES ? unescape(f.CATEGORIES) : null, source: "church"
  });
}
events.sort((a, b) => a.date.localeCompare(b.date) || (a.start || "").localeCompare(b.start || ""));

const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : null;
if (prev && JSON.stringify(prev.events) === JSON.stringify(events)) { console.log("No changes"); process.exit(0); }
writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString(), source: "calendar.online", events }, null, 1) + "\n");
console.log(`Wrote ${events.length} church events`);
