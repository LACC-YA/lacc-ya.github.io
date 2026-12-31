// Reading progress saved to a person's own account. Optional: until someone asks for it, nothing here is used and
// checkmarks stay in "yacal.readDone" on the device, as before.
//
// On the device, each account that is saving has its own copy, "yacal.progress.<uid>":
//   done   = the last copy seen on the server
//   ops    = checkmarks made here that the server hasn't confirmed yet (kept until it does, so they survive being
//            offline or closing the app)
//   linked = the record exists on the server
//   at     = when something was last checked off, as far as the server knows
// "yacal.progress.user" names the account whose checkmarks are on screen.
//
// Shared devices: the device's own checkmarks are MOVED into the account that takes them, and signing out removes that
// account's copy, so the next person starts with none of it.

const ANON = "yacal.readDone", USER = "yacal.progress.user", USED = "yacal.progress.used", ACCT = "yacal.progress.acct.";
const CHUNK = 200; // days per write

const isMap = v => !!v && typeof v === "object" && !Array.isArray(v);
const millis = v => !v ? 0 : v.toMillis ? v.toMillis() : +new Date(v) || 0;
export function applyOps(done, ops) {
  const out = { ...done };
  for (const o of ops) {
    const day = (Array.isArray(out[o.d]) ? out[o.d] : []).filter(k => k !== o.k);
    if (o.on) day.push(o.k);
    if (day.length) out[o.d] = day; else delete out[o.d];
  }
  return out;
}

// ui: changed() redraw; ask(count) -> Promise<bool> "are these device checkmarks yours?"; deleted(); failed(error)
export function createProgress({ storage, ui }) {
  const read = k => { try { return JSON.parse(storage.getItem(k)); } catch { return null; } };
  const raw = k => { try { return storage.getItem(k); } catch { return null; } };
  const write = (k, v) => storage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
  const remove = k => { try { storage.removeItem(k); } catch {} };
  const acct = uid => { const a = uid && read(ACCT + uid); return isMap(a) && isMap(a.done) && Array.isArray(a.ops) ? a : null; };
  const anon = () => { const j = read(ANON); return isMap(j) ? j : {}; };
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  let cur = null;       // the account being listened to: { uid, name, backend, unsub, ready, inflight, asking }
  let problem = null;   // the last save the server refused
  let deleting = false; // while a delete is under way, nothing may create the record again

  const activeUid = () => { const u = raw(USER); return u && acct(u) ? u : null; };
  const view = () => { const a = acct(activeUid()); return a ? applyOps(a.done, a.ops) : null; };

  function mark(d, k, on) { // throws when the device can't store it
    const uid = activeUid(), a = acct(uid);
    a.ops = a.ops.filter(o => o.d !== d || o.k !== k);
    a.ops.push({ id: newId(), d, k, on, at: Date.now() });
    write(ACCT + uid, a);
    flush();
  }

  // Start saving to this account. Nothing moves until the server has answered, so a refused or unreachable server
  // leaves the device's checkmarks exactly where they were.
  function attach(user, backend) {
    if (deleting) return;
    if (cur?.uid === user.uid) { flush(); return; }
    if (raw(USER) && raw(USER) !== user.uid) leave(); else detach();
    const me = cur = { uid: user.uid, name: (user.displayName || "Member").slice(0, 100), backend, ready: false, inflight: new Set(), asking: false };
    if (acct(me.uid)) write(USER, me.uid);
    me.unsub = backend.watch(me.uid, (data, meta) => { if (cur === me) seen(me, data, meta); }, e => {
      if (cur !== me) return;
      cur = null; // a listener that failed is finished; the next sign-in or reconnect starts a new one
      ui.failed(e);
    });
    ui.changed();
  }

  async function seen(me, data, meta) {
    if (meta.fromCache || me.asking) return; // only the server's word counts, for a first sign-in and for a deletion
    let a = acct(me.uid);
    if (!a) {
      if (meta.pending) return;
      let mine = anon(), count = Object.values(mine).reduce((n, d) => n + (Array.isArray(d) ? d.length : 0), 0);
      // The first account on this device takes the device's checkmarks. After that they could be anyone's, so ask.
      let take = !raw(USED);
      if (count && !take) {
        me.asking = true;
        take = await ui.ask(count);
        me.asking = false;
        if (cur !== me) return;
        mine = anon();
      }
      const done = isMap(data?.done) ? data.done : {}, ops = [];
      if (take) for (const [d, keys] of Object.entries(mine)) if (Array.isArray(keys)) for (const k of keys)
        if (!done[d]?.includes(k)) ops.push({ id: newId(), d, k, on: true, at: null });
      try {
        write(ACCT + me.uid, a = { done, ops, linked: !!data, at: millis(data?.updatedAt) }); // the account's copy first...
        write(USER, me.uid); write(USED, "1");
        if (take) remove(ANON); // ...then the device's own marks go
      } catch (e) { remove(ACCT + me.uid); detach(); ui.failed(e); return; }
    } else if (!data) {
      if (a.linked && !meta.pending) { forget(me.uid); ui.deleted(); return; } // deleted from another device
    } else {
      a.done = isMap(data.done) ? data.done : {};
      a.at = millis(data.updatedAt);
      if (!meta.pending) a.linked = true;
      try { write(ACCT + me.uid, a); } catch {}
    }
    const first = !me.ready;
    me.ready = true;
    if (first && data && data.name !== me.name) me.backend.update(me.uid, { name: me.name }).catch(() => {});
    // Only the first answer sends what was left over: a refused write echoes back here, and resending on it would loop.
    if (first) flush();
    ui.changed();
  }

  // Send what's waiting. Every write is handed to Firebase at once, so they reach the server in the order made.
  function flush() {
    const me = cur;
    if (!me?.ready) return Promise.resolve();
    const a = acct(me.uid);
    const ops = a ? a.ops.filter(o => !me.inflight.has(o.id)) : [];
    if (!ops.length && a?.linked !== false) return Promise.resolve();
    const { backend, uid } = me, sends = [];
    const byDay = list => list.reduce((m, o) => (m[o.d] ||= []).push(o.k) && m, {});
    const chunks = list => { const days = Object.entries(byDay(list)), out = []; for (let i = 0; i < days.length; i += CHUNK) out.push(days.slice(i, i + CHUNK)); return out; };
    const send = (list, promise, at, created) => {
      list.forEach(o => me.inflight.add(o.id));
      sends.push(promise.then(() => {
        problem = null;
        const now = acct(uid);
        if (!now || raw(ACCT + uid) == null) return;
        const ids = new Set(list.map(o => o.id));
        now.done = applyOps(now.done, list);
        now.ops = now.ops.filter(o => !ids.has(o.id));
        if (at) now.at = Math.max(now.at || 0, at);
        if (created) now.linked = true;
        write(ACCT + uid, now);
      }).catch(e => { problem = e; }).finally(() => list.forEach(o => me.inflight.delete(o.id))));
    };
    // "last checked off" only moves forward, and only for a checkmark made while signed in
    const stamp = list => { const t = Math.max(0, ...list.map(o => o.at || 0)); return t > (a.at || 0) ? t : 0; };
    let ons = ops.filter(o => o.on);
    const offs = ops.filter(o => !o.on);
    if (!a.linked && !me.creating) {
      // Create the record. merge + arrayUnion can only add, so it can't overwrite what another device just saved.
      me.creating = true;
      const data = { name: me.name }, t = stamp(ons), days = byDay(ons);
      if (ons.length) data.done = Object.fromEntries(Object.entries(days).map(([d, k]) => [d, backend.union(k)]));
      if (t) data.updatedAt = new Date(t);
      send(ons, backend.merge(uid, data), t, true);
      sends.push(sends[sends.length - 1].finally(() => { me.creating = false; }));
      ons = [];
    }
    for (const chunk of chunks(ons)) {
      const list = ons.filter(o => chunk.some(([d]) => d === o.d)), t = stamp(list);
      const data = Object.fromEntries(chunk.map(([d, k]) => ["done." + d, backend.union(k)]));
      if (t) data.updatedAt = new Date(t);
      send(list, backend.update(uid, data), t);
    }
    for (const chunk of chunks(offs))
      send(offs.filter(o => chunk.some(([d]) => d === o.d)), backend.update(uid, Object.fromEntries(chunk.map(([d, k]) => ["done." + d, backend.without(k)]))));
    return Promise.all(sends).then(() => { if (cur === me) ui.changed(); });
  }

  function detach() { try { cur?.unsub?.(); } catch {} cur = null; problem = null; }
  function forget(uid) { if (cur?.uid === uid) detach(); remove(ACCT + uid); if (raw(USER) === uid) remove(USER); ui.changed(); }
  // Signed out (or someone else signed in): take this account's checkmarks off the screen and off the device.
  // Anything the server hasn't confirmed yet is kept, hidden, until the same person saves here again.
  function leave() {
    const uid = raw(USER), was = cur;
    detach();
    if (uid) { const a = acct(uid); if (!a || !a.ops.length) remove(ACCT + uid); remove(USER); }
    if (uid || was) ui.changed();
  }
  // Deletes the record on the server, then the device's copy of it. Needs a connection.
  async function destroy(backend, wait = 15000) {
    const uid = activeUid(), back = cur;
    if (!uid) return false;
    detach(); // so this isn't reported back as "deleted from another device"
    deleting = true;
    try {
      await Promise.race([backend.remove(uid), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), wait))]);
    } catch (e) {
      deleting = false;
      if (back) attach({ uid: back.uid, displayName: back.name }, back.backend);
      throw e;
    }
    forget(uid);
    deleting = false;
    return true;
  }

  return {
    activeUid, view, mark, attach, leave, flush, destroy,
    holds: uid => cur?.uid === uid || activeUid() === uid, // saving to this account already, or about to
    waiting: () => acct(activeUid())?.ops.length || 0,
    attaching: () => !!cur && !cur.ready,
    ready: () => !!cur?.ready, // the server has answered since this page opened
    settled: () => !!cur?.ready && !acct(cur.uid)?.ops.length, // and has everything made here
    problem: () => problem
  };
}
