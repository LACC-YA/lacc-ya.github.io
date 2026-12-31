// Keeps a "YA This Week" Home screen widget and the reading plan the same. The widget can't sign in, so the two meet in one
// small record, widgets/<the widget's own random id> (see firestore.rules):
//   uid   = whose reading plan it is
//   marks = what was checked off in the widget: date (yymmdd), widgetSum of the passage (3), 1 or 0, when (seconds, base 36, 6)
//   seen  = marks up to this time are already in the reading plan
//   done  = what is checked off in the reading plan on the days around today: date and widgetSum
// The page only looks for a record while it saves progress to an account, and only linking a widget makes one.

export const OPS = "(?:\\d{6}[0-9a-z]{3}[01][0-9a-z]{6})";
export const parseOps = s => (String(s || "").match(/.{16}/g) || []).map(op => ({ key: op.slice(0, 9), on: op[9] === "1", at: parseInt(op.slice(10), 36) })).filter(o => o.at >= 0);

// ready() -> may read and write now; done() -> the string above, or null; apply(ops) -> Promise, when they're saved
export function createWidgetSync({ ready, done, apply, changed = () => {} }) {
  let uid = null, unsub = null, backend = null, rows = [], busy = false, again = false, timer = 0;
  const taken = new Map(); // id -> the newest mark already put in from here
  const sent = new Map();  // id -> what was last sent, so two devices that disagree can't keep answering each other
  const extra = new Map(); // id -> marks that came on the link, because the widget couldn't send them itself

  function follow(u, b) {
    if (u === uid) return;
    unsub?.(); unsub = null; rows = []; uid = u; backend = b; sent.clear(); taken.clear();
    if (u) unsub = b.watch(u, list => { if (uid !== u) return; rows = list; changed(); settle(); }, () => { if (uid === u) { uid = null; unsub = null; } }); // refused: carry on without
  }
  async function settle() {
    if (busy) { again = true; return; }
    if (!uid || !rows.length || !ready()) return;
    busy = true;
    const u = uid, b = backend;
    try {
      for (const r of rows) {
        const from = Math.max(r.seen || 0, taken.get(r.id) || 0), ops = [...parseOps(r.marks), ...parseOps(extra.get(r.id))].filter(o => o.at > from).sort((a, z) => a.at - z.at);
        extra.delete(r.id);
        if (ops.length) { await apply(ops); if (uid !== u) return; taken.set(r.id, ops[ops.length - 1].at); }
        const now = done(), seen = Math.max(from, taken.get(r.id) || 0), key = now + "|" + seen;
        if (now === null || !ready() || sent.get(r.id) === key) continue;
        sent.set(r.id, key);
        if (now === r.done && seen === (r.seen || 0)) continue;
        b.save(r.id, { done: now, seen }).catch(() => sent.delete(r.id));
      }
    } finally { busy = false; if (again) { again = false; soon(); } }
  }
  const soon = () => { if (!uid) return; clearTimeout(timer); timer = setTimeout(settle, 700); };
  return {
    follow, soon, count: () => rows.length,
    hand(id, marks) { extra.set(id, (extra.get(id) || "") + marks); soon(); },
    unlink: () => Promise.all(rows.map(r => backend.remove(r.id)))
  };
}
