// Every saved event, for a few database reads instead of one per event: start from backups/events.json (the same file
// the page starts from, see sync.js), add what changed since, and check the total. Everything is read again only when
// asked (build-feeds does once a day) or when the total doesn't match (an event really removed, e.g. in the console).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";

const PROJECT = "lacc-ya-calendar", API_KEY = "AIzaSyAXdWH9ZLdZOnlZHGbVn3HZ3syfKtUrtBc";
const base = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const FILE = new URL("../backups/events.json", import.meta.url);
const from = [{ collectionId: "events" }];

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
const toEvent = d => ({ id: d.name.split("/").pop(), ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, fsValue(v)])) });
async function post(verb, body) {
  const r = await fetch(`${base}:${verb}?key=${API_KEY}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`Firestore read failed: ${r.status} ${await r.text()}`);
  return r.json();
}
const query = where => post("runQuery", { structuredQuery: { from, ...(where ? { where } : {}) } });
const count = async () => +(await post("runAggregationQuery", { structuredAggregationQuery: { structuredQuery: { from }, aggregations: [{ alias: "n", count: {} }] } }))[0].result.aggregateFields.n.integerValue;
const sorted = o => Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]]));

export async function loadEvents({ full = false } = {}) {
  const prev = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null;
  const rows = new Map(), gone = new Set();
  let readTime;
  const apply = res => {
    readTime ||= res.find(r => r.readTime)?.readTime;
    for (const r of res) {
      if (!r.document) continue;
      const e = toEvent(r.document);
      if (e.gone) { rows.delete(e.id); gone.add(e.id); } else { rows.set(e.id, e); gone.delete(e.id); }
    }
  };
  if (!full && prev?.asOf && prev.events) {
    prev.events.forEach(e => rows.set(e.id, e));
    (prev.gone || []).forEach(id => gone.add(id));
    apply(await query({ fieldFilter: { field: { fieldPath: "updatedAt" }, op: "GREATER_THAN", value: { timestampValue: prev.asOf } } }));
    full = await count() !== rows.size + gone.size;
  } else full = true;
  if (full) { rows.clear(); gone.clear(); readTime = null; apply(await query()); }
  const events = [...rows.values()].sort((a, b) => a.id.localeCompare(b.id)).map(sorted);
  return {
    events,
    // rewrites backups/events.json when something changed
    save() {
      const next = { gone: [...gone].sort(), events };
      if (prev && JSON.stringify(next) === JSON.stringify({ gone: prev.gone || [], events: (prev.events || []).map(sorted) })) return;
      mkdirSync(new URL("./", FILE), { recursive: true });
      const asOf = new Date(Date.parse(readTime) - 10000).toISOString(); // a little earlier, to be safe
      writeFileSync(FILE, JSON.stringify({ asOf, ...next }) + "\n");
    }
  };
}
