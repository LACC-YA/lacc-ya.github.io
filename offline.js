// Offline support for the phone app (switch: ?try=offline). Nothing here runs on the normal page.
//
// Every change goes into an "outbox" on this phone first, shows on the calendar at once, and is sent as soon as
// there is a connection. The outbox survives closing the app. Before a change is sent we look at the event on the
// server: if someone else changed it in the meantime nothing is overwritten, and the app asks which version to keep.

const BOX = "yacal.outbox.v1", LOG = "yacal.outlog.v1", ANN = "yacal.ann.v1";
const WAIT = 4000;      // how long a save waits for the server before it counts as "saved on this phone"
const SEND_LIMIT = 15000; // give up on one try after this long, and try again later
const RETRY = 20000;
const CHUNK = 100;

const read = k => { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } };
const write = (k, v) => {
  try { localStorage.setItem(k, JSON.stringify(v)); }
  catch { throw new Error("this phone's storage is full"); }
};
const META = ["id", "masterId", "updatedAt", "updatedBy"];
// the event without its bookkeeping, and with "no value" always written the same way, so two versions can be compared
const plain = o => { const r = {}; for (const [k, v] of Object.entries(o)) if (v !== undefined && !META.includes(k)) r[k] = v; return r; };
const canon = v => Array.isArray(v) ? v.map(canon)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().filter(k => v[k] != null).map(k => [k, canon(v[k])])) : v;
const sig = d => d ? JSON.stringify(canon(plain(d))) : "gone";
const newId = () => { const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", b = crypto.getRandomValues(new Uint8Array(20)); return [...b].map(x => A[x % 62]).join(""); };
const wait = ms => new Promise(r => setTimeout(r, ms));
// the server said no (retrying won't help), as opposed to "couldn't reach the server"
const REFUSED = ["permission-denied", "invalid-argument", "failed-precondition", "out-of-range", "unimplemented"];

export function registerWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("sw.js").catch(() => {});
  navigator.storage?.persist?.().catch(() => {});
}

// Puts the waiting changes on top of a list of events from the server.
export function overlay(events) {
  const box = read(BOX);
  if (!box.length) return events;
  const m = new Map(events.map(e => [e.id, e]));
  for (const x of box) x.data ? m.set(x.id, { ...x.data, id: x.id, updatedBy: x.by }) : m.delete(x.id);
  return [...m.values()];
}

// Wraps the normal store. base.send(entries, decide) runs one transaction; see firebaseStore() in app.js.
export function offlineStore(base, { cached, onChange }) {
  let server = cached || [], live = false, listener = null, me = null, reachable = navigator.onLine, busy = null, again = false, problem = null;

  const emit = () => listener?.(overlay(server), !live);
  const status = () => {
    const box = read(BOX);
    onChange({ offline: !reachable, waiting: box.filter(x => !x.clash).length, clashes: box.filter(x => x.clash), problem,
      signedOut: !me && box.length > 0, otherUser: !!me && box.some(x => x.by !== me) });
  };
  const changed = () => { emit(); status(); };
  const serverOne = id => { const e = server.find(x => x.id === id); return e ? plain(e) : null; };
  const setServer = (id, data) => { server = server.filter(x => x.id !== id); if (data) server.push({ ...data, id, updatedBy: me }); };

  function put(changes) { // [{ id, data | null }] -> ids that are now waiting
    const box = read(BOX);
    for (const { id, data } of changes) {
      const d = data ? JSON.parse(JSON.stringify(plain(data))) : null, i = box.findIndex(x => x.id === id);
      if (i < 0) {
        const b = serverOne(id);
        if (d || b) box.push({ id, data: d, base: b, sent: [], n: 1, by: me, at: Date.now() });
        continue;
      }
      const x = box[i];
      x.data = d; x.n++; x.by = me; x.at = Date.now();
      if (!x.sent.length && !x.clash && sig(d) === sig(x.base)) box.splice(i, 1); // back to how it was, never sent
    }
    write(BOX, box); problem = null; changed();
    return changes.map(c => c.id);
  }
  const patch = fn => { const box = read(BOX), next = fn(box) || box; write(BOX, next); };

  // For one waiting change and what the server has now: send it, skip it (already there), or ask.
  function decide(x, now) {
    const s = sig(now);
    if (s === sig(x.data)) return "same";
    if (s === sig(x.base) || x.sent.includes(s)) return "send";
    return "clash";
  }

  async function sendChunk(chunk) {
    patch(box => { for (const c of chunk) { const x = box.find(y => y.id === c.id); if (x && !x.sent.includes(sig(c.data))) x.sent = [...x.sent.slice(-5), sig(c.data)]; } });
    const out = await Promise.race([
      base.send(chunk, (x, now) => {
        const cur = read(BOX).find(y => y.id === x.id);
        return !cur || cur.n !== x.n ? "skip" : decide(x, now); // changed again on the phone since: leave it for the next round
      }),
      wait(SEND_LIMIT).then(() => { throw Object.assign(new Error("timeout"), { code: "unavailable" }); })
    ]);
    reachable = true;
    patch(box => {
      for (const { x, verdict, now } of out) {
        const i = box.findIndex(y => y.id === x.id); if (i < 0) continue;
        if (verdict === "clash") { box[i].clash = { theirs: now ? JSON.parse(JSON.stringify(plain(now))) : null }; continue; }
        if (verdict === "skip") continue;
        setServer(x.id, x.data);
        if (box[i].n === x.n) box.splice(i, 1);
        else { box[i].base = x.data; box[i].sent = []; } // edited again while it was being sent
      }
    });
  }

  async function sendAll() {
    if (!me) return;
    for (;;) {
      const todo = read(BOX).filter(x => !x.clash && x.by === me).slice(0, CHUNK);
      if (!todo.length) break;
      try { await sendChunk(todo); }
      catch (e) {
        if (!REFUSED.includes(e.code)) throw e;
        reachable = true;
        for (const x of todo) { // one of them is refused: send them one at a time and drop only that one
          try { await sendChunk([x]); }
          catch (e2) {
            if (!REFUSED.includes(e2.code)) throw e2;
            refused.set(x.id, e2);
            problem = `“${(x.data || x.base)?.title || "An event"}” couldn't be saved (${e2.code}), so it was taken back out.`;
            patch(box => box.filter(y => y.id !== x.id || y.n !== x.n));
          }
        }
      }
      changed();
    }
    for (const h of read(LOG).filter(h => h.by === me)) { // the change history, once the changes themselves are in
      try { await Promise.race([base.sendHistory(h.id, h.entry), wait(SEND_LIMIT).then(() => { throw new Error("timeout"); })]); }
      catch (e) { if (!REFUSED.includes(e.code)) throw e; } // refused = it is already there from an earlier try
      write(LOG, read(LOG).filter(y => y.id !== h.id));
    }
  }
  const refused = new Map();
  function flush() {
    if (busy) { again = true; return busy; }
    const work = async () => { do { again = false; await sendAll(); } while (again); };
    busy = (navigator.locks ? navigator.locks.request("yacal-outbox", work) : work())
      .catch(() => { reachable = false; }).finally(() => { busy = null; status(); });
    return busy;
  }
  const pending = () => read(BOX).some(x => !x.clash) || read(LOG).length > 0;

  // saved on the phone at once; waits briefly so that, when online, a refused save still shows its error in the form
  async function save(changes) {
    changes.forEach(c => refused.delete(c.id));
    const ids = put(changes);
    if (navigator.onLine) await Promise.race([flush(), wait(WAIT)]);
    for (const id of ids) if (refused.has(id)) { const e = refused.get(id); refused.delete(id); problem = null; status(); throw e; }
    return ids;
  }
  const online = fn => (...a) => navigator.onLine ? fn(...a) : Promise.reject(new Error("this needs a connection"));

  addEventListener("online", () => { reachable = true; status(); flush(); });
  addEventListener("offline", () => { reachable = false; status(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && pending()) flush(); });
  addEventListener("storage", e => { if (e.key === BOX || e.key === null) changed(); });
  setInterval(() => { if (!document.hidden && pending()) flush(); }, RETRY);
  setTimeout(() => { if (!live) { reachable = false; status(); } }, 6000);

  return {
    ...base,
    subscribe(cb, onErr) {
      listener = cb;
      status();
      return base.subscribe((evs, fromCache) => {
        if (fromCache) { if (live) { server = evs; emit(); } return; } // an empty first answer while offline isn't news
        server = evs; live = true; reachable = true; changed();
        if (pending()) flush();
      }, onErr);
    },
    onAuth: cb => base.onAuth(u => { me = u?.email || null; cb(u); status(); if (me && pending()) flush(); }),
    add: async ev => (await save([{ id: newId(), data: ev }]))[0],
    addMany: list => save(list.map(ev => ({ id: newId(), data: ev }))),
    updateMany: async pairs => { await save(pairs); },
    removeMany: async ids => { await save(ids.map(id => ({ id, data: null }))); },
    async logHistory(entry) {
      write(LOG, [...read(LOG).slice(-200), { id: newId(), by: me, entry: JSON.parse(JSON.stringify(entry)) }]);
      if (navigator.onLine) flush();
    },
    loadHistory: online(base.loadHistory),
    subscribeAnnouncement(cb) {
      const last = read(ANN); if (last.length) cb(last[0]);
      return base.subscribeAnnouncement((a, fromCache) => { if (fromCache && !a) return; try { write(ANN, a ? [a] : []); } catch {} cb(a); });
    },
    setAnnouncement: online(base.setAnnouncement), setEditors: online(base.setEditors), setAi: online(base.setAi), clearAi: online(base.clearAi),
    serverEvents: () => server,
    waiting: () => read(BOX).some(x => !x.clash),
    resolve(id, mine) { // answer to "someone else changed this too"
      patch(box => {
        const i = box.findIndex(x => x.id === id); if (i < 0) return;
        const x = box[i];
        setServer(id, x.clash?.theirs || null);
        if (!mine) { box.splice(i, 1); return; }
        x.base = x.clash?.theirs || null; x.sent = []; x.clash = undefined; x.n++;
      });
      changed(); flush();
    }
  };
}
