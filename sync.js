// Keeps database reads low (the free plan allows 50,000 a day).
// The page starts from backups/events.json, a plain file rebuilt hourly by scripts/build-feeds.mjs, and asks Firestore
// only for events changed since that file was made. Opening the calendar costs about 1 read instead of 1 per event.
// So events are never removed from Firestore: a deleted one is overwritten with GONE, which is how everyone else
// finds out. Every write must also set updatedAt, or others only see it after the next daily rebuild.

export const GONE = { title: "Deleted", date: "2000-01-01", groups: [], kind: "event", deleted: true, gone: true };

const KEY = "yacal.changes.v1"; // what changed since the file, kept on this device so it isn't asked for again
const ms = t => !t ? 0 : typeof t === "string" ? Date.parse(t) : t.seconds * 1000 + Math.ceil(t.nanoseconds / 1e6);
const row = (id, d) => { const { id: _, updatedAt, updatedBy, ...rest } = d; return { ...rest, id }; };

export function eventFeed(fb, evCol, url) {
  const rows = new Map(), mine = new Set();
  let listener = null, answered = false, sent = false;
  const put = (id, d) => d && !d.gone ? rows.set(id, row(id, d)) : rows.delete(id);
  const emit = () => {
    if (!listener) return;
    sent = true;
    listener([...rows.values()].sort((a, b) => a.id < b.id ? -1 : 1), !answered); // second value: not confirmed by the database yet
  };

  async function start(onErr) {
    const file = await fetch(url + "?t=" + Date.now()).then(r => r.ok ? r.json() : null).catch(() => null);
    const base = file && Array.isArray(file.events) ? Date.parse(file.asOf) : NaN;
    const saved = !isNaN(base);
    let changes = {}, since = base;
    if (saved) {
      file.events.forEach(e => put(e.id, e));
      try { changes = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
      for (const [id, c] of Object.entries(changes)) {
        if (!(c.at > base)) { delete changes[id]; continue; } // the file has caught up
        put(id, c.data); since = Math.max(since, c.at);
      }
      emit(); // show it straight away
    }
    // with no file (it should always be there) read everything, as before
    const q = saved ? fb.query(evCol, fb.where("updatedAt", ">", new Date(since))) : evCol;
    return fb.onSnapshot(q, { includeMetadataChanges: true }, s => {
      const first = !answered && !s.metadata.fromCache;
      if (first) answered = true;
      const list = s.docChanges();
      for (const c of list) {
        const id = c.doc.id;
        if (c.type === "removed") { // our own unsent change drops out of the query for a moment: that isn't a removal
          if (mine.has(id)) continue;
          put(id, null); changes[id] = { at: since + 1, data: null };
        } else {
          const d = c.doc.data(), at = ms(d.updatedAt);
          put(id, d);
          if (at) changes[id] = { at, data: d.gone ? null : row(id, d) };
        }
      }
      if (saved && !s.metadata.fromCache) try { localStorage.setItem(KEY, JSON.stringify(changes)); } catch {}
      if (first || list.length || !sent) emit();
    }, onErr);
  }

  return {
    subscribe(cb, onErr) {
      let stop = null, stopped = false;
      listener = cb;
      start(onErr).then(u => stopped ? u() : (stop = u), onErr);
      return () => { stopped = true; stop?.(); };
    },
    // Shows our own change at once; the database only lists it back after accepting it.
    async write(list, commit) { // list: [{ id, data | null }]
      const before = list.map(x => rows.get(x.id));
      for (const x of list) { mine.add(x.id); put(x.id, x.data); }
      emit();
      try { return await commit(); }
      catch (e) { list.forEach((x, i) => before[i] ? rows.set(x.id, before[i]) : rows.delete(x.id)); emit(); throw e; }
    }
  };
}
