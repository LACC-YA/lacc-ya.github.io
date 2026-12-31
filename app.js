// LACC YA Calendar — shared calendar for YA, Salt and Light.
// Everyone can view. Signed-in editors (owner + emails in config/editors) can change events.

const OWNER = "noah72496@gmail.com";
const firebaseConfig = {
  apiKey: "AIzaSyAXdWH9ZLdZOnlZHGbVn3HZ3syfKtUrtBc",
  authDomain: "lacc-ya-calendar.firebaseapp.com",
  projectId: "lacc-ya-calendar",
  storageBucket: "lacc-ya-calendar.firebasestorage.app",
  messagingSenderId: "623512315344",
  appId: "1:623512315344:web:218d0f963147c4608445d5"
};
const DEMO = new URLSearchParams(location.search).has("demo");
import { AI_MODELS, AI_DEFAULT_MODEL, askGemini, aiMessage, cleanKey, keyLooksOk } from "./ai.js?v=1798574429";
import { createProgress } from "./progress.js?v=1799104000";
import { createWidgetSync, parseOps, OPS } from "./widget-sync.js?v=1799104000";
// Layout switches (classes on <html>): phone dots + day list, one combined top bar, color key, solid toolbar. All on by default.
const TRY = new Set(["dots", "onebar", "key", "solidbar", "home", "review", "smooth", "banner"]);
(new URLSearchParams(location.search).get("try") || "").split(",").forEach(t => t.trim() && TRY.add(t.trim())); // preview switches, e.g. ?try=home
TRY.forEach(t => document.documentElement.classList.add("try-" + t));
// "review": the Dec 21 design-review fixes, live by default since Dec 21
const REVIEW = TRY.has("review");
// "smooth": faster opening, and a swipe between tabs where the next page follows your finger; live by default since Dec 24
const SMOOTH = TRY.has("smooth");
// "offline": open and edit with no connection, used by the Android app (?try=offline); off for everyone else. See offline.js
const OFFLINE = TRY.has("offline") && !DEMO;
let off = null; // offline.js, once loaded
const dotsOn = () => TRY.has("dots") && matchMedia("(max-width: 640px)").matches;
// optional, mostly for duties. No group = []; older events saved with "YA" (the removed Young Adults group) count as no group
const GROUPS = ["Salt", "Light"];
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
const CATEGORIES = [ // display order everywhere; d* = dark mode colors (white text passes contrast on all fills)
  { name: "Bible Seminar", bg: "#2e7d4f", fg: "#ffffff", accent: "#1f5c39", dbg: "#2e7d4f", dfg: "#ffffff", dac: "#5fbf86" },
  { name: "Church", bg: "#b03a48", fg: "#ffffff", accent: "#852a36", dbg: "#b03a48", dfg: "#ffffff", dac: "#e07a87" },
  { name: "Young Adults", bg: "#0f6fb3", fg: "#ffffff", accent: "#0a5185", dbg: "#0f6fb3", dfg: "#ffffff", dac: "#5aaee8" },
  { name: "College Ministry", bg: "#b45309", fg: "#ffffff", accent: "#863d05", dbg: "#b45309", dfg: "#ffffff", dac: "#f0a35e" },
  { name: "Details", bg: "#ffffff", fg: "#1c2233", accent: "#9aa3b2", dbg: "#263148", dfg: "#e5e8f0", dac: "#6f7d96" },
  { name: "STAFF", bg: "#5b4bb7", fg: "#ffffff", accent: "#433690", dbg: "#5b4bb7", dfg: "#ffffff", dac: "#9a8cf0" }
];
const catOf = ev => CATEGORIES.some(c => c.name === ev.category) ? ev.category : "Young Adults";
const catInfo = name => CATEGORIES.find(c => c.name === name) || CATEGORIES[2];
let forceLight = false; // the printed page is always light
const isDark = () => !forceLight && document.documentElement.dataset.theme === "dark";
const colorsOf = c => isDark() ? { bg: c.dbg, fg: c.dfg, ac: c.dac } : { bg: c.bg, fg: c.fg, ac: c.accent };
const catVars = ev => { const c = colorsOf(catInfo(catOf(ev))); return `--bg:${c.bg};--fg:${c.fg};--ac:${c.ac}`; };
const isMulti = ev => !!ev.endDate && ev.endDate > ev.date;
// order within a day: all-day events in category order, then timed events by start time (any category), then duties; ties go by category order
const section = ev => ev.kind === "duty" ? 2 : ev.allDay || !ev.start ? 0 : 1;
const catRank = ev => CATEGORIES.findIndex(c => c.name === catOf(ev));
const dayOrder = (a, b) => section(a) - section(b) || (section(a) === 1 ? a.start.localeCompare(b.start) : 0) || catRank(a) - catRank(b);
const sortEvs = (a, b) => dayOrder(a, b) || a.title.localeCompare(b.title);
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

// ---------- date helpers (all local, dates stored as "YYYY-MM-DD") ----------
const pad = n => String(n).padStart(2, "0");
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const addMonths = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth() + n, 1); const last = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate(); x.setDate(Math.min(d.getDate(), last)); return x; };
const startOfWeek = d => addDays(d, -d.getDay());
const todayStr = () => ymd(new Date());
function fmtTime(t, compact) {
  if (!t) return "";
  let [h, m] = t.split(":").map(Number);
  const ap = h >= 12 ? (compact ? "pm" : " PM") : (compact ? "am" : " AM");
  h = h % 12 || 12;
  return compact ? `${h}${m ? ":" + pad(m) : ""}${ap}` : `${h}:${pad(m)}${ap}`;
}
function fmtDateShort(s) { const d = parse(s); return `${DOW[d.getDay()]}, ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}`; }
function fmtDateLong(s) {
  const d = parse(s);
  return `${DOW[d.getDay()]}, ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}, ${d.getFullYear()}`;
}
function whenText(ev) {
  let t = fmtDateLong(ev.date);
  if (ev.endDate && ev.endDate !== ev.date) t += ` – ${fmtDateLong(ev.endDate)}`;
  if (!ev.allDay && ev.start) t += ` · ${fmtTime(ev.start)}${ev.end ? " – " + fmtTime(ev.end) : ""}`;
  else if (ev.kind !== "duty") t += " · All day";
  return t;
}

// ---------- tiny DOM helper (text only, never HTML from data) ----------
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "text") n.textContent = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
}
const $ = s => document.querySelector(s);

// ---------- state ----------
// The open tab is kept with this page in the browser's history (history.state.tab), so a refresh stays on it.
// Opening the calendar anew (icon, link, widget, new browser tab) has none there and starts on Upcoming.
function tabHere() { const t = history.state?.tab; return ["home", "reading", "month", "plans"].includes(t) ? t : null; }
function keepTab() { try { if (tabHere() !== state.view) history.replaceState({ ...history.state, tab: state.view }, ""); } catch {} }
const state = {
  view: tabHere() || (TRY.has("home") && !new URLSearchParams(location.search).has("view") ? "home" : ["reading", "plans"].includes(localStorageGet("view")) ? localStorageGet("view") : "month"),
  cursor: new Date(),
  group: NEW_NAME[(localStorageGet("group") || "").toLowerCase()] || localStorageGet("group") || "all",
  dutiesOnly: false,
  hiddenCats: new Set(JSON.parse(localStorageGet("hiddenCats") || "[]")),
  events: [],
  ownEvents: [],
  churchEvents: [],
  masterEvents: [],
  announcement: null,
  churchUpdated: null,
  user: null,
  editors: [],
  loaded: false
};
function localStorageGet(k) { try { return localStorage.getItem("yacal." + k); } catch { return null; } }
function localStorageSet(k, v) { try { localStorage.setItem("yacal." + k, v); } catch {} }
const isOwner = () => !!state.user && state.user.email?.toLowerCase() === OWNER;
const isEditorRole = () => isOwner() || (!!state.user && state.editors.includes(state.user.email?.toLowerCase()));
// no editing while the screen still shows the remembered copy ("smooth"), so old data is never saved back
// ("offline" checks every change against the server before sending it, so there it's safe)
const isEditor = () => (!state.stale || !!off) && isEditorRole();

// ---------- event logic ----------
function groupKey(ev) {
  const g = ev.groups || [];
  if (g.includes("YA") || (g.includes("Salt") && g.includes("Light")) || !g.length) return "ya";
  return g.includes("Salt") ? "salt" : "light";
}
function groupLabel(ev) {
  const g = ev.groups || [];
  if (g.includes("YA") || !g.length) return null;
  return g.map(n => namesOn(ev.date)[n.toLowerCase()] || n).join(" · ");
}
function nameOn(group, date) { return namesOn(date)[group.toLowerCase()] || group; }
function visible(ev) {
  if (state.dutiesOnly && ev.kind !== "duty") return false;
  if (state.hiddenCats.has(catOf(ev))) return false;
  if (state.group === "all") return true;
  const g = ev.groups || [];
  return !g.length || g.includes("YA") || g.includes(state.group);
}
// how many of the three filters (group, duties only, categories) are on
const filtersOn = () => (state.group !== "all") + state.dutiesOnly + (state.hiddenCats.size > 0);
function eventsOn(day) {
  return state.events
    .filter(ev => ev.date <= day && (ev.endDate || ev.date) >= day && visible(ev))
    .sort(sortEvs);
}

// ---------- stores ----------
function clean(o) { const r = {}; for (const [k, v] of Object.entries(o)) if (v !== undefined && k !== "id") r[k] = v; return r; }

async function firebaseStore() {
  const fb = await import(OFFLINE ? "./vendor/firebase-offline.js" : "./vendor/firebase.js");
  const app = fb.initializeApp(firebaseConfig);
  const auth = fb.getAuth(app);
  const db = fb.getFirestore(app);
  const evCol = fb.collection(db, "events");
  const { eventFeed, GONE } = await import("./sync.js?v=1799101000"); // starts from a saved copy, to keep database reads low
  const feed = eventFeed(fb, evCol, "backups/events.json");
  const stamp = () => ({ updatedAt: fb.serverTimestamp(), updatedBy: auth.currentUser?.email || null });
  let unsubEditors = null;
  fb.getRedirectResult(auth).catch(() => {});
  return {
    subscribe: feed.subscribe,
    onAuth(cb) {
      fb.onAuthStateChanged(auth, u => {
        if (unsubEditors) { unsubEditors(); unsubEditors = null; }
        state.editors = [];
        if (u) unsubEditors = fb.onSnapshot(fb.doc(db, "config", "editors"),
          s => { state.editors = (s.data()?.emails || []).map(e => e.toLowerCase()); cb(u); },
          () => cb(u));
        cb(u);
      });
    },
    async signIn() {
      const p = new fb.GoogleAuthProvider();
      p.setCustomParameters({ prompt: "select_account" });
      try { await fb.signInWithPopup(auth, p); }
      catch (e) {
        if (e.code === "auth/popup-closed-by-user") return false;
        if (["auth/popup-blocked", "auth/operation-not-supported-in-this-environment", "auth/cancelled-popup-request"].includes(e.code)) await fb.signInWithRedirect(auth, p);
        else throw e;
      }
    },
    signOut: () => fb.signOut(auth),
    // Bible reading progress: one record per person, progress/<uid> (see progress.js and firestore.rules)
    progress: (() => {
      const ref = uid => fb.doc(db, "progress", uid);
      return {
        watch: (uid, cb, onErr) => fb.onSnapshot(ref(uid), { includeMetadataChanges: true }, s => cb(s.data() || null, { fromCache: s.metadata.fromCache, pending: s.metadata.hasPendingWrites }), onErr),
        merge: (uid, data) => fb.setDoc(ref(uid), data, { merge: true }),
        update: (uid, data) => fb.updateDoc(ref(uid), data),
        remove: uid => fb.deleteDoc(ref(uid)),
        list: async () => (await fb.getDocs(fb.collection(db, "progress"))).docs.map(d => d.data()), // the rules allow this for the owner only
        union: keys => fb.arrayUnion(...keys),
        without: keys => fb.arrayRemove(...keys)
      };
    })(),
    // Home screen widgets that sync their reading checkmarks: widgets/<the widget's id> (see widget-sync.js and firestore.rules)
    widgets: (() => {
      const ref = id => fb.doc(db, "widgets", id), confirmed = { includeMetadataChanges: true };
      return {
        // -> { uid } of a linked widget, null when it isn't linked, undefined when the database doesn't answer or refuses
        look: id => new Promise(ok => {
          let stop = null, over = false;
          const end = v => { if (over) return; over = true; clearTimeout(slow); ok(v); setTimeout(() => stop?.()); }, slow = setTimeout(end, 6000);
          stop = fb.onSnapshot(ref(id), confirmed, s => { if (!s.metadata.fromCache) end(s.data() || null); }, () => end());
        }),
        watch: (uid, cb, onErr) => fb.onSnapshot(fb.query(fb.collection(db, "widgets"), fb.where("uid", "==", uid)), confirmed,
          s => { if (!s.metadata.fromCache && !s.metadata.hasPendingWrites) cb(s.docs.map(d => ({ ...d.data(), id: d.id }))); }, onErr),
        link: (id, data) => fb.setDoc(ref(id), data),
        save: (id, data) => fb.updateDoc(ref(id), data),
        remove: id => fb.deleteDoc(ref(id))
      };
    })(),
    async add(ev) {
      const r = fb.doc(evCol);
      await feed.write([{ id: r.id, data: clean(ev) }], () => fb.setDoc(r, { ...clean(ev), ...stamp() }));
      return r.id;
    },
    async addMany(list) {
      const refs = list.map(() => fb.doc(evCol));
      await feed.write(list.map((ev, i) => ({ id: refs[i].id, data: clean(ev) })), async () => {
        for (let i = 0; i < list.length; i += 400) {
          const b = fb.writeBatch(db);
          list.slice(i, i + 400).forEach((ev, j) => b.set(refs[i + j], { ...clean(ev), ...stamp() }));
          await b.commit();
        }
      });
      return refs.map(r => r.id);
    },
    subscribeAnnouncement: cb => fb.onSnapshot(fb.doc(db, "config", "announcement"), s => cb(s.exists() ? s.data() : null, s.metadata.fromCache), () => cb(null)),
    setAnnouncement: data => fb.setDoc(fb.doc(db, "config", "announcement"), { ...data, updatedAt: fb.serverTimestamp(), updatedBy: auth.currentUser?.email || null }),
    logHistory: entry => fb.addDoc(fb.collection(db, "history"), { ...entry, at: fb.serverTimestamp(), by: auth.currentUser?.email || null }),
    async loadHistory() {
      const s = await fb.getDocs(fb.query(fb.collection(db, "history"), fb.orderBy("at", "desc"), fb.limit(150)));
      return s.docs.map(d => { const x = d.data(); return { id: d.id, ...x, at: x.at?.toDate ? x.at.toDate() : new Date() }; });
    },
    updateMany: pairs => feed.write(pairs.map(p => ({ id: p.id, data: clean(p.data) })), async () => { // [{id, data}]
      for (let i = 0; i < pairs.length; i += 400) {
        const b = fb.writeBatch(db);
        pairs.slice(i, i + 400).forEach(p => b.set(fb.doc(evCol, p.id), { ...clean(p.data), ...stamp() }));
        await b.commit();
      }
    }),
    // deleted events are overwritten with a marker, not removed, so other people's phones hear about it (see sync.js)
    removeMany: ids => feed.write(ids.map(id => ({ id, data: null })), async () => {
      for (let i = 0; i < ids.length; i += 400) {
        const b = fb.writeBatch(db);
        ids.slice(i, i + 400).forEach(id => b.set(fb.doc(evCol, id), { ...GONE, ...stamp() }));
        await b.commit();
      }
    }),
    setEditors: emails => fb.setDoc(fb.doc(db, "config", "editors"), { emails, updatedAt: fb.serverTimestamp() }),
    // Gemini key for type-it-in: editors can read it, only the owner can change it (see firestore.rules)
    subscribeAi: cb => fb.onSnapshot(fb.doc(db, "config", "ai"), s => cb(s.exists() ? s.data() : null), () => cb(null)),
    setAi: data => fb.setDoc(fb.doc(db, "config", "ai"), { ...data, updatedAt: fb.serverTimestamp(), updatedBy: auth.currentUser?.email || null }),
    clearAi: () => fb.deleteDoc(fb.doc(db, "config", "ai")),
    // "offline": look at each event on the server and only then write, all in one step. decide() says send, same, skip or clash
    send: (list, decide) => fb.runTransaction(db, async t => {
      const snaps = await Promise.all(list.map(x => t.get(fb.doc(evCol, x.id))));
      return list.map((x, i) => {
        const now = snaps[i].exists() && !snaps[i].data().gone ? snaps[i].data() : null, verdict = decide(x, now);
        if (verdict === "send") t.set(fb.doc(evCol, x.id), { ...(x.data ? clean(x.data) : GONE), ...stamp() });
        return { x, now, verdict };
      });
    }),
    sendHistory: (id, entry) => fb.setDoc(fb.doc(db, "history", id), { ...entry, at: fb.serverTimestamp(), by: auth.currentUser?.email || null })
  };
}

function demoStore() {
  let events = sampleEvents(), listeners = [], authCb = null, n = 1000, ann = null, annCb = null, ai = null, aiCb = null;
  const hist = [];
  const emit = () => listeners.forEach(cb => cb(events.map(e => ({ ...e }))));
  return {
    subscribe(cb) { listeners.push(cb); setTimeout(() => cb(events.map(e => ({ ...e }))), 50); },
    onAuth(cb) { authCb = cb; cb(null); },
    async signIn() { state.editors = ["editor@example.com"]; authCb({ email: OWNER, displayName: "Noah (demo)" }); },
    async signOut() { authCb(null); },
    async add(ev) { const id = "d" + n++; events.push({ ...clean(ev), id }); emit(); return id; },
    async addMany(list) { const ids = list.map(ev => { const id = "d" + n++; events.push({ ...clean(ev), id }); return id; }); emit(); return ids; },
    subscribeAnnouncement(cb) { annCb = cb; setTimeout(() => cb(ann), 60); },
    async setAnnouncement(data) { ann = (data.items && data.items.length) || data.text ? data : null; annCb && annCb(ann); },
    async logHistory(entry) { hist.unshift({ ...entry, id: "h" + n++, at: new Date(), by: OWNER }); },
    async loadHistory() { return hist; },
    async updateMany(pairs) { pairs.forEach(p => { const i = events.findIndex(e => e.id === p.id); if (i >= 0) events[i] = { ...clean(p.data), id: p.id }; else events.push({ ...clean(p.data), id: p.id }); }); emit(); },
    async removeMany(ids) { events = events.filter(e => !ids.includes(e.id)); emit(); },
    async setEditors(emails) { state.editors = emails; authCb({ email: OWNER, displayName: "Noah (demo)" }); },
    subscribeAi(cb) { aiCb = cb; setTimeout(() => aiCb && aiCb(ai), 30); return () => { aiCb = null; }; },
    async setAi(data) { ai = { ...data }; aiCb && aiCb(ai); },
    async clearAi() { ai = null; aiCb && aiCb(null); }
  };
}
function sampleEvents() {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  const out = [];
  const d = (mm, dd) => ymd(new Date(y, m + mm, dd));
  for (let mm = -1; mm <= 2; mm++) {
    const first = new Date(y, m + mm, 1), days = new Date(y, m + mm + 1, 0).getDate();
    let satIdx = 0;
    for (let dd = 1; dd <= days; dd++) {
      const day = new Date(first.getFullYear(), first.getMonth(), dd), dow = day.getDay(), s = ymd(day);
      if (dow === 0) out.push({ title: "Sunday Service", date: s, allDay: false, start: "11:00", end: "12:30", groups: ["YA"], kind: "event", location: "Main sanctuary" });
      if (dow === 3) out.push({ title: "YA Bible Study", date: s, allDay: false, start: "19:30", end: "21:00", groups: ["YA"], kind: "event" });
      if (dow === 6) {
        out.push({ title: "Saturday Fellowship", date: s, allDay: false, start: "17:00", end: "20:00", groups: ["YA"], kind: "event", notes: "Dinner at 5, fellowship after." });
        out.push({ title: satIdx % 2 ? "Cooking – Light (S)" : "Cooking – Salt (B)", date: s, allDay: true, groups: [satIdx % 2 ? "Light" : "Salt"], kind: "duty", who: satIdx % 2 ? "S.Grace, S.Hannah" : "B.Noah, B.Daniel" });
        out.push({ title: satIdx % 2 ? "Cleaning – Salt (S)" : "Cleaning – Light (B)", date: s, allDay: true, groups: [satIdx % 2 ? "Salt" : "Light"], kind: "duty", who: satIdx % 2 ? "S.Christiana, S.Ruth" : "B.Samuel, B.Joel" });
        satIdx++;
      }
      if (dow === 5 && dd <= 7) out.push({ title: "Salt group prayer meeting", date: s, allDay: false, start: "20:00", end: "21:00", groups: ["Salt"], kind: "event" });
      if (dow === 2 && dd > 7 && dd <= 14) out.push({ title: "Light group outing", date: s, allDay: false, start: "19:00", groups: ["Light"], kind: "event", location: "TBD" });
    }
  }
  for (let k = 0; k < 6; k++) out.push({ title: "Leaders meeting", date: ymd(addDays(new Date(y, m, 3), 7 * k)), allDay: false, start: "21:00", groups: ["YA"], kind: "event", category: "STAFF", seriesId: "demoSeries" });
  out.push({ title: "YA Staff meeting", date: d(0, 12), allDay: false, start: "14:00", end: "15:30", groups: ["YA"], kind: "event" });
  out.push({ title: "Christmas Service", date: ymd(new Date(y, 11, 25)), allDay: false, start: "10:00", end: "12:00", groups: ["YA"], kind: "event" });
  out.push({ title: "Winter retreat", date: d(1, 9), endDate: d(1, 11), allDay: true, groups: ["YA"], kind: "event", location: "Camp" });
  return out.map((e, i) => ({ ...e, id: "s" + i }));
}

let store;

// ---------- Plans tab: Bible reading plan + Saturday duties (translation, cooking and cleaning) + Sunday duties (dishes and cleaning) ----------
// reading-plan.json: { "title": "...", "days": { "2027-01-01": "Genesis 1–3", ... } }  (added once the list is ready)
let readingPlan = null;
fetch("reading-plan.json?t=" + Date.now()).then(r => r.ok ? r.json() : null).then(j => { if (j && j.days) { readingPlan = j; saveCache(); if (state.view === "plans" || state.view === "reading" || (SMOOTH && state.view === "home")) render(); } }).catch(() => {}).then(() => takeWidgetMarks());
const readingFor = ds => readingPlan?.days?.[ds] || null;
// Checkmarks: which readings this person has marked as read, as { "2027-01-05": ["genesis 5", ...] }. A mark belongs to a
// date and its passage, so when the plan file is corrected or replaced, a different passage starts out unmarked.
// They're kept on this device (localStorage "yacal.readDone") unless the person turns on saving to their account on the
// Reading tab (progress.js).
const readKey = t => t.toLowerCase().replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+/g, " ").trim();
const progress = createProgress({
  storage: { getItem: k => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v), removeItem: k => localStorage.removeItem(k) },
  ui: {
    changed: () => progressChanged(),
    ask: n => askDeviceMarks(n),
    deleted: () => toast("Your saved progress was deleted on another device"),
    failed: e => { toast("Couldn't save progress to your account (" + (e?.code || e?.message) + "). Your checkmarks stay on this device.", true); progressChanged(); }
  }
});
const deviceMarks = () => {
  try { const j = JSON.parse(localStorageGet("readDone") || "{}"); return j && typeof j === "object" && !Array.isArray(j) ? j : {}; } catch { return {}; }
};
const savingTo = () => DEMO ? null : progress.activeUid(); // the account whose checkmarks are on screen
const loadMarks = () => (!DEMO && progress.view()) || deviceMarks();
let readMarks = loadMarks();
const isRead = (ds, text) => Array.isArray(readMarks[ds]) && readMarks[ds].includes(readKey(text));
// one round tick per reading of the day; the whole line is the button
function readTicks(ds, cls = "") {
  return el("div", { class: "rlist " + cls, role: "group", "aria-label": "Bible reading, " + fmtDateShort(ds) },
    readingFor(ds).split("\n").filter(t => t.trim()).map(t => el("button", { class: "rtick", type: "button", role: "checkbox", "aria-checked": String(isRead(ds, t)), "data-read": ds, text: t.trim() })));
}
// the same reading can be on the page more than once, so update every copy in place (keeps the scroll position and the focus)
function showMarks() {
  document.querySelectorAll(".rtick").forEach(b => { const v = String(isRead(b.dataset.read, b.textContent)); if (b.getAttribute("aria-checked") !== v) b.setAttribute("aria-checked", v); });
  document.querySelectorAll(".reading").forEach(n => n.refresh?.()); // the Reading tab's stats
}
function toggleRead(ds, text) {
  const was = isRead(ds, text), k = readKey(text);
  try {
    if (savingTo()) progress.mark(ds, k, !was);
    else {
      const all = deviceMarks(), day = (Array.isArray(all[ds]) ? all[ds] : []).filter(x => x !== k); // read again first: another tab may have added marks
      if (!was) day.push(k);
      if (day.length) all[ds] = day; else delete all[ds];
      localStorage.setItem("yacal.readDone", JSON.stringify(all));
    }
  } catch { toast("Couldn't save the checkmark on this device", true); return; }
  readMarks = loadMarks();
  showMarks();
  // ask the browser not to clear it when space runs low (Firefox would show a question, so not there)
  if (!was && !/firefox/i.test(navigator.userAgent)) try { navigator.storage?.persist?.().catch(() => {}); } catch {}
}
// Checkmarks from the "YA This Week" Home screen widget. A linked widget syncs by itself (widget-sync.js). Until then, or when it
// couldn't send something, it puts its checkmarks on the end of the link that opens the calendar: #read= and, for each, date
// (yymmdd), widgetSum of the passage (3), 1 or 0, and when (seconds, base 36, 6), then &w= and the widget's id.
// They go through toggleRead, so they land in the same place as a tap here. The first time, the person is asked. Each one counts
// once ("yacal.widgetRead" keeps when), so opening an old link again never undoes something changed here since.
const widgetSum = t => { let h = 0; for (const c of readKey(t)) h = (h * 31 + c.codePointAt(0)) % 46656; return h.toString(36).padStart(3, "0"); };
const WIDGET_LINK = new RegExp(`^#read=(${OPS}{0,40})(?:&w=([0-9a-z]{32}))?$`);
const widgetReading = o => { const ds = `20${o.key.slice(0, 2)}-${o.key.slice(2, 4)}-${o.key.slice(4, 6)}`; return { ...o, ds, text: readingFor(ds)?.split("\n").find(t => t.trim() && widgetSum(t) === o.key.slice(6)) }; };
const widgetSync = createWidgetSync({
  ready: () => !!readingPlan && !!savingTo() && progress.settled(),
  done: () => Array.from({ length: 16 }, (_, i) => ymd(addDays(new Date(), i - 2))).flatMap(ds => (readingFor(ds) || "").split("\n").filter(t => t.trim() && isRead(ds, t)).map(t => ds.slice(2).replace(/-/g, "") + widgetSum(t))).join(""),
  apply: async ops => {
    let n = 0;
    for (const o of ops.map(widgetReading)) if (o.text && isRead(o.ds, o.text) !== o.on) { toggleRead(o.ds, o.text); n++; }
    await Promise.race([progress.flush(), new Promise(r => setTimeout(r, 15000))]); // offline: they wait in progress.js, on the device
    if (n) toast("Bible reading updated from your widget", true);
  },
  changed: () => document.querySelectorAll(".rd-acct").forEach(b => b.update())
});
let storeReady; const storeUp = new Promise(ok => { storeReady = ok; }); // the database code has loaded
const freeDialog = () => dlg.open ? new Promise(ok => dlg.addEventListener("close", () => ok(freeDialog()), { once: true })) : null; // don't replace a form someone is filling in
async function takeWidgetMarks() {
  const [, sent = "", id] = WIDGET_LINK.exec(location.hash) || [];
  if ((!sent && !id) || DEMO || !readingPlan) return;
  history.replaceState(history.state, "", location.pathname + location.search);
  if (id && !(Number(localStorageGet("widgetNo." + id)) > Date.now() - 30 * 86400000)) {
    await Promise.race([storeUp, new Promise(r => setTimeout(r, 8000))]);
    const linked = store?.widgets ? await store.widgets.look(id) : undefined;
    if (linked && linked.uid === savingTo()) return sent ? widgetSync.hand(id, sent) : undefined;
    if (linked === null) { await freeDialog(); return askWidgetLink(id, sent); }
  }
  if (sent) { await freeDialog(); putWidgetMarks(sent); }
}
// Checkmarks from the link, for a widget that isn't linked. agreed: the person has just said yes to linking it
function putWidgetMarks(sent, agreed) {
  let seen = null;
  try { seen = JSON.parse(localStorageGet("widgetRead")); } catch {}
  const known = !!seen && typeof seen === "object" && !Array.isArray(seen);
  if (!known) seen = {};
  const ops = parseOps(sent).filter(o => !(seen[o.key] >= o.at)).map(widgetReading).filter(o => o.text);
  // an undo counts only for a checkmark that came from the widget, so it can't take away one made here
  const news = ops.filter(o => isRead(o.ds, o.text) !== o.on && (o.on || seen[o.key]));
  if (!known && !news.length) return;
  const put = () => {
    for (const o of news) {
      toggleRead(o.ds, o.text);
      if (isRead(o.ds, o.text) !== o.on) return; // this device can't store it; toggleRead has said so
    }
    for (const o of ops) seen[o.key] = o.at;
    try { localStorage.setItem("yacal.widgetRead", JSON.stringify(Object.fromEntries(Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 200)))); } catch {}
    if (news.length && !agreed) toast("Bible reading updated from your widget", true);
  };
  if (known || agreed) return put();
  openDialog(el("h2", { text: "Add checkmarks from your widget?" }),
    el("p", { text: `Your Home screen widget sent ${count(news.length, "Bible reading change")}. If you say yes, it will keep your reading plan here up to date whenever it opens this calendar.` }),
    el("div", { class: "actions" }, el("button", { class: "btn primary", text: "Yes, add", onclick: () => { closeDialog(); put(); } }),
      el("button", { class: "btn", text: "No", onclick: () => closeDialog() })));
}
// Linking: asked when a widget that isn't linked opens the calendar. The yes is kept for a few minutes, because signing in can
// reload the page, and linkWidget runs once the account is saving here.
const LINK = "yacal.widgetLink";
function askWidgetLink(id, sent) {
  openDialog(el("h2", { text: "Keep your widget in sync?" }),
    el("p", { text: "What you check off in your YA This Week widget will go into your reading plan by itself, and what you check off here will show in the widget." }),
    savingTo() ? null : el("p", { text: "For this, your progress is saved to your Google account. You'll sign in next." }),
    el("div", { class: "actions" },
      el("button", { class: "btn primary", text: "Yes, keep in sync", onclick: () => {
        closeDialog();
        try { sessionStorage.setItem(LINK, JSON.stringify({ id, sent, at: Date.now() })); } catch {}
        if (savingTo()) linkWidget(); else progressSignIn();
      } }),
      el("button", { class: "btn", text: "No", onclick: () => { closeDialog(); localStorageSet("widgetNo." + id, String(Date.now())); if (sent && localStorageGet("widgetRead")) putWidgetMarks(sent); } })));
}
async function linkWidget() {
  let want = null;
  try { want = JSON.parse(sessionStorage.getItem(LINK)); } catch {}
  if (!want || !store?.widgets || !readingPlan || !savingTo() || !progress.ready()) return;
  sessionStorage.removeItem(LINK);
  if (!(Date.now() - want.at < 900000)) return;
  putWidgetMarks(want.sent, true);
  try {
    await store.widgets.link(want.id, { uid: savingTo(), marks: want.sent, done: "", seen: Math.max(0, ...parseOps(want.sent).map(o => o.at)) });
    toast("Your widget and reading plan now stay in sync");
  } catch (e) { toast("Couldn't link your widget: " + (e.code || e.message), true); }
}
addEventListener("hashchange", keepTab); // a widget link into an open calendar makes a new history entry
addEventListener("hashchange", takeWidgetMarks);
document.addEventListener("click", e => { const b = e.target.closest?.(".rtick"); if (b) toggleRead(b.dataset.read, b.textContent); });
const rereadMarks = () => { readMarks = loadMarks(); showMarks(); if (state.view === "reading") drawReading(); };
addEventListener("storage", e => { if (e.key === "yacal.readDone" || e.key === null) rereadMarks(); else if (e.key?.startsWith("yacal.progress.")) progressChanged(); });
addEventListener("pageshow", e => { if (e.persisted) rereadMarks(); });
const isDish = ev => /^\s*dish\b/i.test(ev.title || "");
const dishName = ev => (ev.who || ev.title.replace(/^\s*dish\s*[:\-–]?\s*/i, "")).trim();
// Sunday cleaning: sunday-cleaning.json (from the 2027 YA Master's Schedule tab, "Sun Cleaning" column), keyed by Sunday.
// A calendar item titled "Sun cleaning: ..." on that Sunday wins over the file, so editors can change one on the site.
let sundayCleaning = null;
fetch("sunday-cleaning.json?t=" + Date.now()).then(r => r.ok ? r.json() : null).then(j => { if (j && j.days) { sundayCleaning = j; saveCache(); if (state.view === "plans" || state.view === "home") render(); } }).catch(() => {});
const isSunClean = ev => /^\s*sun(day)?\s*clean/i.test(ev.title || "");
// group name only: "Salt (all)" or "All Salt" reads as "Salt"
const sunCleanName = ev => (ev.who || ev.title.replace(/^\s*sun(day)?\s*cleaning\s*[:\-–]?\s*/i, ""))
  .replace(/\(\s*all\s*\)/gi, "").replace(/^\s*all\s+/i, "").replace(/\s+all\s*$/i, "").replace(/\s{2,}/g, " ").trim();
// how an item's name shows on the calendar: Sunday cleaning reads "Cleaning: Salt"
const shownTitle = ev => isSunClean(ev) && sunCleanName(ev) ? "Cleaning: " + sunCleanName(ev) : (ev.title || "");
// Saturday translation: saturday-translation.json (from the 2027 YA Master's Schedule tab, "Sat Translator" column), keyed by Saturday.
// "order" is the usual rotation. Retreat and seminar weeks hold that word instead of a name and show in gray.
let satTranslation = null;
fetch("saturday-translation.json?t=" + Date.now()).then(r => r.ok ? r.json() : null).then(j => { if (j && j.days) { satTranslation = j; saveCache(); if (state.view === "plans" || state.view === "home") render(); } }).catch(() => {});
const noTranslator = n => /retreat|seminar|joint|fellowship|tbd/i.test(n);
// Saturday cooking and cleaning teams: the calendar's own items, "Cooking - Light (B)" reads "Light Brothers"
const isCooking = ev => /^\s*(sat(urday)?\s*)?cooking\b/i.test(ev.title || ""), isSatClean = ev => /^\s*(sat(urday)?\s*)?cleaning\b/i.test(ev.title || "");
const teamName = ev => (ev.title.replace(/^\s*(sat(urday)?\s*)?(cooking|cleaning)\s*[:\-–—]?\s*/i, "") || ev.who || "")
  .replace(/\(\s*s\s*\)/gi, "Sisters").replace(/\(\s*b\s*\)/gi, "Brothers").trim();
// both Sunday duties for one date: { dish: { items, text }, clean: { items, text } }
function sundayDuties(ds) {
  const on = f => state.events.filter(ev => f(ev) && ev.date <= ds && (ev.endDate || ev.date) >= ds);
  const dish = on(isDish), clean = on(isSunClean);
  return { dish: { items: dish, text: dish.map(dishName).join(", ") || (sundayCleaning?.dishes?.[ds] || "") }, // the file only names the weeks with no dish duty
           clean: { items: clean, text: clean.length ? clean.map(sunCleanName).join(", ") : (sundayCleaning?.days?.[ds] || "") } };
}
// one duty as a labelled line; it opens its calendar item, or lets an editor assign it
function dutyLine(label, part, forPrint, assign) {
  const open = !forPrint && part.items.length ? () => openEvent(part.items[0]) : !forPrint && assign && isEditor() ? assign : null;
  return el(open ? "button" : "div", { class: "pduty", onclick: open },
    el("span", { class: "plab", text: label }),
    el("span", { class: "pname" + (part.text && !part.muted ? "" : " muted"), text: part.text || (open && !part.items.length ? "＋ Assign" : "Not assigned yet") }));
}
// one Sunday's two duties
function dutyLines(ds, forPrint = false) {
  const d = sundayDuties(ds);
  return el("div", { class: "pduties" },
    dutyLine("Dishes", d.dish, forPrint, () => openForm({ date: ds, title: "Dish: ", kind: "duty", category: "Details" })),
    dutyLine("Cleaning", d.clean, forPrint));
}
// one Saturday's three duties; a retreat or seminar week with no team on the calendar just says so
function satLines(ds, forPrint = false) {
  const who = satTranslation?.days?.[ds] || "", off = noTranslator(who);
  const team = f => { const items = state.events.filter(ev => f(ev) && ev.date <= ds && (ev.endDate || ev.date) >= ds);
    return { items, text: items.map(teamName).join(", ") }; };
  const cook = team(isCooking), clean = team(isSatClean);
  if (off && !cook.items.length && !clean.items.length) return el("span", { class: "pval muted", text: who });
  return el("div", { class: "pduties" },
    dutyLine("Translation", { items: [], text: who, muted: off }, forPrint),
    dutyLine("Cooking", cook, forPrint),
    dutyLine("Cleaning", clean, forPrint));
}
// keep each Plans card's scroll position while the page redraws; the first time, scroll to today
const plansScroll = {};
function scrollBox(key, ...rows) {
  const box = el("div", { class: "prows pscroll" }, ...rows);
  box.addEventListener("scroll", () => { plansScroll[key] = box.scrollTop; }, { passive: true });
  requestAnimationFrame(() => {
    if (plansScroll[key] != null) { box.scrollTop = plansScroll[key]; return; }
    const now = box.querySelector(".now");
    if (now) box.scrollTop = Math.max(0, now.offsetTop - 6 - (now.previousElementSibling ? now.previousElementSibling.offsetHeight : 0));
  });
  return box;
}
// keyboard: a long list of readings is one Tab stop (today's first reading); Up and Down move through the readings
function oneTabStop(box) {
  const ticks = () => [...box.querySelectorAll(".rtick")];
  box.stops = () => { const all = ticks(), stop = all.find(b => b.tabIndex === 0 && b.hasAttribute("tabindex")) || box.querySelector(".now .rtick") || all[0]; all.forEach(b => { b.tabIndex = b === stop ? 0 : -1; }); }; // again after adding days
  box.stops();
  box.addEventListener("focusin", e => { if (!e.target.matches(".rtick")) return; box.querySelectorAll('.rtick[tabindex="0"]').forEach(b => { b.tabIndex = -1; }); e.target.tabIndex = 0; });
  box.addEventListener("keydown", e => {
    const all = ticks(), i = all.indexOf(e.target), to = i < 0 ? null : e.key === "ArrowDown" ? all[i + 1] : e.key === "ArrowUp" ? all[i - 1] : null;
    if (!to?.offsetParent) return; // the end of the list, or days still folded away
    e.preventDefault(); to.focus();
  });
  return box;
}
// ---------- Home tab: the coming week at a glance ----------
// memory-verses.json: { "verses": { "2026-12-20": { "ref": "John 3:16", "text": "..." }, ... } }  keyed by the week's Sunday
let memoryVerses = null;
fetch("memory-verses.json?t=" + Date.now()).then(r => r.ok ? r.json() : null).then(j => { if (j && j.verses) { memoryVerses = j; saveCache(); if (state.view === "home" || state.view === "plans") render(); } }).catch(() => {});
// on screen: today and the next six days. On paper: always the Monday to Sunday that today is in
function homeDays(forPrint) { const t0 = new Date(), a = forPrint ? addDays(t0, -((t0.getDay() + 6) % 7)) : t0; return [...Array(7)].map((_, i) => ymd(addDays(a, i))); }
// Memory verses move on every Saturday (Noah, Dec 30): from then on the highlighted verse is the one for the next day's Sunday.
// On that Saturday the three are called by where they really fall: this week, next week and the week after
const VERSE_LABELS = ["Last week", "This week", "Next week"];
function verseWeek() {
  const t0 = new Date(), sat = t0.getDay() === 6;
  return { sunday: ymd(addDays(t0, sat ? 1 : -t0.getDay())), labels: sat ? ["This week", "Next week", "In 2 weeks"] : VERSE_LABELS };
}
function homeView(forPrint = false) {
  const t0 = new Date(), today = todayStr(), days = homeDays(forPrint);
  // each verse belongs to a Sunday. On screen the next one comes up a day early, on Saturday (verseWeek); the printout's
  // verse is the one for its Monday, so the page is the same whichever day it's printed
  const vw = forPrint ? { sunday: ymd(addDays(parse(days[0]), -1)), labels: VERSE_LABELS } : verseWeek(), sunday = vw.sunday, nextSun = forPrint ? days[6] : ymd(addDays(t0, (7 - t0.getDay()) % 7));
  const go = v => el("button", { class: "linkbtn", onclick: () => switchView(v), text: { month: "Calendar", reading: "Reading" }[v] || "Info" });
  const card = (title, more, ...body) => el("section", { class: "pcard" }, el("div", { class: "pchead" }, el("h2", { text: title }), more), ...body);
  // memory verse
  // the week before, the week's own and the week after, as three mini cards
  const wk = off => { const s0 = addDays(parse(sunday), off * 7), s6 = addDays(s0, 6);
    const a = fmtDateShort(ymd(s0)).split(", ")[1], b = fmtDateShort(ymd(s6)).split(", ")[1];
    return { key: ymd(s0), range: a.split(" ")[0] === b.split(" ")[0] ? `${a}–${b.split(" ")[1]}` : `${a} – ${b}` }; };
  const mini = (off, label) => { const w = wk(off), v = memoryVerses?.verses?.[w.key];
    return el("div", { class: "mvmini" + (off === 0 ? " now" : "") },
      el("div", { class: "mvhead" }, el("span", { class: "mvlabel", text: label }), el("span", { class: "mvrange", text: w.range })),
      v ? el("blockquote", { class: "mverse" }, el("p", { text: v.text }), el("cite", { text: v.ref })) : el("p", { class: "empty", text: "Not added yet" })); };
  const verse = card("Memory verse", null, el("div", { class: "mvgrid" }, [-1, 0, 1].map(off => mini(off, vw.labels[off + 1]))));
  verse.classList.add("verse-card");
  const showVerse = !REVIEW || !!memoryVerses; // review fix 2: hide the verse card until memory-verses.json exists
  // this week's events (not duties)
  const [m0, d0] = fmtDateShort(days[0]).split(", ")[1].split(" "), [m6, d6] = fmtDateShort(days[6]).split(", ")[1].split(" ");
  const sched = card(`Coming up · ${m0} ${d0}–${m6 === m0 ? "" : m6 + " "}${d6}`, go("month"));
  const list = el("div", { class: "prows" });
  for (const ds of days) {
    // the printout leaves out whatever is switched off under Filters, like the printed month does
    const evs = state.events.filter(ev => ev.kind !== "duty" && ev.date <= ds && (ev.endDate || ev.date) >= ds && (!forPrint || visible(ev))).sort(sortEvs);
    if (!evs.length) continue;
    list.append(el("div", { class: "hday" + (ds === today ? " now" : "") }, el("span", { class: "hdate", text: ds === today && !forPrint ? "Today" : fmtDateShort(ds) }),
      el("div", { class: "hevs" }, evs.map(ev => el("button", { class: "hev", style: catVars(ev), onclick: () => openEvent(ev) },
        el("i", { class: "hsw" }), el("span", { class: "ht", text: ev.allDay || !ev.start ? (ev.endDate ? "Multi-day" : "All day") : fmtTime(ev.start) }), el("span", { class: "hn", text: shownTitle(ev) }))))));
  }
  sched.append(list.childNodes.length ? list : el("p", { class: "empty", text: REVIEW && !state.loaded ? "Loading…" : forPrint && filtersOn() ? "Nothing to show with these filters." : "Nothing scheduled this week." }));
  if (REVIEW && !forPrint) sched.append(el("div", { class: "subcta" }, el("button", { class: "btn", onclick: () => openSubscribe(), text: "📅 Add to my calendar" }))); // review fix 3
  // reading: yesterday, today and the next 2 days (or today and the next 3 when there's no yesterday)
  const readDays = () => { if (forPrint) return days.filter(readingFor); const y = ymd(addDays(t0, -1)); const base = readingFor(y) ? [-1, 0, 1, 2] : [0, 1, 2, 3]; return base.map(i => ymd(addDays(t0, i))).filter(readingFor); };
  const read = card("Bible reading", go("reading"),
    readingPlan ? el("div", { class: "prows" }, readDays().map(d => el("div", { class: "prow" + (forPrint ? "" : " read-row") + (d === today ? " now" : "") + (d < today ? " past" : "") },
      el("span", { class: "pdate", text: forPrint ? fmtDateShort(d) : d === today ? "Today" : d < today ? "Yesterday" : fmtDateShort(d) }), forPrint ? el("span", { class: "pval", text: readingFor(d) }) : readTicks(d, "pval"))))
      : el("p", { class: "empty", text: "The reading plan will show here once it's added." }));
  // Saturday duties (translation, cooking and cleaning) this Saturday
  const nextSat = forPrint ? days[5] : ymd(addDays(t0, 6 - t0.getDay()));
  const sat = card("Saturday duties", go("plans"), el("div", { class: "prows" }, el("div", { class: "prow now duty-row" },
    el("span", { class: "pdate", text: (nextSat === today && !forPrint ? "Today" : fmtDateShort(nextSat)) }), satLines(nextSat, forPrint))));
  sat.classList.add("sat-card");
  // Sunday duties (dishes + cleaning) this Sunday
  const dish = card("Sunday duties", go("plans"), el("div", { class: "prows" }, el("div", { class: "prow now duty-row" },
    el("span", { class: "pdate", text: (nextSun === today && !forPrint ? "Today" : fmtDateShort(nextSun)) }),
    dutyLines(nextSun, forPrint))));
  dish.classList.add("dish-card");
  sched.classList.add("sched-card"); read.classList.add("read-top");
  // Bible reading across the top, then the week's events and the memory verse, then two cards of the same size
  return el("div", { class: "home" }, read, sched, showVerse ? verse : null, el("div", { class: "duo" }, sat, dish));
}
function plansView() {
  const today = todayStr(), wrap = el("div", { class: "plans" });
  // Bible reading
  const rcard = el("section", { class: "pcard" }, el("h2", { text: readingPlan?.title || "Bible reading" }));
  if (!readingPlan) rcard.append(el("p", { class: "empty", text: "The reading plan will show here once it's added." }));
  else {
    const days = Object.keys(readingPlan.days).sort();
    const box = scrollBox("read", days.map(d => el("div", { class: "prow read-row" + (d === today ? " now" : "") + (d < today ? " past" : "") },
      el("span", { class: "pdate", text: fmtDateShort(d) + (d === today ? " · Today" : "") }), readTicks(d, "pval"))));
    for (const r of box.children) r.style.setProperty("--n", r.lastChild.childElementCount); // its height, before it's drawn
    rcard.append(oneTabStop(box));
  }
  rcard.classList.add("read-card");
  // Saturday duties: the usual order of translators, then every Saturday, opening at the next one
  const tcard = el("section", { class: "pcard sat-card" }, el("h2", { text: "Saturday duties" }));
  const sats = Object.keys(satTranslation?.days || {}).sort();
  if (!sats.length) tcard.append(el("p", { class: "empty", text: "The Saturday duties will show here once it's added." }));
  else {
    if (satTranslation.order?.length) tcard.append(el("p", { class: "porder" }, el("span", { class: "plab", text: "Translation order" }), " " + satTranslation.order.join("\u00a0→ ")));
    const nextSat = sats.find(ds => ds >= today);
    let year = today.slice(0, 4);
    tcard.append(scrollBox("sat", sats.map(ds => { const next = ds === nextSat, newYear = !ds.startsWith(year); year = ds.slice(0, 4);
      return el("div", { class: "prow duty-row" + (next ? " now" : "") + (ds < today ? " past" : "") },
        el("span", { class: "pdate", text: fmtDateShort(ds) + (newYear ? ", " + year : "") + (next ? (ds === today ? " · Today" : " · Next") : "") }), satLines(ds)); })));
  }
  // Sunday duties: dish duty (the calendar's "Dish: ..." items) and cleaning (sunday-cleaning.json / "Sun cleaning: ..." items)
  const dcard = el("section", { class: "pcard duties-card" }, el("h2", { text: "Sunday duties" }));
  const rows = [];
  let d = addDays(new Date(), -21); d = addDays(d, (7 - d.getDay()) % 7);
  // through the end of the cleaning list or the last dish duty, at least 26 weeks ahead, at most about 13 months
  const lastDish = state.events.filter(isDish).reduce((m, ev) => ev.date > m ? ev.date : m, "");
  const lastClean = Object.keys(sundayCleaning?.days || {}).sort().pop() || "";
  const endStr = [ymd(addDays(new Date(), 26 * 7)), lastDish, lastClean].sort().pop();
  const end = [endStr, ymd(addDays(new Date(), 400))].sort()[0];
  let nextMarked = false, lastYear = new Date().getFullYear();
  for (; ymd(d) <= end; d = addDays(d, 7)) {
    const ds = ymd(d), newYear = d.getFullYear() !== lastYear; lastYear = d.getFullYear();
    const next = !nextMarked && ds >= today; if (next) nextMarked = true;
    rows.push(el("div", { class: "prow duty-row" + (next ? " now" : "") + (ds < today ? " past" : "") },
      el("span", { class: "pdate", text: fmtDateShort(ds) + (newYear ? ", " + d.getFullYear() : "") + (next ? (ds === today ? " · Today" : " · Next") : "") }),
      dutyLines(ds)));
  }
  dcard.append(scrollBox("duty", rows));
  // Memory verses: opening at this week's, through the end of 2027 (Noah, Dec 29); from 2028 on, through the end of the current year.
  // memory-verses.json goes further, and Home reads from it directly
  const vcard = el("section", { class: "pcard verses-card" }, el("h2", { text: "Memory verses" }));
  const vEnd = (today.slice(0, 4) > "2027" ? today.slice(0, 4) : "2027") + "-12-31", vdays = Object.keys(memoryVerses?.verses || {}).filter(ds => ds <= vEnd).sort();
  if (!vdays.length) vcard.append(el("p", { class: "empty", text: "The memory verses will show here once they're added." }));
  else {
    // the same three as Upcoming, so from Saturday the next week's verse is the highlighted one here too
    const vw = verseWeek(), sun = off => ymd(addDays(parse(vw.sunday), off * 7)), thisYear = today.slice(0, 4);
    const nowSun = ymd(addDays(new Date(), -new Date().getDay())), tags = Object.fromEntries([-1, 0, 1].map(off => [sun(off), vw.labels[off + 1]]));
    const vbox = scrollBox("verse", vdays.map(ds => { const v = memoryVerses.verses[ds], now = ds === vw.sunday, tag = tags[ds];
      return el("div", { class: "prow verse-row" + (now ? " now" : tag ? " near" : "") + (ds < nowSun ? " past" : "") },
        el("span", { class: "pdate" }, fmtDateShort(ds) + (ds.startsWith(thisYear) ? "" : ", " + ds.slice(0, 4)), tag ? el("span", { class: "vnow", text: tag }) : null),
        el("div", { class: "pval" }, el("div", { class: "vref", text: v.ref }), el("div", { class: "vtext", text: v.text }))); }));
    vcard.append(vbox);
    // tall enough to show last, this and next week together (up to 80% of the screen)
    requestAnimationFrame(() => { const h = [...vbox.querySelectorAll(".near, .now")].reduce((s, n) => s + n.offsetHeight + 2, 34);
      if (h > vbox.clientHeight) vbox.style.maxHeight = Math.min(h, innerHeight * .8) + "px"; });
  }
  wrap.append(rcard, tcard, dcard, vcard);
  return wrap;
}

// ---------- Reading tab: what's next in the Bible reading plan, and stats from the checkmarks on this device ----------
// A checkmark belongs to a plan day and doesn't say when it was made, so every number here is about plan days, never about
// the day someone read. The stats cover one plan year (2027); the few December 2026 days before it only show under "Up next".
const BIBLE = [["Genesis Gen", "Exodus Ex", "Leviticus Lev", "Numbers Num", "Deuteronomy Deut", "Joshua Josh", "Judges Judg", "Ruth Ruth", "1_Samuel 1_Sam", "2_Samuel 2_Sam",
  "1_Kings 1_Kgs", "2_Kings 2_Kgs", "1_Chronicles 1_Chr", "2_Chronicles 2_Chr", "Ezra Ezra", "Nehemiah Neh", "Esther Esth", "Job Job", "Psalms Ps", "Proverbs Prov", "Ecclesiastes Eccl",
  "Song_of_Songs Song", "Isaiah Isa", "Jeremiah Jer", "Lamentations Lam", "Ezekiel Ezek", "Daniel Dan", "Hosea Hos", "Joel Joel", "Amos Amos", "Obadiah Obad", "Jonah Jon", "Micah Mic",
  "Nahum Nah", "Habakkuk Hab", "Zephaniah Zeph", "Haggai Hag", "Zechariah Zech", "Malachi Mal"],
["Matthew Matt", "Mark Mark", "Luke Luke", "John John", "Acts Acts", "Romans Rom", "1_Corinthians 1_Cor", "2_Corinthians 2_Cor", "Galatians Gal", "Ephesians Eph", "Philippians Phil",
  "Colossians Col", "1_Thessalonians 1_Th", "2_Thessalonians 2_Th", "1_Timothy 1_Tim", "2_Timothy 2_Tim", "Titus Titus", "Philemon Phlm", "Hebrews Heb", "James Jas", "1_Peter 1_Pet",
  "2_Peter 2_Pet", "1_John 1_Jn", "2_John 2_Jn", "3_John 3_Jn", "Jude Jude", "Revelation Rev"]]
  .map(t => t.map(b => { const [name, abbr] = b.split(" ").map(x => x.replace(/_/g, " ")); return { name, abbr }; }));
const commas = n => n.toLocaleString("en-US"), count = (n, one, many = one + "s") => `${commas(n)} ${n === 1 ? one : many}`;
let planCache = null;
// the plan year's days and readings, and which readings cover each chapter of each book (some psalms and long chapters are split up)
function planYear() {
  const now = todayStr().slice(0, 4);
  if (planCache?.plan === readingPlan && planCache.now === now) return planCache;
  const per = {};
  for (const ds of Object.keys(readingPlan.days)) per[ds.slice(0, 4)] = (per[ds.slice(0, 4)] || 0) + 1;
  const all = Object.keys(per).sort(), full = all.filter(y => per[y] >= 100), years = full.length ? full : all;
  const year = years.find(y => y >= now) || years[years.length - 1];
  const books = new Map(BIBLE.flat().map(b => [b.name.toLowerCase(), new Map()]));
  const days = Object.keys(readingPlan.days).filter(ds => ds.startsWith(year)).sort().map(ds => ({ ds, items: readingFor(ds).split("\n").filter(t => t.trim()).map(t => {
    const item = { ds, key: readKey(t) }, m = item.key.match(/^(.*?[a-z])\s+(\d.*)$/);
    const chapters = m && books.get(m[1] === "psalm" ? "psalms" : m[1] === "song of solomon" ? "song of songs" : m[1]);
    if (chapters) for (const part of m[2].split(/\s*,\s*/)) {
      const [ch, verses] = part.split(":"), [a, b = a] = ch.split("-").map(Number);
      for (let c = a; c <= b; c++) {
        if (!chapters.has(c)) chapters.set(c, { whole: [], parts: new Map() });
        const at = chapters.get(c);
        if (!verses) at.whole.push(item); else at.parts.set(verses, [...(at.parts.get(verses) || []), item]);
      }
    }
    return item;
  }) })).filter(d => d.items.length);
  return planCache = { plan: readingPlan, now, year, days, books, total: days.reduce((n, d) => n + d.items.length, 0) };
}
function readingStats() {
  const P = planYear(), today = todayStr(), hit = i => Array.isArray(readMarks[i.ds]) && readMarks[i.ds].includes(i.key);
  const days = P.days.map(d => ({ ds: d.ds, total: d.items.length, done: d.items.filter(hit).length }));
  const sum = (list, f) => list.reduce((n, d) => n + f(d), 0), past = days.filter(d => d.ds < today), upTo = days.filter(d => d.ds <= today);
  const full = d => d.done === d.total;
  // full days in a row, counted back from today (or from yesterday while today isn't finished yet)
  let i = upTo.length - 1, run = 0;
  const throughToday = i >= 0 && upTo[i].ds === today && full(upTo[i]);
  if (i >= 0 && upTo[i].ds === today && !throughToday) i--;
  while (i >= 0 && full(upTo[i])) { run++; i--; }
  const chapterDone = c => c.whole.some(hit) || (c.parts.size > 0 && [...c.parts.values()].every(p => p.some(hit)));
  const books = BIBLE.map(t => t.map(b => { const ch = [...P.books.get(b.name.toLowerCase()).values()]; return { ...b, total: ch.length, done: ch.filter(chapterDone).length }; }).filter(b => b.total));
  return { year: P.year, today, days, total: P.total, done: sum(days, d => d.done), due: sum(upTo, d => d.total),
    missed: sum(past, d => d.total - d.done), missedDays: past.filter(d => !full(d)), ahead: sum(days.filter(d => d.ds > today), d => d.done),
    fullDays: days.filter(full).length, run, throughToday, books };
}
function readingView() {
  const today = todayStr(), plan = readingPlan, mine = savingTo();
  const card = (cls, title, more, ...body) => el("section", { class: "pcard " + cls }, el("div", { class: "pchead" }, el("h2", { text: title }), more), ...body);
  if (!plan) {
    const wait = el("div", { class: "reading" }, card("rd-next", "Up next", null, el("p", { class: "empty", text: "The reading plan will show here once it's added." })));
    return Object.assign(wait, { refresh() {}, current: () => !readingPlan });
  }
  const S0 = readingStats(), dayAt = n => ymd(addDays(parse(today), n)), tomorrow = dayAt(1);
  const name = ds => ds === today ? "Today" : ds === tomorrow ? "Tomorrow" : ds === dayAt(-1) ? "Yesterday" : fmtDateShort(ds);
  const readRow = (ds, label, cls = "") => el("div", { class: "prow read-row" + cls }, el("span", { class: "pdate", text: label }), readTicks(ds, "pval"));
  // Up next: a list that scrolls inside its card, from five days back to a week ahead. It opens on today
  const planned = Object.keys(plan.days).filter(ds => readingFor(ds)).sort(), ahead = planned.filter(ds => ds >= today);
  const say = el("p", { class: "rd-say", role: "status" });
  const next = card("rd-next", "Up next", el("button", { class: "linkbtn", onclick: () => switchView("plans"), text: "Whole plan" }), say);
  const near = planned.filter(ds => ds === ahead[0] || (ds >= dayAt(-5) && ds <= dayAt(7)));
  const list = near.length ? el("div", { class: "rd-list pscroll", role: "group", "aria-label": "Readings from five days back to a week ahead" }, near.map(ds => Object.assign(ds === ahead[0]
    ? el("div", { class: "rd-today now" }, el("div", { class: "rd-day" }, el("b", { text: name(ds) }), ds <= tomorrow ? " · " + fmtDateShort(ds) : null), readTicks(ds))
    : readRow(ds, name(ds)), { ds }))) : null;
  let moved = 0; // when someone last scrolled away from today
  if (list) {
    const edges = () => { list.classList.toggle("at-top", list.scrollTop < 4); list.classList.toggle("at-end", list.scrollTop > list.scrollHeight - list.clientHeight - 4); };
    const home = () => { // where today is on top, with a little of yesterday showing, so it's clear there's more above
      const box = list.querySelector(".now"), end = list.scrollHeight - list.clientHeight;
      return Math.max(0, Math.min(end, box ? box.offsetTop - (!box.previousElementSibling ? 0 : list.clientHeight > 340 ? 44 : 26) : end));
    };
    list.addEventListener("scroll", () => { moved = Math.abs(list.scrollTop - home()) > 4 ? Date.now() : 0; edges(); }, { passive: true });
    // runs as soon as the list has a size (before it's first painted), and again when that size changes
    new ResizeObserver(() => { if (!list.clientHeight) return; if (!moved) list.scrollTop = home(); edges(); }).observe(list);
    next.append(oneTabStop(list));
  }
  // Catch up: plan days before today with readings still open, oldest first. A day stays in the list until the tab is opened again,
  // so a checkmark by mistake can be taken back. A day unchecked in Up next joins the list
  const left = el("span", { class: "rd-left" }), rows = oneTabStop(el("div", { class: "prows" }));
  const folded = () => [...rows.children].filter(r => r.hidden);
  const more = el("button", { class: "linkbtn rd-more", onclick: () => {
    const next = folded().slice(0, 9);
    next.forEach(r => { r.hidden = false; }); moreText(); next[0].querySelector(".rtick").focus({ preventScroll: true });
  } });
  const moreText = () => { const n = folded().length; more.hidden = !n; more.textContent = `Show ${Math.min(n, 9)} more ${n === 1 ? "day" : "days"}` + (n > 9 ? ` of ${n}` : ""); };
  const catchUp = card("rd-catch", "Catch up", left, rows, more);
  const addMissed = days => {
    const have = new Set([...rows.children].map(r => r.ds)), add = days.filter(d => !have.has(d.ds));
    if (!add.length) return;
    for (const { ds } of add) {
      const row = Object.assign(readRow(ds, fmtDateShort(ds)), { ds }), after = [...rows.children].find(r => r.ds > ds) || null;
      row.hidden = after ? after.hidden : rows.children.length > 2 && (!have.size || rows.lastChild.hidden);
      rows.insertBefore(row, after);
    }
    moreText(); rows.stops();
  };
  // Progress
  const pct = el("b", {}), of = el("span", {}), fill = el("i", { class: "rd-fill" }), mark = el("i", { class: "rd-mark" }), pace = el("p", { class: "rd-pace" });
  const meter = el("div", { class: "rd-meter", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": S0.total, "aria-label": "Readings done in the " + S0.year + " plan" }, fill, mark);
  const tiles = el("dl", { class: "rd-tiles" });
  const acct = progressBox();
  const prog = card("rd-prog", S0.year + " so far", null, el("div", { class: "rd-big" }, pct, of), meter, pace, tiles,
    el("p", { class: "rd-note", text: `Counted from the checkmarks ${mine ? "saved to your account" : "on this device"}, for the ${S0.year} plan.` }), acct);
  // Day by day: a small calendar for each month
  const months = el("div", { class: "rd-months" });
  const key = (cls, text) => el("span", {}, el("i", { class: "rd-cell " + cls }), text);
  const year = card("rd-year", "Day by day", null, months, el("div", { class: "rd-key" }, key("all", "All read"), key("some", "Some read"), key("open", "Not read"), key("", "Still ahead")));
  // Books
  const shelf = el("div", { class: "rd-shelf" });
  const books = card("rd-books", "Books", null, shelf);
  const root = el("div", { class: "reading" }, next, prog, catchUp, books, year); // the order on phones; wider screens place the cards in style.css

  root.refresh = () => {
    acct.update();
    const S = readingStats(), set = (n, t) => { if (n.textContent !== t) n.textContent = t; };
    // the line on top of Up next
    const open = ds => readingFor(ds).split("\n").filter(t => t.trim() && !isRead(ds, t));
    if (!ahead.length) set(say, S.done === S.total ? `You've read the whole ${S.year} plan.` : `The ${S.year} plan has ended.`);
    else if (ahead[0] !== today) set(say, "Nothing in the plan for today.");
    else {
      const n = open(today).length, nx = n ? null : ahead.find(ds => ds > today && open(ds).length);
      set(say, n ? (n === readingFor(today).split("\n").filter(t => t.trim()).length ? count(n, "reading") + " today" : n + " left today") : "Today is done." + (nx ? ` Next is ${open(nx)[0].trim()}, ${name(nx) === "Tomorrow" ? "tomorrow" : fmtDateShort(nx)}.` : ""));
    }
    addMissed(S.missedDays); catchUp.hidden = !rows.children.length;
    set(left, S.missed ? `${count(S.missedDays.length, "day")} · ${count(S.missed, "reading")}` : "All caught up");
    // progress: never 100% before the last reading, never 0% after the first
    const p = S.done / S.total * 100;
    set(pct, S.done && p < 1 ? "<1%" : Math.floor(p) + "%");
    set(of, `${commas(S.done)} of ${commas(S.total)} readings`);
    fill.style.width = p + "%"; fill.hidden = !S.done;
    mark.style.left = S.due / S.total * 100 + "%"; mark.hidden = !S.due || S.due === S.total;
    meter.setAttribute("aria-valuenow", S.done);
    meter.setAttribute("aria-valuetext", `${S.done} of ${S.total} readings`);
    const start = S.days[0].ds, parts = [S.missed ? count(S.missed, "reading") + " to catch up" : null, S.ahead ? count(S.ahead, "reading") + " ahead" : null].filter(Boolean);
    pace.replaceChildren(el("b", { text: S.done === S.total ? "Finished" : today < start ? "Starts " + fmtDateShort(start) + (S.ahead ? " · " + parts.join(" · ") : "") : !S.done ? "Check off a reading to begin" : parts.join(" · ") || "On schedule" }),
      mark.hidden ? "" : el("span", {}, el("i", { class: "rd-mark" }), `Plan through today: ${commas(S.due)}`));
    const all = S.books.flat(), finished = all.filter(b => b.done === b.total).length;
    const tile = (label, value, sub) => el("div", {}, el("dt", { text: label }), el("dd", {}, el("b", { text: commas(value) }), " " + sub));
    tiles.replaceChildren(tile("Full days", S.fullDays, "of " + S.days.length),
      tile("Days in a row", S.run, S.run ? (S.throughToday ? "through today" : "through " + fmtDateShort(S.days.filter(d => d.ds < today).pop().ds)) : "full days"),
      tile("Books finished", finished, "of " + all.length),
      tile("Chapters read", all.reduce((n, b) => n + b.done, 0), "of " + commas(all.reduce((n, b) => n + b.total, 0))));
    // the month calendars
    const by = {}; S.days.forEach(d => (by[d.ds.slice(0, 7)] ||= []).push(d));
    months.replaceChildren(...Object.entries(by).map(([m, ds]) => {
      const done = ds.reduce((n, d) => n + d.done, 0), total = ds.reduce((n, d) => n + d.total, 0), mon = parse(ds[0].ds).toLocaleDateString("en-US", { month: "short" });
      return el("div", { class: "rd-month", role: "img", "aria-label": `${mon}: ${done} of ${total} readings, ${ds.filter(d => d.done === d.total).length} of ${ds.length} days full` },
        el("div", { class: "rd-mhead" }, el("b", { text: mon }), done ? el("span", { text: Math.max(1, Math.floor(done / total * 100)) + "%" }) : null),
        el("div", { class: "rd-grid" }, ds.map((d, i) => el("i", { class: "rd-cell" + (d.done === d.total ? " all" : d.done ? " some" : d.ds < today ? " open" : "") + (d.ds === today ? " today" : ""),
          style: i ? "" : `grid-column-start:${parse(d.ds).getDay() + 1}`, title: `${fmtDateShort(d.ds)}: ${d.done} of ${d.total} read` }))));
    }));
    // the shelf of books, then the ones under way with their chapters
    const now = all.filter(b => b.done && b.done < b.total).sort((a, b) => b.done / b.total - a.done / a.total);
    shelf.replaceChildren(...["Old Testament", "New Testament"].flatMap((t, i) => { const list = S.books[i], fin = list.filter(b => b.done === b.total);
      return list.length ? [el("div", { class: "rd-thead" }, el("b", { text: t }), el("span", { text: `${fin.length} of ${list.length}` })),
        el("div", { class: "rd-row", role: "img", "aria-label": `${t}: ${fin.length} of ${list.length} books finished` + (fin.length ? ". " + fin.map(b => b.name).join(", ") : "") },
          list.map(b => el("span", { class: "rd-book" + (b.done === b.total ? " all" : ""), style: `--p:${b.done / b.total * 100}%`, title: `${b.name}: ${b.done} of ${count(b.total, "chapter")}`, text: b.abbr })))] : []; }),
      now.length ? el("p", { class: "rd-now" }, el("span", { class: "plab", text: "Under way: " }), now.slice(0, 8).map(b => `${b.name} ${b.done}/${b.total}`).join(", ") + (now.length > 8 ? ` and ${now.length - 8} more` : "")) : "");
  };
  root.current = () => readingPlan === plan && todayStr() === today && savingTo() === mine;
  // someone looking at another day in Up next stays on it when the tab is drawn again. On a new day the list goes to the new today,
  // unless they were scrolling it just now
  root.place = () => { const rows = !list || !moved || (todayStr() !== today && Date.now() - moved > 120000) ? [] : [...list.children], top = rows.find(r => r.offsetTop + r.offsetHeight > list.scrollTop + 26);
    return top && { ds: top.ds, off: list.scrollTop - top.offsetTop }; };
  root.restore = at => { const row = at && list && [...list.children].find(r => r.ds === at.ds); if (row) { moved = Date.now(); list.scrollTop = row.offsetTop + at.off; } };
  root.refresh();
  return root;
}
function drawReading() {
  const main = $("#main"), at = main.querySelector(":scope > .reading")?.place?.(), view = readingView();
  main.replaceChildren(view); view.restore?.(at);
}
// Every tab is drawn for one day. When the date changes, draw the open tab again by itself: at midnight if the page stays
// open, or as soon as a phone left on it overnight comes back. The scroll position and an open dialog stay as they are.
let drawnDay = todayStr();
function followDay() {
  if (document.hidden || todayStr() === drawnDay) return;
  if (switching || document.querySelector(".peek") || document.body.classList.contains("dragging")) return; // a tab is sliding or an event is being moved: the next check gets it
  if (todayStr().slice(0, 4) !== drawnDay.slice(0, 4)) for (const k in plansScroll) delete plansScroll[k]; // a new year is a new list on Info
  const y = scrollY;
  render();
  if (state.view !== "month") scrollTo(0, y); // Month keeps its own place
}
setInterval(followDay, 20000);
document.addEventListener("visibilitychange", followDay);
addEventListener("pageshow", followDay);
addEventListener("focus", followDay);

// ---------- saving reading progress to an account (optional; the syncing is in progress.js) ----------
// The button stays off until reading-signin.json says {"on": true}: publish firestore.rules first. ?try=progress shows it early.
let signInOn = TRY.has("progress");
fetch("reading-signin.json?t=" + Date.now()).then(r => r.ok ? r.json() : null).then(j => { if (j?.on === true) { signInOn = true; progressChanged(); } }).catch(() => {});
// Signing in starts saving only when the person asked for that here, so an editor who signs in for the calendar isn't
// switched over. The note survives the page reload of a redirect sign-in.
const WANT = "yacal.progress.want";
const wanted = () => { try { return Date.now() - Number(sessionStorage.getItem(WANT)) < 600000; } catch { return false; } };
const want = on => { try { on ? sessionStorage.setItem(WANT, String(Date.now())) : sessionStorage.removeItem(WANT); } catch {} };
function progressChanged() {
  readMarks = loadMarks();
  const shown = document.querySelector("#main > .reading");
  if (shown && !shown.current()) drawReading();
  showMarks();
  if (DEMO || !store?.widgets) return;
  widgetSync.follow(progress.ready() ? savingTo() : null, store.widgets);
  widgetSync.soon();
  linkWidget();
}
function progressAuth(u) {
  if (DEMO || !store.progress) return;
  if (!u) { progress.leave(); return; }
  // this runs more than once per sign-in (again when the editor list arrives), so an account still connecting is kept
  if (u.providerData?.some(p => p.providerId === "google.com") && (progress.holds(u.uid) || wanted())) { want(false); progress.attach(u, store.progress); }
  else if (!progress.holds(u.uid)) progress.leave();
}
async function progressSignIn() {
  want(true);
  if (state.user) return progressAuth(state.user); // already signed in, for the calendar
  try {
    if (await store.signIn() === false) want(false);
    else if (state.user) progressAuth(state.user);
  } catch (e) { want(false); toast("Sign-in failed: " + (e.code || e.message), true); }
}
async function progressSignOut() {
  progress.flush();
  for (let i = 0; i < 20 && progress.waiting() && navigator.onLine; i++) await new Promise(r => setTimeout(r, 200));
  const out = async () => { progress.leave(); await store?.signOut(); };
  if (!progress.waiting()) return out();
  openDialog(el("h2", { text: "Sign out now?" }),
    el("p", { text: "Some checkmarks haven't reached your account yet. They're kept on this device, hidden, and sent the next time you sign in here." }),
    el("div", { class: "actions" }, el("button", { class: "btn", text: "Stay signed in", onclick: () => closeDialog() }),
      el("button", { class: "btn primary", text: "Sign out", onclick: () => { closeDialog(); out(); } })));
}
function progressDelete() {
  const msg = el("p", { class: "rd-note", role: "status" });
  const go = el("button", { class: "btn danger", text: "Delete", onclick: async () => {
    if (!navigator.onLine) { msg.textContent = "Connect to the internet to delete."; return; }
    go.disabled = true; msg.textContent = "Deleting…";
    try {
      await widgetSync.unlink();
      await progress.destroy(store.progress);
      closeDialog(); toast("Your saved progress was deleted");
      if (!isEditorRole()) await store.signOut();
    } catch (e) { go.disabled = false; msg.textContent = "Couldn't delete: " + (e.code || e.message); }
  } });
  openDialog(el("h2", { text: "Delete my saved progress?" }),
    el("p", { text: "This removes it from your account and clears the checkmarks on this device. It can't be undone." }), msg,
    el("div", { class: "actions" }, go, el("button", { class: "btn", text: "Cancel", onclick: () => closeDialog() })));
}
// a second account on a device is asked before taking the checkmarks that aren't in any account. Closing the box means no
function askDeviceMarks(n) {
  return new Promise(done => {
    let yes = false;
    openDialog(el("h2", { text: "Are these checkmarks yours?" }),
      el("p", { text: `This device has ${count(n, "checkmark")} that ${n === 1 ? "isn't" : "aren't"} saved to an account.` }),
      el("div", { class: "actions" }, el("button", { class: "btn primary", text: "Yes, add to my account", onclick: () => { yes = true; closeDialog(); } }),
        el("button", { class: "btn", text: "No, leave them", onclick: () => closeDialog() })));
    dlg.addEventListener("close", () => done(yes), { once: true });
  });
}
// the controls under the Reading tab's progress
function progressBox() {
  const box = el("div", { class: "rd-acct" });
  let drawn = null;
  box.update = () => {
    const uid = savingTo(), u = state.user, attaching = progress.attaching(), show = !DEMO && (signInOn || !!uid);
    const stuck = !uid ? "" : !navigator.onLine && progress.waiting() ? "You're offline. New checkmarks are sent when you're back."
      : progress.problem() && progress.waiting() ? "The latest checkmarks couldn't be saved yet. They're kept here and will be sent again." : "";
    const now = JSON.stringify([show, uid, u?.email, attaching, stuck, isOwner(), widgetSync.count()]);
    if (now === drawn) return; // nothing to redraw, so a focused button keeps the focus
    drawn = now; box.hidden = !show;
    if (!show) return box.replaceChildren();
    const btn = (text, onclick, cls = "btn") => el("button", { class: cls, type: "button", text, onclick });
    box.replaceChildren(...[
      uid ? el("p", { class: "rd-who", text: "Signed in as " + (u?.displayName || u?.email || "you") }) : null,
      uid ? el("div", { class: "rd-btns" }, btn("Sign out", progressSignOut), btn("Delete my saved progress", progressDelete, "btn danger"))
        : attaching ? Object.assign(btn("Signing in…", null), { disabled: true })
        : btn(u ? "Save my progress to this account" : "Sign in to save progress", progressSignIn, "btn primary"),
      el("p", { class: "rd-note", text: "Your progress is saved to your account." }),
      stuck ? el("p", { class: "rd-note", role: "status", text: stuck }) : null,
      uid && widgetSync.count() ? btn("Stop syncing my widget", () => widgetSync.unlink().then(() => toast("Your widget no longer syncs"), e => toast("Couldn't stop it: " + (e.code || e.message), true)), "btn rd-members") : null,
      isOwner() ? btn("Members' progress", openMembers, "btn rd-members") : null
    ].filter(Boolean));
  };
  return box;
}
// Owner only. Hiding the button is a courtesy: firestore.rules is what stops everyone else from reading the list
async function openMembers() {
  const list = el("div", { class: "mlist" }, el("p", { text: "Loading…" }));
  openDialog(el("h2", { text: "Members' progress" }), list);
  const say = text => list.replaceChildren(el("p", { text }));
  if (!navigator.onLine) return say("Connect to the internet to see this.");
  if (!readingPlan) return say("The reading plan hasn't loaded yet. Try again in a moment.");
  let members;
  try { members = await store.progress.list(); } catch (e) { return say("Couldn't load: " + (e.code || e.message)); }
  if (!isOwner()) return closeDialog(); // signed out while it was loading
  if (!members.length) return say("No one is saving their progress yet.");
  const P = planYear(), today = todayStr();
  list.replaceChildren(...members.sort((a, b) => String(a.name).localeCompare(String(b.name))).map(m => {
    const hit = i => Array.isArray(m.done?.[i.ds]) && m.done[i.ds].includes(i.key);
    let done = 0, missed = 0;
    for (const d of P.days) for (const i of d.items) if (hit(i)) done++; else if (d.ds < today) missed++;
    const pct = done / P.total * 100, at = m.updatedAt?.toDate?.();
    return el("div", { class: "mrow" },
      el("b", { text: m.name || "Member" }),
      el("span", { class: "mstat" + (missed ? " behind" : ""), text: missed ? "Behind by " + count(missed, "reading") : "On track" }),
      el("span", { class: "muted", text: `${done && pct < 1 ? "<1" : Math.floor(pct)}% · ${commas(done)} of ${commas(P.total)} readings` }),
      el("span", { class: "muted", text: at ? "Last checked off " + at.toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" }) : "Nothing checked off since signing in" }));
  }));
}
addEventListener("online", () => { if (state.user) progressAuth(state.user); showMarks(); });
addEventListener("offline", () => showMarks());
setInterval(() => { if (!document.hidden && !DEMO && progress.waiting()) progress.flush().then(showMarks); }, 30000);

// ---------- rendering ----------
const mobile = () => matchMedia("(max-width: 640px)").matches;

const firstOf = d => new Date(d.getFullYear(), d.getMonth(), 1);
const scroller = { first: null, last: null }; // months rendered in the scrolling month view
function rebuild() {
  const c = state.cursor;
  const now = new Date();
  const a0 = state.view !== "month" ? new Date(now.getFullYear(), now.getMonth() - 1, 1) : scroller.first ? scroller.first : new Date(c.getFullYear(), c.getMonth() - 1, 1);
  const a1 = state.view !== "month" ? new Date(now.getFullYear(), now.getMonth() + 13, 1) : scroller.last ? scroller.last : new Date(c.getFullYear(), c.getMonth() + 1, 1);
  const from = ymd(addDays(a0, -7)), to = ymd(addDays(new Date(a1.getFullYear(), a1.getMonth() + 1, 0), 7));
  // church events that editors changed/moved/deleted are replaced by a saved copy (replaces: <church id>)
  const replaced = new Set(state.ownEvents.filter(e => e.replaces).map(e => e.replaces));
  const own = state.ownEvents.filter(e => !e.deleted);
  state.events = [...state.churchEvents, ...state.masterEvents].filter(e => !replaced.has(e.id)).concat(own.flatMap(ev => isRepeating(ev) ? occurrences(ev, from, to) : [ev]));
}
// the title in the bar under the header on Home, Reading and Plans (Month shows its month controls there)
function showPageTitle() {
  $("#pageTitle").textContent = { home: "Upcoming This Week", reading: "Bible Reading" }[state.view] || "Reading / Memorization / Duties";
}
function render() {
  drawnDay = todayStr();
  rebuild();
  document.querySelectorAll("[data-view]").forEach(b => { const on = b.dataset.view === state.view; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
  document.querySelectorAll("[data-group]").forEach(b => b.classList.toggle("on", b.dataset.group === state.group));
  $("#dutyToggle").checked = state.dutiesOnly;
  showGroupNames();
  const nf = filtersOn();
  $("#filterBtn").textContent = nf ? `Filters (${nf}) ▾` : "Filters ▾";
  $("#filterBtn").classList.toggle("on", nf > 0);
  $("#moreBtn").classList.toggle("has-filters", nf > 0);
  $("#printBtn").textContent = state.view === "home" ? "🖨 Print this week" : "🖨 Print this month";
  $("#mFilterBtn").textContent = nf ? `⚙︎ Filters (${nf})` : "⚙︎ Filters";
  $("#fab").hidden = !isEditor();
  renderCatPanel();
  renderAuth();
  const main = $("#main");
  document.documentElement.classList.toggle("view-month", state.view === "month");
  if (REVIEW) { // review fix 4: a one-line color key under the toolbar (phones, month view; shown by CSS)
    const k = $("#mkey"), short = { "Bible Seminar": "Seminar", "STAFF": "Staff", "Young Adults": "YA", "College Ministry": "College" };
    k.hidden = false;
    k.replaceChildren(...["Church", "Young Adults", "College Ministry", "STAFF", "Bible Seminar", "Details"].map(n => { const c = colorsOf(catInfo(n));
      return el("span", {}, el("i", { class: "mkdot" + (n === "Details" ? " hollow" : ""), style: n === "Details" ? "" : `background:${c.bg}` }), short[n] || n); }));
  }
  document.documentElement.classList.toggle("view-plans", state.view !== "month");
  if (state.view !== "month") showPageTitle();
  if (state.view === "month") {
    renderMonthScroll();
  } else if (state.view === "home") {
    scroller.first = scroller.last = null;
    main.replaceChildren(homeView());
  } else if (state.view === "reading") {
    scroller.first = scroller.last = null;
    // already on screen for today: only bring the numbers up to date, so nothing moves while someone is checking off readings
    const shown = main.querySelector(":scope > .reading");
    if (shown?.current()) shown.refresh(); else drawReading();
  } else {
    scroller.first = scroller.last = null;
    main.replaceChildren(plansView());
  }
}

function gdot(ev) { const g = groupKey(ev); return g === "ya" ? null : el("i", { class: "gdot " + g, title: nameOn(g === "salt" ? "Salt" : "Light", ev.date) }); }

function chip(ev, compact) {
  const time = !ev.allDay && ev.start ? fmtTime(ev.start, true) + " " : "";
  return draggable(ev, el("button", {
    class: `ev${ev.kind === "duty" ? " is-duty" : ""}`, style: catVars(ev),
    title: `${shownTitle(ev)}${ev.who && !isSunClean(ev) ? " — " + ev.who : ""}`,
    onclick: e => { e.stopPropagation(); if (Date.now() < noClickUntil) return; openEvent(ev); }
  }, gdot(ev), time ? el("span", { class: "t", text: time }) : null, el("span", { class: "n", text: shownTitle(ev) }),
     !compact && ev.who ? el("span", { class: "who", text: " · " + ev.who }) : null));
}

const dayIdx = (s, d0) => Math.round((parse(s) - d0) / 864e5);

// One week row: day numbers, multi-day bars spanning across days, then single-day items per day.
function weekRow(days, o) {
  const ws = ymd(days[0]), we = ymd(days[6]), t = todayStr();
  const inM = d => o.month == null || d.getMonth() === o.month;
  const cols = days.map((d, i) => i).filter(i => !o.hideOut || inM(days[i]));
  const c0 = cols[0], c1 = cols[cols.length - 1];
  const vs = ymd(days[c0]), ve = ymd(days[c1]);
  const spans = state.events.filter(ev => visible(ev) && isMulti(ev) && ev.date <= ve && ev.endDate >= vs)
    .sort((a, b) => dayOrder(a, b) || a.date.localeCompare(b.date) || b.endDate.localeCompare(a.endDate) || a.title.localeCompare(b.title));
  const lanes = [];
  const placed = spans.map(ev => {
    const s = Math.max(c0, dayIdx(ev.date, days[0])), e = Math.min(c1, dayIdx(ev.endDate, days[0]));
    let lane = lanes.findIndex(end => end < s);
    if (lane < 0) { lane = lanes.length; lanes.push(-1); }
    lanes[lane] = e;
    return { ev, s, e, lane, cl: ev.date < ymd(days[s]), cr: ev.endDate > ymd(days[e]) };
  });
  const L = lanes.length;
  const row = el("div", { class: "wk" + (o.tall ? " tall" : ""), style: `grid-template-rows: auto ${L ? `repeat(${L}, var(--lane))` : ""} 1fr` });
  days.forEach((d, i) => {
    const s = ymd(d), out = o.month != null && d.getMonth() !== o.month;
    row.append(el("div", {
      class: `bg${i === 6 ? " last" : ""}${out ? " out" : ""}${o.hideOut && out ? " blank" : ""}${s === t && !o.print && !o.still ? " today" : ""}`, style: `grid-column:${i + 1};grid-row:1 / -1`, "data-date": s,
      onclick: o.print || (o.hideOut && out) ? null : () => openDay(s), role: o.print ? null : "button", "aria-label": o.print ? null : fmtDateLong(s)
    }));
    if (o.hideOut && out) return;
    row.append(el("div", { class: "num" + (s === t && !o.print && !o.still ? " is-today" : "") + (out ? " out" : ""), style: `grid-column:${i + 1};grid-row:1`, text: d.getDate() }));
  });
  placed.forEach(p => {
    const ev = p.ev, time = !ev.allDay && ev.start ? fmtTime(ev.start, true) + " " : "";
    const style = `grid-column:${p.s + 1} / ${p.e + 2};grid-row:${p.lane + 2};${catVars(ev)}`;
    const cls = `ev span${ev.kind === "duty" ? " is-duty" : ""}${p.cl ? " cl" : ""}${p.cr ? " cr" : ""}`;
    row.append(o.print
      ? el("div", { class: "pl " + cls, style }, printTag(ev), time, shownTitle(ev))
      : draggable(ev, el("button", { class: cls, style, title: shownTitle(ev), onclick: e => { e.stopPropagation(); if (Date.now() < noClickUntil) return; openEvent(ev); } },
          p.cl ? el("span", { class: "arr", text: "◂ " }) : null, gdot(ev), time ? el("span", { class: "t", text: time }) : null,
          el("span", { class: "n", text: shownTitle(ev) }), p.cr ? el("span", { class: "arr r", text: " ▸" }) : null)));
  });
  days.forEach((d, i) => {
    const s = ymd(d), out = o.month != null && d.getMonth() !== o.month;
    if ((o.print || o.hideOut) && out) return;
    const evs = eventsOn(s).filter(ev => !isMulti(ev));
    // start right under the last multi-day bar that crosses THIS day (not the whole week)
    const occ = placed.reduce((m, p) => (p.s <= i && i <= p.e ? Math.max(m, p.lane + 1) : m), 0);
    const box = el("div", { class: "singles", style: `grid-column:${i + 1};grid-row:${occ + 2} / -1` });
    const max = o.limit ? Math.max(1, o.limit - occ) : 999;
    evs.slice(0, max).forEach(ev => box.append(o.print ? printLine(ev) : chip(ev, !o.full)));
    if (evs.length > max) box.append(el("div", { class: "more", text: `+${evs.length - max} more` }));
    row.append(box);
  });
  return row;
}

function monthGrid(c, forPrint, hideOut) {
  const first = new Date(c.getFullYear(), c.getMonth(), 1);
  const start = startOfWeek(first);
  const last = new Date(c.getFullYear(), c.getMonth() + 1, 0);
  const weeks = Math.ceil((first.getDay() + last.getDate()) / 7);
  const grid = el("div", { class: "month" + (forPrint ? " print" : "") }, el("div", { class: "dowrow" }, DOW.map(d => el("div", { class: "dow", text: d }))));
  if (forPrint) grid.style.setProperty("--ph", (6.6 / weeks).toFixed(2) + "in");
  for (let w = 0; w < weeks; w++) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, w * 7 + i));
    grid.append(weekRow(days, { month: c.getMonth(), limit: forPrint ? 0 : 5, print: forPrint, hideOut }));
  }
  return grid;
}

// ---------- vertical scrolling month view ----------
function toolbarBottom() { return $(".sticky-head").getBoundingClientRect().bottom; }
function monthBlock(m) {
  return el("section", { class: "mblock", "data-month": ymd(m) },
    el("h2", { class: "mtitle" }, MONTHS[m.getMonth()], " ", el("span", { class: "yr", text: String(m.getFullYear()) })),
    monthGrid(m, false, true));
}
function topBlock() {
  const tb = toolbarBottom() + 40;
  return [...document.querySelectorAll(".mblock")].find(b => b.getBoundingClientRect().bottom > tb) || null;
}
function renderMonthScroll(target) {
  const main = $("#main");
  // keep whatever month is at the top in place across re-renders
  let anchor = target || null, offset = 0, restored = false;
  if (!anchor) {
    const b = main.querySelector(".mscroll") && topBlock();
    if (b) { anchor = parse(b.dataset.month); offset = toolbarBottom() - b.getBoundingClientRect().top; restored = true; }
    else anchor = firstOf(state.cursor);
  }
  if (!scroller.first || anchor < scroller.first || anchor > scroller.last) {
    scroller.first = addMonths(anchor, -1); scroller.last = addMonths(anchor, 2);
  }
  rebuild();
  const wrap = el("div", { class: "mscroll" });
  for (let m = scroller.first; m <= scroller.last; m = addMonths(m, 1)) wrap.append(monthBlock(m));
  main.replaceChildren(wrap);
  restoreAgenda();
  scrollToMonth(anchor, offset, false, restored);
}
let holdLoad = 0;
function scrollToMonth(m, offset = 0, smooth = false, keep = false) {
  holdLoad = Date.now() + 400;
  const b = document.querySelector(`.mblock[data-month="${ymd(firstOf(m))}"]`);
  if (!b) return;
  // keep = put the month back exactly where it was (re-render); otherwise leave a small gap under the header
  const y = b.getBoundingClientRect().top + scrollY - toolbarBottom() + offset - (keep ? 0 : 6);
  window.scrollTo({ top: Math.max(0, y), behavior: smooth ? "smooth" : "auto" });
  setPeriod(firstOf(m));
}
function setPeriod(m) {
  state.cursor = m;
  showPeriod(m);
  showGroupNames(); // scrolling or Next can cross the 1/3/2027 change without a render
}
function showGroupNames() {
  document.querySelectorAll("[data-gname]").forEach(n => { n.textContent = monthName(n.dataset.gname); });
}
let scrollBusy = false;
addEventListener("scroll", () => {
  if (state.view !== "month" || scrollBusy || Date.now() < holdLoad) return;
  scrollBusy = true;
  requestAnimationFrame(() => {
    scrollBusy = false;
    const wrap = $(".mscroll"); if (!wrap) return;
    const b = topBlock(); if (b) { const m = parse(b.dataset.month); if (+m !== +firstOf(state.cursor)) setPeriod(m); }
    const doc = document.documentElement;
    if (scrollY + innerHeight > doc.scrollHeight - 1400) { // load the next month
      scroller.last = addMonths(scroller.last, 1); rebuild(); wrap.append(monthBlock(scroller.last));
    } else if (scrollY < 900) { // load the month before, keeping the view still
      scroller.first = addMonths(scroller.first, -1); rebuild();
      const h0 = doc.scrollHeight; wrap.prepend(monthBlock(scroller.first)); window.scrollBy(0, doc.scrollHeight - h0);
    }
  });
}, { passive: true });

const printTag = ev => { const t = { salt: "Salt", light: "Light" }[groupKey(ev)]; return t ? el("b", { text: `[${nameOn(t, ev.date)}] ` }) : null; };
function printLine(ev) {
  const time = !ev.allDay && ev.start ? fmtTime(ev.start, true) + " " : "";
  return el("div", { class: `pl ${ev.kind === "duty" ? "is-duty" : ""}` },
    printTag(ev), time, shownTitle(ev), ev.who && !isSunClean(ev) ? el("span", { class: "who", text: " — " + ev.who }) : null);
}

function renderAuth() {
  const a = $("#auth");
  a.replaceChildren();
  if (!state.user) {
    a.append(el("button", { class: "btn ghost small", onclick: () => store.signIn().catch(e => toast("Sign-in failed: " + (e.code || e.message), true)), "aria-label": "Editor sign in" }, el("span", { class: "hide-sm", text: DEMO ? "Editor sign in (demo)" : "Editor sign in" }), el("span", { class: "show-sm", text: "Sign in" })));
    return;
  }
  // on phones these fold into a "Menu" dropdown so the pinned header stays short
  const list = el("div", { class: "authlist" });
  const item = (text, fn) => el("button", { class: "btn ghost small", text, onclick: () => { closeMenu(list); fn(); } });
  if (isEditorRole()) {
    list.append(item("Announcement", openAnnouncement), item("History", openHistory), item("Bulk add", openBulk));
    if (isOwner()) list.append(item("Editors", openEditors), item("AI key", openAiKey));
  } else {
    list.append(el("span", { class: "viewonly", text: "View only — ask Noah for edit access" }));
  }
  list.append(el("button", { class: "btn ghost small", title: state.user.email, onclick: () => store.signOut(), text: "Sign out" }));
  const mt = el("button", { class: "btn ghost small menu-toggle", text: "☰ Menu", "aria-haspopup": "true", "aria-expanded": "false",
    onclick: e => { e.stopPropagation(); if (list.classList.contains("open") && !list.classList.contains("closing")) closeMenu(list); else { list.classList.remove("closing"); list.classList.add("open"); mt.setAttribute("aria-expanded", "true"); } } });
  list.addEventListener("click", () => closeMenu(list));
  a.append(mt, list);
}
function closeMenu(l) {
  if (!l.classList.contains("open") || l.classList.contains("closing")) return;
  document.querySelector(".menu-toggle")?.setAttribute("aria-expanded", "false");
  fadeOut(l, () => l.classList.remove("open"));
}
document.addEventListener("click", e => { const l = document.querySelector(".authlist.open"); if (l && !l.contains(e.target)) closeMenu(l); });
document.addEventListener("keydown", e => { if (e.key !== "Escape") return; const l = document.querySelector(".authlist.open"); if (l) { closeMenu(l); document.querySelector(".menu-toggle")?.focus(); } });

// ---------- dialogs ----------
const dlg = $("#dlg");
// closing plays the opening animation in reverse (a plain fade with reduced motion)
let stopClosing = null;
function closeDialog() {
  if (!dlg.open || stopClosing) return;
  const done = () => { stopClosing(); if (dlg.open) dlg.close(); };
  const onEnd = e => { if (e.target === dlg) done(); };
  const timer = setTimeout(done, 400);
  stopClosing = () => { clearTimeout(timer); dlg.removeEventListener("animationend", onEnd); dlg.classList.remove("closing"); stopClosing = null; };
  dlg.addEventListener("animationend", onEnd);
  dlg.classList.add("closing");
}
function openDialog(...content) {
  if (stopClosing) stopClosing();
  dlg.replaceChildren(el("button", { class: "x", "aria-label": "Close", onclick: () => closeDialog(), text: "×" }), ...content.flat().filter(Boolean));
  if (REVIEW) { // review fix 8: screen readers read the title (and when/where) instead of just "dialog"
    const h = dlg.querySelector("h2"); if (h) { h.id = "dlgTitle"; dlg.setAttribute("aria-labelledby", "dlgTitle"); } else dlg.removeAttribute("aria-labelledby");
    const ds = [...dlg.querySelectorAll(".when, .where")]; ds.forEach((x, i) => x.id = "dlgDesc" + i);
    if (ds.length) dlg.setAttribute("aria-describedby", ds.map(x => x.id).join(" ")); else dlg.removeAttribute("aria-describedby");
  }
  if (!dlg.open) dlg.showModal();
}
// Escape key: animate too
dlg.addEventListener("cancel", e => { e.preventDefault(); closeDialog(); });
// close when clicking the dark backdrop — but only if the press also started there,
// so selecting text in a field and releasing outside the box doesn't close it
let downOnBackdrop = false;
dlg.addEventListener("pointerdown", e => { downOnBackdrop = e.target === dlg; });
dlg.addEventListener("click", e => { if (e.target === dlg && downOnBackdrop) closeDialog(); downOnBackdrop = false; });

function dayRows(evs) {
  return el("div", { class: "daylist" }, evs.map(ev => el("button", { class: `lrow ${ev.kind === "duty" ? "is-duty" : ""}`, style: catVars(ev), onclick: () => openEvent(ev) },
    el("span", { class: "lt", text: ev.kind === "duty" ? "" : ev.allDay || !ev.start ? "All day" : fmtTime(ev.start) }),
    el("span", { class: "lb" }, el("span", { class: "ln" }, gdot(ev), shownTitle(ev)),
      el("span", { class: "lm", text: [groupLabel(ev), ev.kind === "duty" ? "Duty" : null, ev.who].filter(Boolean).join(" · ") })))));
}
function agendaBox(ds) {
  const evs = eventsOn(ds);
  return el("section", { class: "agenda", "aria-live": "polite" },
    el("h3", { text: fmtDateLong(ds) + (ds === todayStr() ? " · Today" : "") }),
    readingFor(ds) ? el("div", { class: "dayread" }, el("span", { "aria-hidden": "true", text: "📖" }), readTicks(ds)) : null,
    evs.length ? dayRows(evs) : el("p", { class: "empty", text: "Nothing scheduled." }),
    isEditor() ? el("button", { class: "btn primary", onclick: () => openForm({ date: ds }), text: "＋ Add on this day" }) : null);
}
// Preview (?try=dots): on phones a tapped day shows its events under that month instead of a pop-up
let agendaDay = null;
function showAgenda(ds, scroll = true) {
  agendaDay = ds;
  document.querySelectorAll(".agenda").forEach(x => x.remove());
  document.querySelectorAll(".bg.sel").forEach(x => x.classList.remove("sel"));
  const cell = document.querySelector(`.mscroll .bg:not(.out)[data-date="${ds}"]`);
  if (!cell) return;
  cell.classList.add("sel");
  const box = agendaBox(ds);
  cell.closest(".mblock").append(box);
  // just make sure the start of the list peeks into view; keep the calendar on screen
  if (scroll) { const over = box.getBoundingClientRect().top - ($(".tabbar").getBoundingClientRect().top - 110); if (over > 0) quickScroll(over); }
}
// a short scroll (120ms unless told otherwise), quicker than the browser's own smooth scroll
let scrollRun = 0; // a newer scroll takes over from one still running
function quickScroll(dy, ms = 120) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return scrollBy(0, dy);
  const from = scrollY, t0 = performance.now(), run = ++scrollRun; let stop = false;
  const halt = () => { stop = true; };
  addEventListener("touchstart", halt, { once: true, passive: true }); addEventListener("wheel", halt, { once: true, passive: true });
  const step = now => { if (stop || run !== scrollRun) return; const k = Math.min(1, Math.max(0, (now - t0) / ms)); scrollTo(0, from + dy * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(step); else { removeEventListener("touchstart", halt); removeEventListener("wheel", halt); } };
  requestAnimationFrame(step);
}
function restoreAgenda() {
  if (!dotsOn() || state.view !== "month") return;
  const ds = agendaDay || todayStr();
  if (document.querySelector(`.mscroll .bg:not(.out)[data-date="${ds}"]`)) showAgenda(ds, false);
}
function openDay(ds) {
  if (dotsOn()) return showAgenda(ds);
  const evs = eventsOn(ds);
  openDialog(
    el("h2", { text: fmtDateLong(ds) }),
    readingFor(ds) ? el("div", { class: "dayread" }, el("span", { "aria-hidden": "true", text: "📖" }), readTicks(ds)) : null,
    evs.length ? dayRows(evs) : el("p", { class: "empty", text: "Nothing scheduled." }),
    isEditor() ? el("div", { class: "actions" }, el("button", { class: "btn primary", onclick: () => openForm({ date: ds }), text: "＋ Add on this day" })) : null
  );
}

// ---------- repeating events ----------
// A repeating event is ONE document with repeat: { rule, until (date or null = never ends), exdates: [skipped dates] }.
const REPEATS = [
  ["none", "Doesn't repeat"], ["d1", "Every day"], ["w1", "Every week"], ["w2", "Every 2 weeks"],
  ["w3", "Every 3 weeks"], ["w4", "Every 4 weeks"], ["m1", "Every month (same date)"],
  ["mw", "Every month (same weekday)"], ["y1", "Every year"]
];
const ORD = ["1st", "2nd", "3rd", "4th", "last"];
const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();
function nthInfo(d) {
  const n = Math.ceil(d.getDate() / 7);
  return { n: d.getDate() + 7 > daysIn(d.getFullYear(), d.getMonth()) ? 5 : n, dow: d.getDay() };
}
function repeatLabel(rule, start) {
  if (rule === "mw") { const d = parse(start), { n, dow } = nthInfo(d); return `Every month on the ${ORD[Math.min(n, 5) - 1]} ${DOW[dow]}`; }
  return (REPEATS.find(r => r[0] === rule) || [, ""])[1];
}
function stepDate(base, rule, i) {
  if (rule === "d1") return addDays(base, i);
  if (rule[0] === "w") return addDays(base, 7 * +rule[1] * i);
  if (rule === "m1") return addMonths(base, i);
  if (rule === "y1") return addMonths(base, 12 * i);
  if (rule === "mw") {
    const { n, dow } = nthInfo(base);
    const y = base.getFullYear(), m = base.getMonth() + i, first = new Date(y, m, 1);
    if (n >= 5) { const last = new Date(y, m + 1, 0); return addDays(last, -((last.getDay() - dow + 7) % 7)); }
    return addDays(first, ((dow - first.getDay() + 7) % 7) + 7 * (n - 1));
  }
  return base;
}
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
const isFeed = ev => ev.source === "church" || ev.source === "master";
const isRepeating = ev => !!(ev.repeat && ev.repeat.rule && ev.repeat.rule !== "none");
const masterOf = ev => ev.masterId ? state.ownEvents.find(m => m.id === ev.masterId) : ev;

function openEvent(ev) {
  const master = masterOf(ev);
  const rep = master && isRepeating(master)
    ? `Repeats: ${repeatLabel(master.repeat.rule, master.date)}${master.repeat.until ? ` until ${fmtDateLong(master.repeat.until)}` : " — no end date"}` : null;
  openDialog(
    el("div", { class: `tagline ${groupKey(ev)}` }, groupLabel(ev) ? el("span", { class: "gtag", text: groupLabel(ev) }) : null, ev.kind === "duty" ? el("span", { class: "gtag duty", text: "Duty" }) : null,
      el("span", { class: "gtag cat", style: catVars(ev), text: catOf(ev) })),
    el("h2", { text: shownTitle(ev) }),
    el("p", { class: "when", text: whenText(ev) }),
    rep ? el("p", { class: "muted", text: "🔁 " + rep }) : null,
    ev.who ? el("p", {}, el("b", { text: "Who: " }), ev.who) : null,
    ev.location ? el("p", { class: "where" }, el("b", { text: "Where: " }), ev.location) : null,
    ev.notes ? el("p", { class: "notes", text: ev.notes }) : null,
    ev.source === "church" ? el("p", { class: "muted", text: isEditor() ? "From the church calendar (calendar.online). Changes you make here are kept even when the daily sync runs." : "From the church calendar." }) : null,
    ev.replaces ? el("p", { class: "muted", text: "Changed from the church calendar version." }) : null,
    isEditor() ? el("div", { class: "actions" },
      el("button", { class: "btn primary", onclick: () => openForm(ev), text: "Edit" }),
      el("button", { class: "btn", onclick: () => openForm(plainCopy(ev)), text: "Duplicate" }),
      el("button", { class: "btn danger", onclick: () => confirmDelete(ev), text: "Delete" }),
      ev.replaces && [...state.churchEvents, ...state.masterEvents].some(c => c.id === ev.replaces)
        ? el("button", { class: "btn", text: state.masterEvents.some(c => c.id === ev.replaces) ? "Restore master list version" : "Restore church version", onclick: async () => {
            try { await store.removeMany([ev.id]); closeDialog(); toast("Restored"); } catch (x) { toast("Couldn't restore: " + (x.code || x.message)); } } })
        : null) : null
  );
}
function plainCopy(ev) { return { ...ev, id: undefined, masterId: undefined, repeat: undefined, seriesId: undefined, source: undefined, replaces: undefined }; }
// a saved copy that stands in for a church event (keeps working after each daily sync)
const overrideOf = (ev, changes) => { const { id, source, masterId, ...rest } = ev; return { ...rest, ...changes, replaces: ev.id, repeat: null }; };
const strip = ev => { const { id, masterId, ...rest } = ev; return rest; };

function legacySeries(ev) { return ev.seriesId ? state.ownEvents.filter(e => e.seriesId === ev.seriesId) : []; }

function confirmDelete(ev) {
  const master = masterOf(ev);
  const rec = ev.masterId && master;
  const series = !rec ? legacySeries(ev) : [];
  if (isFeed(ev)) {
    openDialog(
      el("h2", { text: "Delete event?" }),
      el("p", { text: `${ev.title} — ${fmtDateLong(ev.date)}` }),
      el("p", { class: "muted", text: "It stays deleted here even when the church calendar syncs. You can't undo this from the page." }),
      el("div", { class: "actions" },
        el("button", { class: "btn danger", text: "Delete", onclick: () => run(() => store.add(overrideOf(ev, { deleted: true })), "Deleted") }),
        el("button", { class: "btn", onclick: () => openEvent(ev), text: "Cancel" })));
    return;
  }
  if (series.length > 1) {
    const later = series.filter(e => e.date >= ev.date);
    openDialog(
      el("h2", { text: "Delete event?" }),
      el("p", { text: `${ev.title} — ${fmtDateLong(ev.date)}` }),
      el("p", { class: "muted", text: `This is one of ${series.length} repeating events.` }),
      el("div", { class: "actions" },
        el("button", { class: "btn danger", text: "Only this one", onclick: () => run(() => store.removeMany([ev.id]), "Deleted") }),
        later.length > 1 ? el("button", { class: "btn danger", text: `This and all later (${later.length})`, onclick: () => run(() => store.removeMany(later.map(e => e.id)), `Deleted ${later.length} events`) }) : null,
        el("button", { class: "btn danger", text: `Every repeat (${series.length})`, onclick: () => run(() => store.removeMany(series.map(e => e.id)), `Deleted ${series.length} events`) }),
        el("button", { class: "btn", onclick: () => openEvent(ev), text: "Cancel" })));
    return;
  }
  const dayBefore = ds => ymd(addDays(parse(ds), -1));
  openDialog(
    el("h2", { text: "Delete event?" }),
    el("p", { text: `${ev.title} — ${fmtDateLong(ev.date)}` }),
    el("div", { class: "actions" },
      rec
        ? el("button", { class: "btn danger", text: "Only this one", onclick: () => run(() => store.updateMany([{ id: master.id, data: { ...strip(master), repeat: { ...master.repeat, exdates: [...(master.repeat.exdates || []), ev.date] } } }]), "Deleted") })
        : el("button", { class: "btn danger", text: "Delete", onclick: () => run(() => store.removeMany([ev.id]), "Deleted") }),
      rec && ev.date > master.date
        ? el("button", { class: "btn danger", text: "This and all later", onclick: () => run(() => store.updateMany([{ id: master.id, data: { ...strip(master), repeat: { ...master.repeat, until: dayBefore(ev.date) } } }]), "Deleted") })
        : null,
      rec ? el("button", { class: "btn danger", text: "Every repeat", onclick: () => run(() => store.removeMany([master.id]), "Deleted all") }) : null,
      el("button", { class: "btn", onclick: () => openEvent(ev), text: "Cancel" }))
  );
  async function run(fn, msg) {
    try { await fn(); closeDialog(); toast(msg); } catch (e) { toast("Couldn't delete: " + (e.code || e.message)); }
  }
}

function field(label, input, cls) { return el("label", { class: "f " + (cls || "") }, el("span", { text: label }), input); }

function openForm(ev) {
  const editing = !!ev.id;
  const master = editing ? masterOf(ev) : null;
  const isOcc = editing && !!ev.masterId && !!master;
  const mRep = isOcc && isRepeating(master) ? master.repeat : (editing && isRepeating(ev) ? ev.repeat : null);
  const f = {
    title: el("input", { required: true, maxlength: 200, value: ev.title || "", placeholder: "e.g. Saturday Fellowship" }),
    kind: el("select", {}, el("option", { value: "event", text: "Event" }), el("option", { value: "duty", text: "Duty (cooking, cleaning…)" })),
    category: el("select", {}, CATEGORIES.map(c => el("option", { value: c.name, text: c.name }))),
    date: el("input", { type: "date", required: true, value: ev.date || todayStr() }),
    endDate: el("input", { type: "date", value: ev.endDate && ev.endDate !== ev.date ? ev.endDate : "" }),
    allDay: el("input", { type: "checkbox" }),
    start: el("input", { type: "time", value: ev.start || "" }),
    end: el("input", { type: "time", value: ev.end || "" }),
    who: el("input", { maxlength: 300, value: ev.who || "", placeholder: "e.g. B.Noah, B.Daniel" }),
    location: el("input", { maxlength: 200, value: ev.location || "" }),
    notes: el("textarea", { rows: 3, maxlength: 2000 }),
    repeat: el("select", {}),
    ends: el("select", {}, el("option", { value: "never", text: "Never" }), el("option", { value: "on", text: "On a date" })),
    until: el("input", { type: "date", value: mRep?.until || ymd(addMonths(parse(ev.date || todayStr()), 3)) })
  };
  const fillRepeat = () => {
    const keep = f.repeat.value || mRep?.rule || "none";
    f.repeat.replaceChildren(...REPEATS.map(([v, t]) => el("option", { value: v, text: v === "mw" && f.date.value ? repeatLabel("mw", f.date.value) : t })));
    f.repeat.value = keep;
  };
  fillRepeat(); f.date.addEventListener("change", fillRepeat);
  // End date / Repeat until: open their pickers in the start date's month, not today's
  const syncDates = () => {
    const s = f.date.value; if (!s) return;
    f.endDate.min = s; f.until.min = s;
    if (f.endDate.value && f.endDate.value < s) f.endDate.value = "";
    if (f.until.value < s) f.until.value = ymd(addMonths(parse(s), 3));
  };
  const primeEnd = () => { if (!f.endDate.value && f.date.value) f.endDate.value = f.date.value; };
  ["pointerdown", "focus", "keydown"].forEach(t => f.endDate.addEventListener(t, primeEnd));
  f.date.addEventListener("change", syncDates); syncDates();
  f.ends.value = mRep && mRep.until ? "on" : "never";
  f.kind.value = ev.kind || "event";
  f.category.value = catOf(ev);
  const paintCat = () => { const c = colorsOf(catInfo(f.category.value)); f.category.style.background = c.bg; f.category.style.color = c.fg; };
  f.category.addEventListener("change", paintCat); paintCat();
  f.allDay.checked = ev.allDay ?? !ev.start;
  f.notes.value = ev.notes || "";
  const g = new Set((ev.groups || []).includes("YA") ? [] : ev.groups || []);
  const gBoxes = GROUPS.map(name => {
    const b = el("input", { type: "checkbox", value: name });
    b.checked = g.has(name);
    return el("label", { class: `gpick ${name.toLowerCase()}` }, b, (name === "Salt" ? "🧂 " : "💡 ") + nameOn(name, ev.date));
  });
  const timeRow = el("div", { class: "row" }, field("Start", f.start), field("End", f.end));
  const allDayLbl = el("label", { class: "check" }, f.allDay, "All day");
  const syncTime = () => { const duty = f.kind.value === "duty"; allDayLbl.hidden = duty; timeRow.hidden = duty || f.allDay.checked; };
  f.allDay.addEventListener("change", syncTime); f.kind.addEventListener("change", syncTime); syncTime();

  const legacy = editing && !isOcc ? legacySeries(ev) : [];
  const isLegacy = legacy.length > 1;
  const scope = el("select", {},
    el("option", { value: "one", text: "Only this one" }),
    (isOcc && ev.date > master.date) || (isLegacy && legacy.some(e => e.date > ev.date)) ? el("option", { value: "following", text: "This and all later" }) : null,
    el("option", { value: "all", text: "Every repeat" }));
  const repWrap = el("div", { class: "repbox" },
    el("div", { class: "row" }, field("Repeat", f.repeat), field("Ends", f.ends)),
    field("Repeat until", f.until, "wide"));
  const untilWrap = repWrap.lastChild;
  const syncRep = () => {
    repWrap.hidden = (isOcc && scope.value === "one") || isLegacy || isFeed(ev);
    f.ends.closest("label").hidden = f.repeat.value === "none";
    untilWrap.hidden = f.repeat.value === "none" || f.ends.value === "never";
  };
  [f.repeat, f.ends, scope].forEach(x => x.addEventListener("change", syncRep)); syncRep();

  const err = el("p", { class: "err", hidden: true });
  const aiBox = editing ? null : typeItIn(r => {
    if (r.title) f.title.value = r.title;
    f.kind.value = r.kind;
    if (r.category) { f.category.value = r.category; paintCat(); }
    gBoxes.forEach(l => { const b = l.querySelector("input"); b.checked = r.groups.includes(b.value); });
    if (r.date) { f.date.value = r.date; fillRepeat(); syncDates(); }
    f.endDate.value = r.endDate || "";
    f.allDay.checked = r.allDay; syncTime();
    f.start.value = r.start || ""; f.end.value = r.end || "";
    f.who.value = r.who || ""; f.location.value = r.location || ""; f.notes.value = r.notes || "";
    f.repeat.value = r.repeat;
    if (r.repeatUntil) { f.ends.value = "on"; f.until.value = r.repeatUntil; } else f.ends.value = "never";
    syncRep();
    err.hidden = true;
  }, () => f.date.value);
  const form = el("form", { class: "evform", onsubmit: async e => {
    e.preventDefault();
    const groups = gBoxes.map(l => l.querySelector("input")).filter(b => b.checked).map(b => b.value);
    const data = {
      title: f.title.value.trim(), kind: f.kind.value, category: f.category.value, date: f.date.value,
      endDate: f.endDate.value && f.endDate.value > f.date.value ? f.endDate.value : null,
      allDay: f.allDay.checked, start: f.allDay.checked ? null : (f.start.value || null), end: f.allDay.checked ? null : (f.end.value || null),
      groups, who: f.who.value.trim() || null, location: f.location.value.trim() || null, notes: f.notes.value.trim() || null
    };
    if (!data.title) return showErr("Add a title.");
    if (!data.allDay && !data.start) data.allDay = true;
    if (data.kind === "duty") Object.assign(data, { allDay: true, start: null, end: null }); // a duty is just a thing for that day
    const repeat = f.repeat.value === "none" ? null : {
      rule: f.repeat.value, until: f.ends.value === "on" ? f.until.value || null : null, exdates: []
    };
    if (repeat && repeat.until && repeat.until < data.date) return showErr("'Repeat until' is before the start date.");
    try {
      if (editing && isFeed(ev)) {
        await store.add({ ...data, replaces: ev.id, repeat });
        toast("Saved");
      } else if (!editing) {
        await store.add({ ...data, repeat });
        toast(repeat ? "Added repeating event" : "Added");
      } else if (isLegacy && scope.value !== "one") {
        const targets = scope.value === "all" ? legacy : legacy.filter(e => e.date >= ev.date);
        const shift = dayIdx(data.date, parse(ev.date));
        const span = data.endDate ? dayIdx(data.endDate, parse(data.date)) : 0;
        await store.updateMany(targets.map(t => { const d = ymd(addDays(parse(t.date), shift));
          return { id: t.id, data: { ...data, date: d, endDate: span ? ymd(addDays(parse(d), span)) : null, seriesId: ev.seriesId, repeat: null } }; }));
        toast(`Saved ${targets.length} events`);
      } else if (!isOcc) {
        await store.updateMany([{ id: ev.id, data: { ...data, seriesId: isLegacy ? ev.seriesId : null, repeat: isLegacy ? null : repeat ? { ...repeat, exdates: ev.repeat?.exdates || [] } : null } }]);
        toast("Saved");
      } else if (scope.value === "one") {
        await store.updateMany([{ id: master.id, data: { ...strip(master), repeat: { ...master.repeat, exdates: [...(master.repeat.exdates || []), ev.date] } } }]);
        await store.add({ ...data, repeat: null });
        toast("Saved this one");
      } else if (scope.value === "following") {
        await store.updateMany([{ id: master.id, data: { ...strip(master), repeat: { ...master.repeat, until: ymd(addDays(parse(ev.date), -1)) } } }]);
        await store.add({ ...data, repeat });
        toast("Saved this and later");
      } else { // all: keep the series' first date, shifted by however much this date moved
        const shift = dayIdx(data.date, parse(ev.date));
        const newStart = ymd(addDays(parse(master.date), shift));
        const span = data.endDate ? dayIdx(data.endDate, parse(data.date)) : 0;
        await store.updateMany([{ id: master.id, data: { ...data, date: newStart, endDate: span ? ymd(addDays(parse(newStart), span)) : null,
          repeat: repeat ? { ...repeat, exdates: master.repeat.exdates || [] } : null } }]);
        toast("Saved every repeat");
      }
      closeDialog();
    } catch (x) { showErr("Couldn't save: " + (x.code || x.message)); }
  } },
    aiBox,
    field("Title", f.title, "wide"),
    el("div", { class: "row" }, field("Type", f.kind), field("Category", f.category)),
    field("Who (for duties)", f.who, "wide"),
    el("div", { class: "f wide" }, el("span", { text: "Group (optional, mostly for duties)" }), el("div", { class: "gpicks" }, gBoxes)),
    el("div", { class: "row" }, field("Date", f.date), field("End date (multi-day)", f.endDate)),
    allDayLbl,
    timeRow,
    field("Location", f.location, "wide"),
    field("Notes", f.notes, "wide"),
    isOcc || isLegacy ? field("This is a repeating event — apply changes to", scope, "wide") : null,
    repWrap,
    err,
    el("div", { class: "actions" },
      el("button", { class: "btn primary", type: "submit", text: editing ? "Save" : "Add event" }),
      el("button", { class: "btn", type: "button", onclick: () => closeDialog(), text: "Cancel" }))
  );
  function showErr(m) { err.textContent = m; err.hidden = false; }
  openDialog(el("h2", { text: editing ? "Edit event" : "New event" }), form);
  setTimeout(() => (aiBox?.querySelector("input") || f.title).focus(), 30);
}

// ---------- type it in: Gemini fills the form, the editor checks it and presses Add ----------
function typeItIn(apply, formDate) {
  const key = state.ai?.key;
  if (!key && !isOwner()) return null; // not set up: other editors just see the normal form
  const input = el("input", { type: "text", maxlength: 400, autocomplete: "off", enterkeyhint: "go",
    placeholder: "e.g. Salt cooking next Saturday, B.Noah and B.Daniel", "aria-label": "Describe the event in your own words" });
  const btn = el("button", { class: "btn", type: "button", text: "Fill in" });
  const msg = el("p", { class: "ai-msg", role: "status" });
  let busy = false;
  const say = (text, bad) => { msg.textContent = text; msg.classList.toggle("bad", !!bad); msg.hidden = !text; };
  async function go() {
    if (busy) return;
    const text = input.value.trim();
    if (!text) { say("Type what's happening, when, and who, then press Fill in."); input.focus(); return; }
    busy = true; btn.disabled = true; btn.textContent = "Filling in…"; say("");
    try {
      const r = await askGemini({ key: state.ai?.key, model: state.ai?.model || AI_DEFAULT_MODEL, text, formDate: formDate(), fetchImpl: DEMO && state.ai?.key === "demo" ? demoGemini : fetch });
      apply(r);
      say("Filled in by Gemini. Check it, then press Add event." + (r.unsure ? " Not sure about: " + r.unsure : ""));
    } catch (e) { say(aiMessage(e, isOwner()), true); }
    finally { busy = false; btn.disabled = false; btn.textContent = "Fill in"; }
  }
  btn.addEventListener("click", go);
  input.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); go(); } });
  if (!key) say("Not set up yet. Add a free Gemini key under Menu → AI key.");
  else msg.hidden = true;
  return el("div", { class: "aibox" },
    el("span", { class: "ai-label", text: "Type it in" }),
    el("div", { class: "airow" }, input, btn), msg);
}
// ?demo only: a stand-in for Gemini so the fill-in can be tried without a key (key "demo")
async function demoGemini() {
  const d = ymd(addDays(new Date(), 3));
  const reply = { title: "Saturday Fellowship", kind: "event", category: "Young Adults", groups: [], date: d, endDate: null, allDay: false,
    start: "19:30", end: "21:00", who: null, location: "Church", notes: null, repeat: "none", repeatUntil: null, unsure: null };
  return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] }) };
}

function openAiKey() {
  const saved = state.ai?.key || "";
  const keyIn = el("input", { type: "password", autocomplete: "off", spellcheck: "false", maxlength: 1000,
    placeholder: saved ? "Saved key ending in " + saved.slice(-4) : "Paste your Gemini API key", "aria-label": "Gemini API key" });
  const model = el("select", {}, AI_MODELS.map(([v, t]) => el("option", { value: v, text: t })));
  model.value = state.ai?.model || AI_DEFAULT_MODEL;
  const msg = el("p", { class: "ai-msg", role: "status" });
  const say = (t, bad) => { msg.textContent = t; msg.classList.toggle("bad", !!bad); };
  const keyNow = () => cleanKey(keyIn.value) || saved;
  async function save() {
    const k = keyNow();
    if (!k) return say("Paste a key first.", true);
    if (!keyLooksOk(k)) return say("That doesn't look like a key. Copy it again from Google AI Studio with the copy button next to it.", true);
    try { await store.setAi({ key: k, model: model.value }); keyIn.value = ""; keyIn.placeholder = "Saved key ending in " + k.slice(-4); say("Saved. Press Test to check it works."); }
    catch (e) { say("Couldn't save: " + (e.code || e.message) + (e.code === "permission-denied" ? ". The new Firestore rules may not be published yet." : ""), true); }
  }
  async function test() {
    const k = keyNow();
    if (!k) return say("Paste a key first.", true);
    say("Asking Gemini…");
    try {
      const r = await askGemini({ key: k, model: model.value, text: "YA fellowship next Saturday 7:30pm at church", fetchImpl: DEMO && k === "demo" ? demoGemini : fetch });
      say(`It works. Gemini read a test line as "${r.title}" on ${r.date ? fmtDateLong(r.date) : "no date"}${r.start ? " at " + fmtTime(r.start) : ""}.`);
    } catch (e) { say(aiMessage(e, true), true); }
  }
  async function remove() {
    try { await store.clearAi(); say("Removed. Type-it-in is off until you add a key again."); keyIn.placeholder = "Paste your Gemini API key"; }
    catch (e) { say("Couldn't remove: " + (e.code || e.message), true); }
  }
  openDialog(el("h2", { text: "AI key" }),
    el("p", { class: "muted", text: "Lets editors type an event in plain words and have Gemini fill in the New event form. The key is kept in the calendar's database where only signed-in editors can read it, not in the public website code." }),
    el("ol", { class: "aisteps" },
      el("li", {}, "Open ", el("a", { href: "https://aistudio.google.com/app/apikey", target: "_blank", rel: "noopener", text: "Google AI Studio" }), " and sign in with your Google account."),
      el("li", { text: "Press Create API key. Don't turn on billing, so it stays free." }),
      el("li", { text: "Copy the key, paste it below, and press Save, then Test." })),
    field("Gemini API key", keyIn, "wide"),
    field("Model", model, "wide"),
    msg,
    el("div", { class: "actions" },
      el("button", { class: "btn primary", type: "button", text: "Save", onclick: save }),
      el("button", { class: "btn", type: "button", text: "Test", onclick: test }),
      saved ? el("button", { class: "btn danger", type: "button", text: "Remove", onclick: remove }) : null,
      el("button", { class: "btn", type: "button", text: "Close", onclick: () => closeDialog() })));
}

// ---------- bulk add ----------
function parseBulk(text) {
  const rows = [], bad = [];
  const yr = state.cursor.getFullYear();
  text.split("\n").map(l => l.trim()).filter(Boolean).forEach((line, idx) => {
    const p = line.split("|").map(s => s.trim());
    const date = parseLooseDate(p[0], yr);
    if (!date || !p[1]) { bad.push(idx + 1); return; }
    const groups = (p[2] || "").split(/[,/&]| and /i).map(s => s.trim()).map(s => GROUPS.find(G => G.toLowerCase() === s.toLowerCase())).filter(Boolean);
    const who = p[3] || null;
    const tm = parseLooseTimes(p[4] || "");
    rows.push({ title: p[1].slice(0, 200), date, endDate: null, groups, who, kind: who ? "duty" : "event", category: who ? "Details" : "Young Adults",
      allDay: !tm.start, start: tm.start, end: tm.end, location: null, notes: null });
  });
  return { rows, bad };
}
function parseLooseDate(s, yr) {
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return ymd(new Date(+m[1], +m[2] - 1, +m[3]));
  m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (m) { let y = m[3] ? +m[3] : yr; if (y < 100) y += 2000; return ymd(new Date(y, +m[1] - 1, +m[2])); }
  return null;
}
function parseLooseTimes(s) {
  const parts = s.toLowerCase().replace(/\s/g, "").split(/[-–]/).filter(Boolean);
  const one = (t, fallbackPm) => {
    const m = t.match(/^(\d{1,2})(?::(\d{2}))?(am|pm|a|p)?$/); if (!m) return null;
    let h = +m[1]; const ap = m[3] ? m[3][0] : fallbackPm;
    if (ap === "p" && h < 12) h += 12; if (ap === "a" && h === 12) h = 0;
    return `${pad(h)}:${m[2] || "00"}`;
  };
  const endAp = parts[1]?.match(/(am|pm|a|p)$/)?.[1]?.[0];
  return { start: parts[0] ? one(parts[0], endAp || null) : null, end: parts[1] ? one(parts[1], null) : null };
}
function openBulk() {
  const ta = el("textarea", { rows: 9, class: "mono", placeholder: "12/5 | Cooking – Salt (B) | Salt | B.Noah, B.Daniel\n12/5 | Saturday Fellowship | | | 5pm-8pm\n12/12 | Cleaning – Light (S) | Light | S.Grace, S.Hannah" });
  const prev = el("p", { class: "muted" });
  const go = el("button", { class: "btn primary", text: "Add events", disabled: true });
  const update = () => {
    const { rows, bad } = parseBulk(ta.value);
    prev.textContent = (rows.length ? `${rows.length} event${rows.length > 1 ? "s" : ""} ready (${rows.filter(r => r.kind === "duty").length} duties).` : "Paste one event per line.") + (bad.length ? ` Can't read line ${bad.join(", ")}.` : "");
    go.disabled = !rows.length || bad.length > 0;
  };
  ta.addEventListener("input", update);
  go.addEventListener("click", async () => {
    const { rows } = parseBulk(ta.value);
    try { await store.addMany(rows); closeDialog(); toast(`Added ${rows.length} events`); }
    catch (e) { prev.textContent = "Couldn't add: " + (e.code || e.message); }
  });
  openDialog(
    el("h2", { text: "Bulk add" }),
    el("p", { class: "muted", text: "One per line:  date | title | group | who | time.  Group is Salt or Light, or leave it blank. Lines with a 'who' become duties. Leave time blank for all day." }),
    ta, prev, el("div", { class: "actions" }, go, el("button", { class: "btn", onclick: () => closeDialog(), text: "Cancel" })));
}

// ---------- editors (owner only) ----------
function openEditors() {
  let list = [...state.editors];
  const box = el("div", { class: "editors" });
  const input = el("input", { type: "email", placeholder: "name@gmail.com" });
  const msg = el("p", { class: "muted" });
  const draw = () => {
    box.replaceChildren(
      el("div", { class: "erow owner" }, el("span", { text: OWNER }), el("span", { class: "muted", text: "owner" })),
      ...list.map(e => el("div", { class: "erow" }, el("span", { text: e }),
        el("button", { class: "btn small danger", text: "Remove", onclick: () => save(list.filter(x => x !== e)) }))));
  };
  async function save(next) {
    try { await store.setEditors(next); list = next; draw(); msg.textContent = "Saved."; }
    catch (e) { msg.textContent = "Couldn't save: " + (e.code || e.message); }
  }
  const add = el("form", { class: "row addrow", onsubmit: e => {
    e.preventDefault();
    const v = input.value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { msg.textContent = "Enter a valid email."; return; }
    if (v === OWNER || list.includes(v)) { msg.textContent = "Already an editor."; return; }
    input.value = ""; save([...list, v]);
  } }, input, el("button", { class: "btn primary", type: "submit", text: "Add" }));
  draw();
  openDialog(el("h2", { text: "Editors" }),
    el("p", { class: "muted", text: "Editors sign in with this Google account to add and change events. Everyone else can view." }),
    box, add, msg);
}

// ---------- drag & drop (editors; mouse drag, or press-and-hold on phones) ----------
let noClickUntil = 0;
function draggable(ev, node) {
  if (!isEditor()) return node;
  node.classList.add("can-drag");
  node.addEventListener("pointerdown", e => startDrag(e, node, ev));
  return node;
}
function dateAt(x, y) {
  for (const n of document.elementsFromPoint(x, y)) { const d = n.closest && n.closest("[data-date]"); if (d) return d.dataset.date; }
  return null;
}
function markDrop(ds) {
  document.querySelectorAll(".drop").forEach(n => n.classList.remove("drop"));
  if (ds) document.querySelectorAll(`[data-date="${ds}"]`).forEach(n => n.classList.add("drop"));
}
function startDrag(e, node, ev) {
  if (e.button) return;
  const touch = e.pointerType !== "mouse";
  const st = { x0: e.clientX, y0: e.clientY, grab: dateAt(e.clientX, e.clientY), active: false, id: e.pointerId, timer: null, ghost: null };
  if (!st.grab) return;
  const activate = () => {
    st.active = true;
    st.ghost = node.cloneNode(true); st.ghost.classList.add("drag-ghost");
    st.ghost.style.width = Math.min(node.offsetWidth, 220) + "px";
    st.ghost.style.transform = `translate(${st.x0 + 8}px, ${st.y0 + 8}px)`;
    document.body.append(st.ghost); document.body.classList.add("dragging");
    if (navigator.vibrate) try { navigator.vibrate(15); } catch {}
  };
  const blockScroll = t => { if (st.active) t.preventDefault(); };
  const move = m => {
    if (m.pointerId !== st.id) return;
    const dist = Math.hypot(m.clientX - st.x0, m.clientY - st.y0);
    if (!st.active) { if (touch) { if (dist > 10) cleanup(); return; } if (dist < 6) return; activate(); }
    st.ghost.style.transform = `translate(${m.clientX + 8}px, ${m.clientY + 8}px)`;
    markDrop(dateAt(m.clientX, m.clientY));
  };
  const up = async u => {
    if (u.pointerId !== st.id) return;
    const was = st.active, target = was && u.type === "pointerup" ? dateAt(u.clientX, u.clientY) : null;
    cleanup();
    if (!was) return;
    noClickUntil = Date.now() + 400;
    if (target && target !== st.grab) await moveEvent(ev, dayIdx(target, parse(st.grab)));
  };
  function cleanup() {
    clearTimeout(st.timer);
    removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
    removeEventListener("touchmove", blockScroll);
    if (st.ghost) st.ghost.remove();
    markDrop(null); document.body.classList.remove("dragging");
  }
  if (touch) st.timer = setTimeout(activate, 350);
  addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
  addEventListener("touchmove", blockScroll, { passive: false });
}
async function moveEvent(ev, delta) {
  const shiftD = (ds, n) => ds ? ymd(addDays(parse(ds), n)) : null;
  const nd = shiftD(ev.date, delta), ne = shiftD(ev.endDate, delta);
  const master = ev.masterId ? masterOf(ev) : null;
  const legacy = !master ? legacySeries(ev) : [];
  const repeating = !!master || legacy.length > 1;

  const moveOne = async () => {
    if (master) {
      await store.updateMany([{ id: master.id, data: { ...strip(master), repeat: { ...master.repeat, exdates: [...(master.repeat.exdates || []), ev.date] } } }]);
      const { repeat, ...rest } = strip(ev);
      await store.add({ ...rest, date: nd, endDate: ne, repeat: null });
    } else if (isFeed(ev)) {
      await store.add(overrideOf(ev, { date: nd, endDate: ne }));
    } else {
      await store.updateMany([{ id: ev.id, data: { ...strip(ev), date: nd, endDate: ne } }]);
    }
  };
  const moveLater = async () => {
    if (master) {
      const r = master.repeat;
      const exLater = (r.exdates || []).filter(x => x >= ev.date).map(x => shiftD(x, delta));
      if (ev.date <= master.date) { // first one: shift the whole series
        await store.updateMany([{ id: master.id, data: { ...strip(master), date: shiftD(master.date, delta), endDate: shiftD(master.endDate, delta),
          repeat: { ...r, until: r.until ? shiftD(r.until, delta) : null, exdates: exLater } } }]);
      } else { // end the old series the day before, start a new one at the new date
        await store.updateMany([{ id: master.id, data: { ...strip(master), repeat: { ...r, until: shiftD(ev.date, -1), exdates: (r.exdates || []).filter(x => x < ev.date) } } }]);
        const { repeat, ...rest } = strip(ev);
        await store.add({ ...rest, date: nd, endDate: ne, repeat: { rule: r.rule, until: r.until ? shiftD(r.until, delta) : null, exdates: exLater } });
      }
    } else {
      const later = legacy.filter(x => x.date >= ev.date);
      await store.updateMany(later.map(x => ({ id: x.id, data: { ...strip(x), date: shiftD(x.date, delta), endDate: shiftD(x.endDate, delta) } })));
    }
  };
  const go = async (fn, msg) => {
    try { await fn(); if (dlg.open) closeDialog(); toast(msg); }
    catch (x) { toast("Couldn't move: " + (x.code || x.message)); }
  };
  if (!repeating) return go(moveOne, `Moved to ${fmtDateLong(nd)}`);

  const dir = delta > 0 ? `${delta} day${delta > 1 ? "s" : ""} later` : `${-delta} day${delta < -1 ? "s" : ""} earlier`;
  const laterCount = master ? null : legacy.filter(x => x.date >= ev.date).length;
  openDialog(
    el("h2", { text: "Move repeating event" }),
    el("p", { text: `${ev.title}: ${fmtDateLong(ev.date)} → ${fmtDateLong(nd)}` }),
    el("p", { class: "muted", text: `Move just this one, or this and every later repeat (each moves ${dir})?` }),
    el("div", { class: "actions" },
      el("button", { class: "btn primary", text: "Just this one", onclick: () => go(moveOne, `Moved to ${fmtDateLong(nd)} (just this one)`) }),
      el("button", { class: "btn primary", text: laterCount ? `This and all later (${laterCount})` : "This and all later", onclick: () => go(moveLater, "Moved this and all later") }),
      el("button", { class: "btn", text: "Cancel", onclick: () => closeDialog() })));
}

// ---------- category filter ----------
function renderCatPanel() {
  const p = $("#catPanel");
  p.replaceChildren(...CATEGORIES.map(c => {
    const box = el("input", { type: "checkbox" });
    box.checked = !state.hiddenCats.has(c.name);
    box.addEventListener("change", () => {
      box.checked ? state.hiddenCats.delete(c.name) : state.hiddenCats.add(c.name);
      localStorageSet("hiddenCats", JSON.stringify([...state.hiddenCats]));
      $("#showAllCats").hidden = !state.hiddenCats.size;
      render();
    });
    const k = colorsOf(c);
    return el("label", { class: "catrow", style: `--bg:${k.bg};--fg:${k.fg};--ac:${k.ac}` }, el("span", { text: c.name }), box);
  }));
  const all = $("#showAllCats");
  all.hidden = !state.hiddenCats.size;
  all.onclick = () => { state.hiddenCats.clear(); localStorageSet("hiddenCats", "[]"); renderCatPanel(); render(); };

}
// toolbar dropdowns: Filters and ⋯ (close when tapping elsewhere)
const DROPDOWNS = [["#filterBtn", "#filterPanel"], ["#moreBtn", "#morePanel"], ["#keyBtn", "#keyPanel"], ["#pmBtn", "#pmPanel"], ["#pyBtn", "#pyPanel"]];
// closing plays the opening fade in reverse, then hides
function fadeOut(node, finish) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return finish();
  node.classList.add("closing");
  let done = false;
  const end = () => { if (done) return; done = true; node.classList.remove("closing"); node.removeEventListener("animationend", end); finish(); };
  node.addEventListener("animationend", end); setTimeout(end, 260);
}
function hidePanel(p) { if (p.hidden || p.classList.contains("closing")) return; fadeOut(p, () => { p.hidden = true; }); }
function closePanels(except) { DROPDOWNS.forEach(([b, p]) => { if (p === except) return; hidePanel($(p)); $(b).setAttribute("aria-expanded", "false"); }); }
for (const [btn, panel] of DROPDOWNS) {
  $(btn).setAttribute("aria-expanded", "false");
  $(btn).onclick = e => {
    e.stopPropagation();
    const p = $(panel), open = p.hidden || p.classList.contains("closing");
    closePanels(open ? panel : null);
    if (open) { p.classList.remove("closing"); p.hidden = false; $(btn).setAttribute("aria-expanded", "true"); const on = p.querySelector(".on"); if (on && p.scrollHeight > p.clientHeight) p.scrollTop = on.offsetTop - p.clientHeight / 2 + on.offsetHeight / 2; }
  };
  $(panel).addEventListener("click", e => e.stopPropagation());
}
document.addEventListener("click", closePanels);
document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  const openOne = DROPDOWNS.find(([, p]) => !$(p).hidden);
  if (openOne) { closePanels(); $(openOne[0]).focus(); }
});

// ---------- undo + change history ----------
// Every change goes through the store; we remember what each change replaced so it can be undone,
// and record it (who / when / what) in the "history" collection for editors.
let batch = null; // changes since the last toast
const snap = id => { const e = state.ownEvents.find(x => x.id === id); return e ? JSON.parse(JSON.stringify(e)) : null; };
const brief = e => e ? { title: e.title || "", date: e.date || "", deleted: !!e.deleted } : null;
function instrument(s) {
  const raw = { ...s };
  const rec = c => { (batch ||= { changes: [], at: Date.now() }).changes.push(c); };
  s.add = async ev => { const id = await raw.add(ev); rec({ type: "add", id, after: ev }); return id; };
  s.addMany = async list => { const ids = await raw.addMany(list); ids.forEach((id, i) => rec({ type: "add", id, after: list[i] })); return ids; };
  s.updateMany = async pairs => { const before = pairs.map(p => snap(p.id)); await raw.updateMany(pairs); pairs.forEach((p, i) => rec({ type: before[i] ? "update" : "add", id: p.id, before: before[i], after: p.data })); };
  s.removeMany = async ids => { const before = ids.map(snap); await raw.removeMany(ids); ids.forEach((id, i) => rec({ type: "remove", id, before: before[i] })); };
  s.raw = raw;
  return s;
}
// Closes the current batch: saves it to history and returns it (for the Undo button).
function closeBatch(label) {
  const b = batch; batch = null;
  if (!b || !b.changes.length) return null;
  const changes = b.changes.map(c => ({ type: c.type, id: c.id, before: c.before ? cleanForLog(c.before) : null, after: c.after ? cleanForLog(c.after) : null }));
  store.logHistory?.({ label, changes: changes.slice(0, 60), count: changes.length }).catch(() => {});
  return b;
}
const cleanForLog = e => { const o = {}; for (const [k, v] of Object.entries(e)) if (v !== undefined && !["updatedAt", "id", "masterId"].includes(k)) o[k] = v; return o; };
const stripMeta = e => { const { id, masterId, updatedAt, updatedBy, ...rest } = e; return rest; };
async function undoBatch(b, label) {
  // reverse order: re-create what was removed, put back what was changed, remove what was added
  const restore = [], remove = [];
  for (const c of [...b.changes].reverse()) {
    if (c.type === "add") remove.push(c.id);
    else if (c.before) restore.push({ id: c.id, data: stripMeta(c.before) });
  }
  try {
    if (restore.length) await store.raw.updateMany(restore);
    if (remove.length) await store.raw.removeMany(remove);
    store.logHistory?.({ label: "Undid: " + label, changes: [...restore.map(r => ({ type: "restore", id: r.id, after: cleanForLog(r.data) })), ...remove.map(id => ({ type: "remove", id }))].slice(0, 60), count: restore.length + remove.length }).catch(() => {});
    toast("Undone", true);
  } catch (e) { toast("Couldn't undo: " + (e.code || e.message), true); }
}

// readable one-line description of when an event happens
function histWhen(e) {
  if (!e || !e.date) return "";
  let t = fmtDateLong(e.date).replace(/, \d{4}$/, "");
  if (e.endDate && e.endDate > e.date) t += " – " + fmtDateLong(e.endDate).replace(/, \d{4}$/, "");
  if (!e.allDay && e.start) t += " · " + fmtTime(e.start, true) + (e.end ? "–" + fmtTime(e.end, true) : "");
  return t;
}
// what changed between two versions of an event, as short "Field: old → new" lines
function histDiff(b, a) {
  const out = [], short = d => d ? fmtDateLong(d).replace(/, \d{4}$/, "") : "none";
  const t = e => e.kind === "duty" ? "" : e.allDay || !e.start ? "all day" : fmtTime(e.start, true) + (e.end ? "–" + fmtTime(e.end, true) : "");
  const rep = e => e.repeat && e.repeat.rule && e.repeat.rule !== "none" ? repeatLabel(e.repeat.rule, e.date).toLowerCase() + (e.repeat.until ? " until " + short(e.repeat.until) : "") : "doesn't repeat";
  const same = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
  if (!same(b.title, a.title)) out.push(`Title: “${b.title || ""}” → “${a.title || ""}”`);
  if (!same(b.date, a.date)) out.push(`Date: ${short(b.date)} → ${short(a.date)}`);
  if (!same(b.endDate || null, a.endDate || null)) out.push(`Ends: ${short(b.endDate)} → ${short(a.endDate)}`);
  if (t(b) !== t(a)) out.push(`Time: ${t(b)} → ${t(a)}`);
  if (!same(b.category || "Young Adults", a.category || "Young Adults")) out.push(`Category: ${b.category || "Young Adults"} → ${a.category || "Young Adults"}`);
  if (!same(groupLabel(b) || "none", groupLabel(a) || "none")) out.push(`Group: ${groupLabel(b) || "none"} → ${groupLabel(a) || "none"}`);
  if (!same(b.kind || "event", a.kind || "event")) out.push(`Type: ${b.kind || "event"} → ${a.kind || "event"}`);
  for (const [k, n] of [["who", "Who"], ["location", "Where"], ["notes", "Notes"]])
    if (!same(b[k] || "", a[k] || "")) out.push(`${n}: ${b[k] ? "“" + b[k] + "”" : "none"} → ${a[k] ? "“" + a[k] + "”" : "none"}`);
  if (rep(b) !== rep(a)) out.push(`Repeats: ${rep(b)} → ${rep(a)}`);
  const exB = b.repeat?.exdates || [], exA = a.repeat?.exdates || [];
  const skipped = exA.filter(x => !exB.includes(x));
  if (skipped.length) out.push(`Skipped: ${skipped.map(short).join(", ")}`);
  return out;
}
// turn one stored change into { kind: added|edited|removed, title, when, details[] }
function histItem(c) {
  const after = c.after || null, before = c.before || null;
  const feedOrig = after?.replaces ? [...state.churchEvents, ...state.masterEvents].find(x => x.id === after.replaces) : null;
  if (c.type === "remove") return { kind: "removed", ev: before || {}, details: [] };
  if (c.type === "restore") return { kind: "added", ev: after || {}, details: ["Brought back"] };
  if (c.type === "add" && after?.deleted) return { kind: "removed", ev: feedOrig || after, details: ["From the church calendar"] };
  if (c.type === "add" && after?.replaces) return { kind: "edited", ev: after, details: [...(feedOrig ? histDiff(feedOrig, after) : []), "From the church calendar"] };
  if (c.type === "add") return { kind: "added", ev: after || {}, details: [] };
  const d = before && after ? histDiff(before, after) : [];
  return { kind: "edited", ev: after || before || {}, details: d.length ? d : ["No visible change"] };
}

function openHistory() {
  const box = el("div", { class: "hist" }, el("p", { class: "muted", text: "Loading…" }));
  openDialog(el("h2", { text: "Change history" }), el("p", { class: "muted", text: "The last 150 changes editors made. Removed events can be brought back from here." }), box);
  store.loadHistory().then(list => {
    if (!list.length) { box.replaceChildren(el("p", { class: "muted", text: "No changes recorded yet." })); return; }
    box.replaceChildren(...list.map(h => {
      const when = h.at.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      const who = (h.by || "someone").split("@")[0];
      const undo = /^Undid/.test(h.label || "");
      const items = (h.changes || []).map(histItem);
      const removed = (h.changes || []).filter(c => c.type === "remove" && c.before);
      const shown = items.slice(0, 8);
      return el("div", { class: "hrow" },
        el("div", { class: "hhead" }, el("b", { text: who }), el("span", { class: "muted", text: " · " + when }), undo ? el("span", { class: "hbadge undo", text: "Undo" }) : null),
        ...shown.map(it => el("div", { class: "hitem" },
          el("span", { class: "hbadge " + it.kind, text: { added: "Added", edited: "Edited", removed: "Removed" }[it.kind] }),
          el("div", { class: "hbody" },
            el("div", { class: "htitle", text: shownTitle(it.ev) || "Event" }),
            el("div", { class: "muted", text: histWhen(it.ev) }),
            it.details.length ? el("ul", {}, it.details.map(d => el("li", { text: d }))) : null))),
        (h.count || items.length) > shown.length ? el("div", { class: "muted", text: `…and ${(h.count || items.length) - shown.length} more` }) : null,
        removed.length && !undo ? el("button", { class: "btn small", text: removed.length > 1 ? `Bring back ${removed.length} removed` : "Bring back", onclick: async () => {
          try { await store.updateMany(removed.map(c => ({ id: c.id, data: stripMeta(c.before) }))); toast(`Brought back ${removed.length} event${removed.length > 1 ? "s" : ""}`); }
          catch (e) { toast("Couldn't restore: " + (e.code || e.message), true); }
        } }) : null);
    }));
  }).catch(e => box.replaceChildren(el("p", { class: "err", text: "Couldn't load history: " + (e.code || e.message) })));
}

// ---------- announcement banner (with scheduling) ----------
// config/announcement: { items: [{ id, text, from, until }], text } — from/until are local "YYYY-MM-DDTHH:MM" (either can be empty).
// "text" mirrors the first item so older versions and the Firestore rule still work.
const nowLocal = () => { const d = new Date(), p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
function annItems() {
  const a = state.announcement;
  if (!a) return [];
  if (Array.isArray(a.items)) return a.items.filter(x => x && x.text);
  return a.text ? [{ id: "legacy", text: a.text, from: null, until: a.until ? a.until + "T23:59" : null }] : [];
}
const annUntil = x => x.until && x.until.length === 10 ? x.until + "T23:59" : x.until;
const annStatus = (x, now = nowLocal()) => x.from && x.from > now ? "scheduled" : annUntil(x) && annUntil(x) < now ? "ended" : "live";
function renderAnnouncement() {
  const bar = $("#announce");
  const dismissed = (localStorageGet("annDismissed") || "").split("\n");
  const live = annItems().filter(x => annStatus(x) === "live" && !dismissed.includes(x.id + "|" + x.text));
  if (!live.length) { bar.hidden = true; return; }
  bar.hidden = false;
  bar.replaceChildren(...live.map(x => el("div", { class: "aline" }, el("span", { class: "aicon", text: "📣" }), el("span", { class: "atext", text: x.text }),
    el("button", { class: "ax", "aria-label": "Hide announcement", text: "×", onclick: () => {
      localStorageSet("annDismissed", [...dismissed, x.id + "|" + x.text].slice(-20).join("\n")); renderAnnouncement(); } }))));
}
setInterval(() => { if (state.announcement) renderAnnouncement(); }, 60000); // scheduled ones appear on time
const fmtWhen = v => { if (!v) return ""; const [d, t] = (v.length === 10 ? v + "T00:00" : v).split("T"); return fmtDateShort(d) + (v.length > 10 ? " " + fmtTime(t) : ""); };
async function saveAnnouncements(items) {
  const now = nowLocal(), keep = items.filter(x => annStatus(x, now) !== "ended" || x._keep);
  const first = keep.find(x => annStatus(x, now) === "live") || keep[0];
  await store.setAnnouncement({ items: keep.map(({ _keep, ...x }) => x), text: first ? first.text.slice(0, 300) : "", until: null });
}
function openAnnouncement(editId) {
  const items = annItems().map(x => ({ ...x, id: x.id === "legacy" ? Math.random().toString(36).slice(2, 10) : x.id }));
  const msg = el("p", { class: "err", hidden: true });
  const fail = e => { msg.textContent = "Couldn't save: " + (e.code || e.message); msg.hidden = false; };
  const cur = editId ? items.find(x => x.id === editId) : null;
  const text = el("textarea", { rows: 3, maxlength: 300, placeholder: "e.g. Winter retreat sign-ups are due this Friday!" }); text.value = cur?.text || "";
  const from = el("input", { type: "datetime-local", value: cur?.from || "" });
  const until = el("input", { type: "datetime-local", value: annUntil(cur || {}) || "" });
  const list = el("div", { class: "annlist" }, items.length ? items.sort((a, b) => (a.from || "").localeCompare(b.from || "")).map(x => {
    const st = annStatus(x);
    return el("div", { class: "annrow" + (x.id === editId ? " editing" : "") },
      el("span", { class: "annst " + st, text: st === "live" ? "Showing now" : st === "scheduled" ? "Scheduled" : "Ended" }),
      el("span", { class: "anntext", text: x.text }),
      el("span", { class: "annwhen", text: [x.from ? "from " + fmtWhen(x.from) : null, annUntil(x) ? "until " + fmtWhen(annUntil(x)) : "until removed"].filter(Boolean).join(" · ") }),
      el("span", { class: "annacts" },
        el("button", { class: "btn small", text: "Edit", onclick: () => { closeDialog(); setTimeout(() => openAnnouncement(x.id), 200); } }),
        el("button", { class: "btn small danger", text: "Remove", onclick: async () => { try { await saveAnnouncements(items.filter(y => y.id !== x.id)); closeDialog(); toast("Announcement removed", true); } catch (e) { fail(e); } } })));
  }) : el("p", { class: "empty", text: "No announcements yet." }));
  const post = async () => {
    const t = text.value.trim();
    if (!t) { msg.textContent = "Write a message first."; msg.hidden = false; return; }
    if (from.value && until.value && until.value <= from.value) { msg.textContent = "“Hide after” has to be later than “Show from”."; msg.hidden = false; return; }
    const item = { id: cur?.id || Math.random().toString(36).slice(2, 10), text: t, from: from.value || null, until: until.value || null };
    try {
      await saveAnnouncements(cur ? items.map(x => x.id === cur.id ? item : x) : [...items, item]);
      closeDialog();
      toast(annStatus(item) === "scheduled" ? `Announcement scheduled for ${fmtWhen(item.from)}` : "Announcement posted", true);
    } catch (e) { fail(e); }
  };
  openDialog(el("h2", { text: "Announcements" }), list,
    el("h3", { class: "annnew", text: cur ? "Edit announcement" : "New announcement" }),
    field("Message", text, "wide"),
    el("div", { class: "row2" }, field("Show from (optional)", from), field("Hide after (optional)", until)),
    el("p", { class: "muted", text: "Leave “Show from” empty to post it now, and “Hide after” empty to keep it up until you remove it. Several can be scheduled." }),
    msg,
    el("div", { class: "actions" },
      el("button", { class: "btn primary", text: cur ? "Save" : (from.value ? "Schedule" : "Post"), onclick: post }),
      el("button", { class: "btn", text: "Close", onclick: () => closeDialog() })));
  const pbtn = document.querySelector("dialog[open] .actions .btn.primary");
  if (!cur && pbtn) from.addEventListener("input", () => { pbtn.textContent = from.value && from.value > nowLocal() ? "Schedule" : "Post"; });
}

// ---------- subscribe in Google / Apple calendar ----------
function openSubscribe() {
  const https = new URL("calendar.ics", location.href).href.split("?")[0];
  const webcal = https.replace(/^https?:/, "webcal:");
  const copy = el("button", { class: "btn", text: "Copy link", onclick: async () => {
    try { await navigator.clipboard.writeText(https); copy.textContent = "Copied ✓"; } catch { prompt("Copy this link:", https); } } });
  openDialog(el("h2", { text: "Add to my calendar" }),
    el("p", { text: "Subscribe once and the YA calendar shows up inside your own calendar app. It updates by itself." }),
    el("div", { class: "subrow" }, el("b", { text: "iPhone, iPad or Mac" }), el("a", { class: "btn primary", href: webcal, text: "Subscribe" })),
    el("div", { class: "subrow" }, el("b", { text: "Google Calendar" }),
      el("a", { class: "btn primary", href: "https://calendar.google.com/calendar/r?cid=" + encodeURIComponent(webcal), target: "_blank", rel: "noopener", text: "Add to Google" })),
    el("p", { class: "muted", text: "On an Android phone, open the Google link in a browser (not the app), add it there, and it will sync to your phone. Google can take up to a day to pick up changes; Apple checks about every hour." }),
    el("div", { class: "subrow" }, el("b", { text: "Other apps (Outlook…)" }), copy),
    el("p", { class: "muted", text: "Paste the link into your app's \"Subscribe from web / Add calendar from URL\" option." }));
}

// ---------- misc ----------
let toastT;
// Every change ends with a toast; that is where its history entry is saved and Undo is offered.
function toast(m, noUndo) {
  const b = noUndo ? (batch = null) : closeBatch(m);
  let t = $(".toast"); if (!t) { t = el("div", { class: "toast" }); document.body.append(t); }
  t.replaceChildren(...[el("span", { text: b && off && store.waiting() ? m + " on this phone, sends later" : m }), b ? el("button", { class: "undo", text: "Undo", onclick: () => { t.classList.remove("on"); undoBatch(b, m); } }) : null].filter(Boolean));
  t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), b ? 7000 : 2600);
}
function setStatus(m) { const s = $("#status"); s.textContent = m || ""; s.hidden = !m; }

// ---------- "offline": what's waiting on this phone, and changes someone else made to the same event ----------
function offlineStatus(o) {
  const s = $("#status"), n = o.waiting, many = `${n} change${n === 1 ? "" : "s"}`;
  const t = o.problem ? o.problem
    : o.clashes.length ? `Someone else also changed ${o.clashes.length === 1 ? "an event" : o.clashes.length + " events"} you edited.`
    : n && o.signedOut ? `${many} saved on this phone. Sign in to send ${n === 1 ? "it" : "them"}.`
    : n && o.otherUser ? `${many} saved on this phone by another account. Sign in with it to send ${n === 1 ? "it" : "them"}.`
    : o.offline ? (n ? `You're offline. ${many} saved on this phone, to send when you're back online.` : "You're offline. Changes you make are saved on this phone and sent later.")
    : n ? `Sending ${many}…` : "";
  setStatus(t);
  if (!o.problem && o.clashes.length) s.append(" ", el("button", { class: "btn small", text: "Choose", onclick: () => openClash(o.clashes) }));
}
function openClash(list) {
  const x = list[0], theirs = x.clash.theirs, base = x.base || {};
  const lines = (to, gone) => el("ul", {}, (to ? histDiff(base, to) : [gone]).map(d => el("li", { text: d })));
  const pick = mine => () => { closeDialog(); store.resolve(x.id, mine); };
  openDialog(
    el("h2", { text: "Which version should stay?" }),
    el("p", { text: `${(x.data || theirs || base).title || "Event"} — ${fmtDateLong((x.data || theirs || base).date)}` }),
    el("p", {}, el("b", { text: "You changed" })), lines(x.data, "You deleted it"),
    el("p", {}, el("b", { text: "Someone else changed" })), lines(theirs, "They deleted it"),
    el("div", { class: "actions" },
      el("button", { class: "btn primary", onclick: pick(true), text: "Use mine" }),
      el("button", { class: "btn", onclick: pick(false), text: "Keep theirs" })));
}

function printMonth() {
  forceLight = true;
  try { buildPrint(); } finally { forceLight = false; }
}
// a month wholly before the change (December 2026 and earlier) is keyed with the old names
function monthName(group) { return nameOn(group, ymd(new Date(state.cursor.getFullYear(), state.cursor.getMonth() + 1, 0))); }
// the key under the printed month: what each color, dot and italic line means
function printKey() {
  const sw = c => el("i", { class: "pk-sw", style: `background:${colorsOf(c).bg};${colorsOf(c).bg.toLowerCase() === "#ffffff" ? "border:1px solid #c9ced9" : ""}` });
  return el("div", { class: "pkey" },
    el("b", { text: "Key" }),
    CATEGORIES.map(c => el("span", {}, sw(c), c.name)),
    el("span", { class: "pk-gap" }),
    el("span", {}, el("i", { class: "gdot salt" }), monthName("Salt")),
    el("span", {}, el("i", { class: "gdot light" }), monthName("Light")),
    el("span", {}, el("em", { text: "Italic" }), " = duty"));
}
function buildPrint() {
  // looks like the screen: header with logo, the colored month grid and the legend (no toolbar or filters)
  const c = state.cursor;
  const first = new Date(c.getFullYear(), c.getMonth(), 1), start = startOfWeek(first);
  const weeks = Math.ceil((first.getDay() + new Date(c.getFullYear(), c.getMonth() + 1, 0).getDate()) / 7);
  const grid = el("div", { class: "month pcolor" }, el("div", { class: "dowrow" }, DOW.map(d => el("div", { class: "dow", text: d }))));
  grid.style.setProperty("--ph", (6.4 / weeks).toFixed(2) + "in");
  for (let w = 0; w < weeks; w++) grid.append(weekRow(Array.from({ length: 7 }, (_, i) => addDays(start, w * 7 + i)), { month: c.getMonth(), limit: 0, still: true }));
  const filters = [state.group !== "all" ? monthName(state.group) : null, state.dutiesOnly ? "Duties only" : null,
    state.hiddenCats.size ? "Showing: " + CATEGORIES.filter(x => !state.hiddenCats.has(x.name)).map(x => x.name).join(", ") : null].filter(Boolean).join(" · ");
  $("#printArea").replaceChildren(
    el("header", { class: "topbar ptop" },
      el("div", { class: "brand" }, el("img", { class: "logo", src: "logo.svg", alt: "" }),
        el("div", {}, el("h1", { text: "LA Central Young Adult" }), el("span", { class: "sub", text: "Young Adult · Salt · Light" + (filters ? " · " + filters : "") }))),
      el("div", { class: "pmonth", text: `${MONTHS[c.getMonth()]} ${c.getFullYear()}` })),
    grid,
    printKey());
  printNow();
}
// print the Home tab for this Monday to Sunday: Bible reading, events, memory verses, Saturday duties and Sunday duties
function printWeek() {
  forceLight = true;
  let home;
  try { home = homeView(true); } finally { forceLight = false; }
  home.classList.add("phome");
  // a rough height of the events plus the longest verse: the fullest weeks print a little tighter, to stay on one sheet
  const tall = (q, chars, px) => [...home.querySelectorAll(q)].map(n => Math.ceil(n.textContent.length / chars) * px), sum = a => a.reduce((x, y) => x + y, 0);
  const full = sum(tall(".hn", 34, 17)) + home.querySelectorAll(".hev").length * 6 + home.querySelectorAll(".hday").length * 9
    + Math.max(0, ...tall(".mvmini.now .mverse p", 35, 22.5), ...tall(".mvmini:not(.now) .mverse p", 28, 19.5));
  if (full > 460) home.classList.add("tight");
  const days = homeDays(true), a = fmtDateShort(days[0]).split(", ")[1], b = fmtDateShort(days[6]).split(", ")[1];
  document.body.classList.add("print-week");
  addEventListener("afterprint", () => document.body.classList.remove("print-week"), { once: true });
  $("#printArea").replaceChildren(
    // the faint logo behind the sheet: a real image, so it prints even with "Background graphics" off
    el("img", { class: "pwm", src: "logo.svg", alt: "" }),
    el("header", { class: "topbar ptop" },
      el("div", { class: "brand" }, el("img", { class: "logo", src: "logo.svg", alt: "" }),
        el("div", {}, el("h1", { text: "LA Central Young Adult" }), el("span", { class: "sub", text: "This week" }))),
      el("div", { class: "pmonth", text: `${a} – ${b}, ${parse(days[6]).getFullYear()}` })),
    home);
  printNow();
}
function printNow() {
  const waiting = [...$("#printArea").querySelectorAll("img")].filter(i => !i.complete);
  // the printout is always light: switch the page to light while printing, then put the theme back
  const go = () => {
    const root = document.documentElement, was = root.dataset.theme;
    if (was === "dark") { root.dataset.theme = "light"; addEventListener("afterprint", () => { root.dataset.theme = was; }, { once: true }); }
    window.print();
  };
  waiting.length ? Promise.all(waiting.map(i => new Promise(done => { i.onload = i.onerror = done; }))).then(go) : go();
}

function shift(n) {
  const c = state.cursor;
  if (state.view === "month") { goMonth(addMonths(firstOf(c), n)); return; }
  state.cursor = state.view === "week" ? addDays(c, 7 * n) : new Date(c.getFullYear(), c.getMonth() + n, 1);
  render();
}

function goMonth(m) {
  m = firstOf(m);
  const dir = Math.sign(m - firstOf(state.cursor)), was = scrollY;
  const redraw = !scroller.first || m < scroller.first || m > scroller.last;
  if (redraw) { scroller.first = null; renderMonthScroll(m); }
  scrollToMonth(m);
  // glide into place: the whole way to a nearby month, or just the last stretch of a long jump
  const to = scrollY;
  let dist = redraw ? dir * 160 : to - was;
  if (Math.abs(dist) > innerHeight * 1.2) dist = Math.sign(dist) * 160;
  if (!dist || reduceMotion()) return;
  scrollTo(0, to - dist);
  quickScroll(to - scrollY, 200);
}

// month + year pickers in the toolbar
function showPeriod(d) {
  const pm = $("#pMonth"), py = $("#pYear"), y = d.getFullYear(), now = new Date().getFullYear();
  if (!pm.options.length) MONTHS.forEach((n, i) => pm.append(el("option", { value: i, text: n })));
  const lo = Math.min(now - 2, y), hi = Math.max(now + 3, y);
  if (py.dataset.range !== `${lo}-${hi}`) {
    py.replaceChildren(...Array.from({ length: hi - lo + 1 }, (_, i) => el("option", { value: lo + i, text: lo + i })));
    py.dataset.range = `${lo}-${hi}`;
  }
  pm.value = d.getMonth(); py.value = y;
  $("#pmLabel").textContent = MONTHS[d.getMonth()]; $("#pyLabel").textContent = y;
  const pick = (sel, v) => () => { sel.value = v; closePanels(); pickPeriod(); };
  $("#pmPanel").replaceChildren(...MONTHS.map((n, i) => el("button", { class: "popt" + (i === d.getMonth() ? " on" : ""), text: n.slice(0, 3), "aria-label": n, onclick: pick(pm, i) })));
  $("#pyPanel").replaceChildren(...[...py.options].map(o => el("button", { class: "popt" + (+o.value === y ? " on" : ""), text: o.value, onclick: pick(py, o.value) })));
}
function pickPeriod() {
  const d = new Date(+$("#pYear").value, +$("#pMonth").value, 1);
  if (state.view === "month") goMonth(d); else { state.cursor = d; render(); }
  document.activeElement?.blur?.();
}
$("#pMonth").onchange = pickPeriod;
$("#pYear").onchange = pickPeriod;

// ---------- light / dark ----------
// Follows the device setting until someone taps ☀/☾; picking the same as the device goes back to automatic.
const darkMQ = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const saved = localStorageGet("theme");
  const dark = saved ? saved === "dark" : darkMQ.matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#05213f" : "#0b3d6b");
  const b = $("#themeBtn");
  // Drawn icons, not ☀/☾ text: phone fonts set those glyphs off-center in the circle.
  b.innerHTML = dark
    ? '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>'
    : '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M20.5 14.6A8.5 8.5 0 0 1 9.4 3.5a8.5 8.5 0 1 0 11.1 11.1z"/></svg>';
  b.title = (dark ? "Switch to light mode" : "Switch to dark mode") + (saved ? "" : " (now following this device)");
}
$("#themeBtn").onclick = () => {
  const nowDark = document.documentElement.dataset.theme === "dark";
  const want = nowDark ? "light" : "dark";
  localStorageSet("theme", (want === "dark") === darkMQ.matches ? "" : want);
  applyTheme(); render();
};
darkMQ.addEventListener?.("change", () => { if (!localStorageGet("theme")) { applyTheme(); render(); } });
applyTheme();

// ---------- wire up ----------
$("#prev").onclick = () => shift(-1);
$("#next").onclick = () => shift(1);
$("#today").onclick = () => { if (state.view === "month") goMonth(new Date()); else { state.cursor = new Date(); render(); } };
$("#fab").onclick = () => {
  const c = state.cursor, now = new Date();
  openForm({ date: c.getFullYear() === now.getFullYear() && c.getMonth() === now.getMonth() ? todayStr() : ymd(new Date(c.getFullYear(), c.getMonth(), 1)) });
};
$("#printBtn").onclick = () => { closePanels(); state.view === "home" ? printWeek() : printMonth(); };
$("#subBtn").onclick = () => { closePanels(); openSubscribe(); };
// phones: Filters and Key live in the ⋯ menu, so the tabs fit on one row
const openFromMore = (btn, panel) => e => { e.stopPropagation(); hidePanel($("#morePanel")); $("#moreBtn").setAttribute("aria-expanded", "false"); setTimeout(() => { $(panel).classList.remove("closing"); $(panel).hidden = false; $(btn).setAttribute("aria-expanded", "true"); }, 160); };
$("#mFilterBtn").onclick = openFromMore("#filterBtn", "#filterPanel");
$("#mKeyBtn").onclick = openFromMore("#keyBtn", "#keyPanel");
$("#dutyToggle").onchange = e => { state.dutiesOnly = e.target.checked; render(); };
// Tabs slide sideways: the old view slides out, the new one slides in (straight across, never diagonal)
let switching = false;
// draw a tab and put the page where that tab opens
function showView(view) {
  state.view = view; localStorageSet("view", view); keepTab();
  if (view !== "month") for (const k in plansScroll) delete plansScroll[k]; // open Plans at today and Reading at the top again
  if (view === "month") { scroller.first = null; render(); if (!SMOOTH) renderMonthScroll(firstOf(state.cursor)); } // render() already draws it
  else { render(); scrollTo(0, 0); }
}
function switchView(view, fromPx = 0) {
  if (SMOOTH) return slideTo(view);
  const swap = () => showView(view);
  const m = $("#main");
  if (switching || !m.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return swap();
  switching = true;
  const order = { home: 0, reading: 1, month: 2, plans: 3 }, dx = order[view] > order[state.view] ? 1 : -1, ease = "cubic-bezier(.22,1,.36,1)";
  m.animate([{ transform: `translateX(${fromPx}px)`, opacity: fromPx ? Math.max(.35, 1 - Math.abs(fromPx) / innerWidth) : 1 }, { transform: `translateX(${-dx * 12}%)`, opacity: 0 }], { duration: fromPx ? 120 : 150, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" })
    .finished.then(() => {
      swap();
      const a = m.animate([{ transform: `translateX(${dx * 12}%)`, opacity: 0 }, { transform: "translateX(0)", opacity: 1 }], { duration: 260, easing: ease });
      m.getAnimations().forEach(x => { if (x !== a) x.cancel(); });
      return a.finished;
    })
    .catch(() => {}).finally(() => { switching = false; });
}
// ---------- "smooth": both pages move together, and the next one follows your finger ----------
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const tabsShown = () => [...document.querySelectorAll(".views [data-view]")].filter(b => getComputedStyle(b).display !== "none").map(b => b.dataset.view);
const viewOrder = v => ["home", "reading", "month", "plans"].indexOf(v);
const moveX = x => `translate3d(${x}px, 0, 0)`; // pages only ever move sideways
let settle = null; // finishes the slide that's still running, so a new tap or swipe never has to wait
const markTab = view => document.querySelectorAll("[data-view]").forEach(b => b.classList.toggle("on", b.dataset.view === view));
// a second page, laid over the real one, just below the header; the layer stays put and clips, only the page inside it moves
function peekLayer() {
  const inner = el("main", { class: "peek-inner" }), layer = el("div", { class: "peek", "aria-hidden": "true" }, inner);
  layer.style.top = $(".sticky-head").offsetHeight + "px";
  return { layer, inner };
}
function headHeight(view) { // the header is shorter on some tabs
  const c = document.documentElement.classList, month = c.contains("view-month"), plans = c.contains("view-plans");
  const set = (a, b) => { c.toggle("view-month", a); c.toggle("view-plans", b); };
  set(view === "month", view !== "month");
  const h = $(".sticky-head").offsetHeight;
  set(month, plans);
  return h;
}
// draw the neighbouring tab as it will look when it opens, without changing the page you're on
function makePeek(view) {
  const keep = { view: state.view, events: state.events, first: scroller.first, last: scroller.last };
  const month = firstOf(state.cursor), p = peekLayer();
  state.view = view;
  if (view === "month") { scroller.first = month; scroller.last = addMonths(month, 1); }
  if (view !== "month") for (const k in plansScroll) delete plansScroll[k];
  rebuild();
  const node = view === "home" ? homeView() : view === "plans" ? plansView() : view === "reading" ? readingView()
    : el("div", { class: "mscroll" }, monthBlock(month), monthBlock(addMonths(month, 1)));
  if (view === "month" && dotsOn()) {
    const ds = agendaDay || todayStr(), cell = node.querySelector(`.bg:not(.out)[data-date="${ds}"]`);
    if (cell) { cell.classList.add("sel"); cell.closest(".mblock").append(agendaBox(ds)); }
  }
  state.view = keep.view; state.events = keep.events; scroller.first = keep.first; scroller.last = keep.last;
  p.inner.append(node);
  $("#main").after(p.layer);
  const head = headHeight(view);
  let off = 0;
  if (view === "month") { const b = p.inner.querySelector(".mblock"); if (b) off = b.offsetTop - 6; }
  p.inner.style.marginTop = -Math.max(0, off) + "px";
  p.layer.style.top = head + "px"; // already at the height it lands on, so it only has to move across
  return { view, layer: p.layer, page: p.inner };
}
// glide each [node, from, to], then run done() once
function glide(moves, duration, done) {
  const anims = moves.map(([n, a, b]) => n.animate([{ transform: a }, { transform: b }], { duration, easing: "cubic-bezier(.22,.8,.3,1)", fill: "forwards" }));
  let over = false;
  const end = () => {
    if (over) return;
    over = true; settle = null; switching = false;
    anims.forEach(a => a.cancel()); moves.forEach(([n]) => { n.style.transform = ""; });
    done();
  };
  settle = end; switching = true;
  Promise.all(anims.map(a => a.finished)).then(end, () => {});
  setTimeout(end, duration + 150);
}
// a tap: keep the page you're leaving as it is, draw the new one once underneath, slide both
function slideTo(view) {
  if (settle) settle();
  if (view === state.view) return;
  const main = $("#main");
  if (!main.animate || reduceMotion()) return showView(view);
  const dir = viewOrder(view) > viewOrder(state.view) ? 1 : -1, w = innerWidth;
  const old = peekLayer(), y = main.getBoundingClientRect().top - parseFloat(old.layer.style.top);
  const scrolls = [...main.querySelectorAll(".pscroll")].map(n => [n, n.scrollTop]);
  old.inner.style.marginTop = y + "px";
  old.inner.append(...main.childNodes);
  main.after(old.layer);
  scrolls.forEach(([n, t]) => { n.scrollTop = t; });
  showView(view);
  glide([[old.inner, moveX(0), moveX(-dir * w)], [main, moveX(dir * w), moveX(0)]], 200, () => old.layer.remove());
}
function smoothSwipe() {
  const main = $("#main");
  document.addEventListener("touchstart", e => {
    const target = e.target, t = e.touches[0];
    if (e.touches.length !== 1 || dlg.open || document.body.classList.contains("dragging")) return;
    if (!main.contains(target) && !settle) return;
    if (t.clientX < 24 || t.clientX > innerWidth - 24 || t.clientY < $(".sticky-head").offsetHeight || target.closest?.("input, textarea, select, .ddpanel, .fab, dialog")) return;
    if (settle) settle();
    let x0 = t.clientX, y0 = t.clientY, dx = 0, mode = null, peek = null, trail = [[e.timeStamp, t.clientX]];
    const stop = () => { for (const [k, f] of handlers) target.removeEventListener(k, f); };
    const drop = () => { peek?.layer.remove(); peek = null; main.style.transform = ""; };
    const move = ev => {
      if (ev.touches.length !== 1 || document.body.classList.contains("dragging")) { drop(); stop(); return; }
      const p = ev.touches[0];
      if (mode === null) {
        const ax = Math.abs(p.clientX - x0), ay = Math.abs(p.clientY - y0);
        if (ax < 8 && ay < 8) return;
        if (ax <= ay * 1.2) { stop(); return; } // scrolling up or down
        mode = "x"; x0 = p.clientX;            // start from here, so the page doesn't jump
      }
      trail.push([ev.timeStamp, p.clientX]); if (trail.length > 8) trail.shift();
      const raw = p.clientX - x0, tabs = tabsShown(), next = tabs[tabs.indexOf(state.view) + (raw < 0 ? 1 : -1)];
      dx = next ? raw : raw * 0.25; // resist at the first and last tab
      if (reduceMotion()) return;
      if (peek && peek.view !== next) { peek.layer.remove(); peek = null; }
      if (next && raw && !peek) peek = makePeek(next);
      main.style.transform = moveX(dx);
      if (peek) peek.page.style.transform = moveX(dx + (raw < 0 ? innerWidth : -innerWidth));
    };
    const end = ev => {
      stop();
      if (mode !== "x") return;
      const now = ev.timeStamp, x = ev.changedTouches[0].clientX;
      const from = trail.find(([at]) => now - at < 100) || trail[trail.length - 1];
      const speed = now > from[0] ? (x - from[1]) / (now - from[0]) : 0; // px per ms, just before letting go
      const w = innerWidth, tabs = tabsShown(), next = tabs[tabs.indexOf(state.view) + (dx < 0 ? 1 : -1)];
      const flick = Math.abs(speed) > 0.3;
      const go = ev.type === "touchend" && !!next && Math.abs(dx) > 24 && (flick ? Math.sign(speed) === Math.sign(dx) : Math.abs(dx) > w * 0.35);
      if (reduceMotion()) { drop(); if (go) showView(next); return; }
      if (!peek) { drop(); return; }
      const P = peek, side = dx < 0 ? 1 : -1, here = moveX(dx), there = moveX(dx + side * w);
      if (go && P.view === next) {
        markTab(next);
        const time = Math.min(220, Math.max(110, (w - Math.abs(dx)) / Math.max(1.8, Math.abs(speed))));
        glide([[main, here, moveX(-side * w)], [P.page, there, moveX(0)]], time, () => { P.layer.remove(); showView(next); });
      } else {
        glide([[main, here, moveX(0)], [P.page, there, moveX(side * w)]], 170, () => P.layer.remove());
      }
    };
    const handlers = [["touchmove", move], ["touchend", end], ["touchcancel", end]];
    for (const [k, f] of handlers) target.addEventListener(k, f, { passive: true });
  }, { passive: true });
}
document.querySelectorAll("[data-view]").forEach(b => b.onclick = () => { if (SMOOTH || state.view !== b.dataset.view) switchView(b.dataset.view); });

// Swipe left / right on the page to move between tabs (touch screens). The page follows your finger;
// a short or mostly-vertical swipe snaps back. Edges are left alone so the phone's own back gesture still works.
(() => {
  if (SMOOTH) return smoothSwipe();
  const TABS = () => [...document.querySelectorAll(".views [data-view]")].filter(b => getComputedStyle(b).display !== "none").map(b => b.dataset.view);
  const m = $("#main");
  let sx = 0, sy = 0, st = 0, dx = 0, mode = null; // mode: null (deciding) | "x" (swiping) | "no"
  const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  m.addEventListener("touchstart", e => {
    if (e.touches.length !== 1 || switching || dlg.open || document.body.classList.contains("dragging")) { mode = "no"; return; }
    const t = e.touches[0];
    if (t.clientX < 24 || t.clientX > innerWidth - 24 || e.target.closest("input, textarea, select, .ddpanel")) { mode = "no"; return; }
    sx = t.clientX; sy = t.clientY; st = performance.now(); dx = 0; mode = null;
  }, { passive: true });
  m.addEventListener("touchmove", e => {
    if (mode === "no" || document.body.classList.contains("dragging")) { if (mode === "x") m.style.transform = ""; mode = "no"; return; }
    const t = e.touches[0], ddx = t.clientX - sx, ddy = t.clientY - sy;
    if (mode === null) { if (Math.abs(ddx) < 12 && Math.abs(ddy) < 12) return; mode = Math.abs(ddx) > Math.abs(ddy) * 1.3 ? "x" : "no"; if (mode === "no") return; }
    const tabs = TABS(), i = tabs.indexOf(state.view);
    const edge = (ddx > 0 && i === 0) || (ddx < 0 && i === tabs.length - 1);
    dx = edge ? ddx * 0.25 : ddx;                      // resist at the first and last tab
    if (!reduce()) { m.style.transform = `translateX(${dx}px)`; m.style.opacity = String(Math.max(.4, 1 - Math.abs(dx) / (innerWidth * 1.2))); }
  }, { passive: true });
  const end = () => {
    if (mode !== "x") { mode = null; return; }
    mode = null;
    const tabs = TABS(), i = tabs.indexOf(state.view), fast = Math.abs(dx) / Math.max(1, performance.now() - st) > 0.45;
    const target = (Math.abs(dx) > innerWidth * 0.22 || (fast && Math.abs(dx) > 40)) ? tabs[i + (dx < 0 ? 1 : -1)] : null;
    const from = dx;
    m.style.transform = ""; m.style.opacity = "";
    if (target) { switchView(target, reduce() ? 0 : from); return; }
    if (from && !reduce()) m.animate([{ transform: `translateX(${from}px)` }, { transform: "translateX(0)" }], { duration: 220, easing: "cubic-bezier(.22,1,.36,1)" });
  };
  m.addEventListener("touchend", end); m.addEventListener("touchcancel", end);
})();
// Two-finger sideways swipe on a trackpad (the desktop app and browsers): the pages follow your fingers, one tab per swipe.
(() => {
  const main = $("#main");
  let g = null;                  // the swipe being followed: { sum, next, peek }
  let used = false, quiet = 0;   // used: this swipe has done its job, and what's left is coasting
  let ax = 0, ay = 0;            // how sideways the movement has been lately
  let peak = 0, low = 0, way = 0; // the coasting swipe's speed, to tell a new push from the tail of the old one
  // something under the pointer that can still scroll sideways keeps the swipe
  const scrollsX = (n, dx) => {
    for (; n instanceof Element && n !== document.documentElement; n = n.parentElement) {
      const room = n.scrollWidth - n.clientWidth;
      if (room > 1 && /auto|scroll/.test(getComputedStyle(n).overflowX) && (dx < 0 ? n.scrollLeft > 0 : n.scrollLeft < room - 1)) return true;
    }
    return false;
  };
  const still = () => !SMOOTH || reduceMotion() || !main.animate; // no following: just change tabs
  const drop = () => { g?.peek?.layer.remove(); g = null; main.style.transform = ""; settle = null; };
  function follow() {
    const raw = -g.sum, w = innerWidth, tabs = tabsShown();
    g.next = tabs[tabs.indexOf(state.view) + (raw < 0 ? 1 : -1)];
    if (still()) return;
    if (g.peek && g.peek.view !== g.next) { g.peek.layer.remove(); g.peek = null; }
    if (g.next && raw && !g.peek) g.peek = makePeek(g.next);
    const x = Math.max(-w, Math.min(w, g.next ? raw : raw * 0.25)); // resist at the first and last tab
    main.style.transform = moveX(x);
    if (g.peek) g.peek.page.style.transform = moveX(x + (raw < 0 ? w : -w));
    settle = () => { drop(); used = true; }; // a tap or a touch takes over
  }
  // let go: finish the move to the next tab, or slide back
  function release(go) {
    const { sum, next, peek } = g, w = innerWidth, side = sum > 0 ? 1 : -1;
    const x = Math.max(-w, Math.min(w, next ? -sum : -sum * 0.25));
    g = null; used = true; settle = null;
    if (still()) { if (go) switchView(next); return; }
    if (go && peek) {
      markTab(next);
      glide([[main, moveX(x), moveX(-side * w)], [peek.page, moveX(x + side * w), moveX(0)]], 180, () => { peek.layer.remove(); showView(next); });
    } else {
      const moves = [[main, moveX(x), moveX(0)]];
      if (peek) moves.push([peek.page, moveX(x + side * w), moveX(side * w)]);
      glide(moves, 160, () => peek?.layer.remove());
    }
  }
  function ended() {
    if (g) release(!!g.next && Math.abs(g.sum) > 50);
    used = false; ax = ay = peak = low = 0;
  }
  addEventListener("wheel", e => {
    if (e.ctrlKey || e.shiftKey) return; // zooming
    const unit = e.deltaMode === 1 ? 16 : 1, dx = e.deltaX * unit, dy = e.deltaY * unit, size = Math.abs(dx);
    const sideways = size > Math.abs(dy) * 1.2;
    if (!g) {
      if (sideways && (dlg.open || document.body.classList.contains("dragging") || e.target.closest?.("input, textarea, select, .ddpanel, dialog") || scrollsX(e.target, dx))) return;
      ax = ax * 0.6 + dx; ay = ay * 0.6 + Math.abs(dy);
      if (!sideways) { clearTimeout(quiet); quiet = setTimeout(ended, 100); return; } // scrolling up and down
    }
    e.preventDefault(); // so the same swipe doesn't also go back or forward a page
    clearTimeout(quiet);
    quiet = setTimeout(ended, 100); // the fingers, and the coasting, have stopped
    if (used) {
      const again = (Math.sign(dx) !== way && size > 6) || (low < peak * 0.35 && size > low * 3 + 8);
      if (!again) { if (size > peak) peak = low = size; else low = Math.min(low, size); return; }
      used = false; peak = low = 0; ax = dx; ay = Math.abs(dy);
    }
    if (size > peak) peak = low = size; else low = Math.min(low, size);
    if (g) g.sum += dx;
    else {
      if (Math.abs(ax) < 6 || Math.abs(ax) < ay * 1.5) return; // not clearly sideways yet
      if (settle) settle();
      used = false; // (settle may have been the last swipe's own slide)
      g = { sum: ax, next: null, peek: null };
    }
    way = Math.sign(g.sum);
    follow();
    const far = Math.abs(g.sum) >= Math.min(120, innerWidth * 0.18), flick = size > 40 && Math.abs(g.sum) > 60;
    if (g.next && (far || flick)) release(true);
  }, { passive: false });
})();
document.querySelectorAll("[data-group]").forEach(b => b.onclick = () => { state.group = b.dataset.group; localStorageSet("group", state.group); render(); });
document.addEventListener("keydown", e => {
  if (dlg.open || /input|textarea|select/i.test(e.target.tagName)) return;
  if (state.view !== "month") return; // these keys move the month
  if (e.key === "ArrowLeft") shift(-1); else if (e.key === "ArrowRight") shift(1); else if (e.key === "t") $("#today").click();
});
let lastMobile = mobile();
addEventListener("resize", () => { if (mobile() !== lastMobile) { lastMobile = mobile(); render(); } });
// "smooth": keep the last calendar on this device, so it shows at once while the live one loads
const CACHE_KEY = "yacal.cache.v1";
let cacheTimer = 0;
function saveCache() {
  if (!SMOOTH || DEMO) return;
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(() => {
    if (!state.live) return; // only save once the live events have arrived
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ own: off ? store.serverEvents() : state.ownEvents, church: state.churchEvents, updated: state.churchUpdated, reading: readingPlan, cleaning: sundayCleaning, translation: satTranslation, verses: memoryVerses })); } catch {}
  }, 800);
}
function showCache() {
  let c = null;
  try { c = JSON.parse(localStorage.getItem(CACHE_KEY)); } catch {}
  if (!c || !Array.isArray(c.own) || !Array.isArray(c.church)) return false;
  Object.assign(state, { ownEvents: c.own, churchEvents: c.church.map(newNames), churchUpdated: c.updated, loaded: true, stale: true });
  readingPlan ||= c.reading; sundayCleaning ||= c.cleaning; satTranslation ||= c.translation; memoryVerses ||= c.verses;
  return true;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function loadChurch() {
  fetch("church-events.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null).then(j => {
    if (!j) return;
    j.events = (j.events || []).map(newNames);
    const unchanged = SMOOTH && state.churchUpdated === j.updated && same(state.churchEvents, j.events || []);
    state.churchEvents = j.events || []; state.churchUpdated = j.updated; saveCache(); if (!unchanged) render();
  }).catch(() => {});
}

(async function start() {
  if (OFFLINE) { try { off = await import("./offline.js?v=1798800000"); off.registerWorker(); } catch {} }
  const cached = SMOOTH && !DEMO && showCache();
  const lastServer = cached ? state.ownEvents : []; // what the server had last time, without changes still waiting on this phone
  state.ownEvents = (off ? off.overlay(state.ownEvents) : state.ownEvents).map(newNames);
  render();
  if (cached) loadChurch(); // with a remembered copy on screen, don't wait for the sign-in code first
  try {
    store = DEMO ? demoStore() : await firebaseStore();
    if (off) store = off.offlineStore(store, { cached: lastServer, onChange: offlineStatus });
    store = instrument(store);
    storeReady();
    if (DEMO) setStatus("Demo mode — sample events, nothing is saved.");
  } catch (e) {
    setStatus("Couldn't connect to the calendar. Check your connection and reload.");
    return;
  }
  let aiFor = null, aiUnsub = null;
  store.onAuth(u => {
    state.user = u;
    progressAuth(u);
    if (!isOwner() && dlg.open && dlg.querySelector(".mlist")) closeDialog();
    const who = u && isEditorRole() ? u.email : null;
    if (who !== aiFor) {
      aiFor = who; if (aiUnsub) { aiUnsub(); aiUnsub = null; } state.ai = null;
      if (who) aiUnsub = store.subscribeAi(d => { state.ai = d; });
    }
    render();
  });
  if (!cached) loadChurch();
  store.subscribeAnnouncement(a => { state.announcement = a; renderAnnouncement(); });
  let landed = cached; // the remembered copy is already in place, so don't move the page again
  let slow = null;
  store.subscribe((evs, fromCache) => {
    evs = evs.map(newNames);
    if (SMOOTH && fromCache && state.stale && !off) return; // keep showing the remembered copy until the server answers
    const unchanged = SMOOTH && state.loaded && same(state.ownEvents, evs), wasStale = state.stale;
    state.ownEvents = evs; state.loaded = true; state.stale = !!fromCache; if (!fromCache) state.live = true; saveCache();
    if (!off) setStatus(DEMO ? "Demo mode — sample events, nothing is saved." : "");
    if (!off && fromCache) slow ||= setTimeout(() => { if (state.stale) setStatus("Showing the last saved copy. Editing is off until the calendar can be reached."); }, 8000);
    if (unchanged && !(wasStale && isEditorRole())) return;
    render();
    if (!landed) { landed = true; if (state.view === "plans" || state.view === "home") render(); } },
    e => setStatus((state.loaded ? "Showing the last saved copy. Couldn't check for changes (" : "Couldn't load events (") + (e.code || e.message) + "). Reload to try again."));
})();
