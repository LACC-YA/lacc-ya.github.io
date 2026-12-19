// "Type it in" for the add-event form: sends one sentence to Gemini and gets back the form's fields.
// The key lives in Firestore config/ai (editors can read it, only Noah can change it), never in this repo.

export const AI_MODELS = [
  ["gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite (fastest, free)"],
  ["gemini-3.8-flash", "Gemini 3.8 Flash (smarter, free)"]
];
export const AI_DEFAULT_MODEL = AI_MODELS[0][0];
const TZ = "America/Los_Angeles";
const DOWS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = n => String(n).padStart(2, "0");
const ymdUTC = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parseUTC = s => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const plusDays = (s, n) => { const d = parseUTC(s); d.setUTCDate(d.getUTCDate() + n); return ymdUTC(d); };
const dowOf = s => DOWS[parseUTC(s).getUTCDay()];

// today's date in Los Angeles, whatever time zone the phone or laptop is set to
export function laToday(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(now).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const S = { type: "STRING", nullable: true };
const SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING", description: "Short event title, e.g. 'Saturday Fellowship' or 'Cooking – Faith (B)'" },
    kind: { type: "STRING", enum: ["event", "duty"] },
    category: { type: "STRING", enum: ["Bible Seminar", "Church", "Young Adults", "Details", "STAFF"] },
    groups: { type: "ARRAY", items: { type: "STRING", enum: ["YA", "YAG", "CM", "Church", "Faith", "Love"] } },
    date: { type: "STRING", description: "YYYY-MM-DD" },
    endDate: { ...S, description: "YYYY-MM-DD, only for events that run over several days" },
    allDay: { type: "BOOLEAN" },
    start: { ...S, description: "24-hour HH:MM" },
    end: { ...S, description: "24-hour HH:MM" },
    who: { ...S, description: "People doing a duty, as written, e.g. 'B.Noah, B.Daniel'" },
    location: S,
    notes: S,
    repeat: { type: "STRING", enum: ["none", "d1", "w1", "w2", "w3", "w4", "m1", "mw", "y1"] },
    repeatUntil: { ...S, description: "YYYY-MM-DD last date of the repeat, if said" },
    unsure: { ...S, description: "One short sentence on anything you had to guess, or null" }
  },
  required: ["title", "kind", "category", "groups", "date", "allDay", "repeat"],
  propertyOrdering: ["title", "kind", "category", "groups", "date", "endDate", "allDay", "start", "end", "who", "location", "notes", "repeat", "repeatUntil", "unsure"]
};

export function buildPrompt(text, { today = laToday(), formDate = null } = {}) {
  const days = Array.from({ length: 21 }, (_, i) => { const d = plusDays(today, i); return `${dowOf(d)} ${d}${i === 0 ? " (today)" : ""}`; });
  const system = [
    "You fill in the 'New event' form of the LA Central Church young adult (YA) calendar from one line an editor types.",
    "Return only the JSON object described by the schema. Never invent facts that were not typed.",
    `Today is ${dowOf(today)} ${today} in Los Angeles. Weeks run Sunday to Saturday. The next three weeks:`,
    days.join("; ") + ".",
    "Dates: a bare weekday or 'this <weekday>' means the next one on or after today. 'Next <weekday>' means that weekday in next week (the Sunday-to-Saturday week after this one); mention it in 'unsure'.",
    "A date with no year means the next time that date comes (this year, or next year if it has passed). 'Tomorrow', 'in 2 weeks' etc. count from today.",
    formDate ? `If no date is typed, use ${formDate} (the day the editor picked).` : "If no date is typed, use today and say so in 'unsure'.",
    "Times: 24-hour HH:MM. '7' or '7pm' for an evening event means 19:00; morning words (am, morning, breakfast) mean AM. If only a start time is given, leave end null. No time at all means allDay true with start and end null.",
    "Multi-day events (retreats, trips) set endDate to the last day and allDay true unless times are given.",
    "Groups (use these codes): YA = All YA, everyone; YAG = the YA group (young adults, not college); CM = College Ministry; Church = church-wide; Faith and Love = the two Saturday fellowship groups. When the text says just 'YA' it means YAG unless it says all or everyone. Use the groups named (several are allowed, e.g. Faith and Love, or YAG and CM); otherwise ['YA'].",
    "Kinds: a duty is a job assigned to people (cooking, cleaning, setup, driving, praise team, MC, etc.); everything else is an event.",
    "Duty titles look like 'Cooking – Faith (B)': the job, the group, and (B) for brothers or (S) for sisters when the names start with B. or S. Put the names in 'who' exactly as typed, comma-separated.",
    "Categories: 'Details' for duties and small notes; 'Church' for church-wide services and events (Sunday service, Wednesday service, church conference); 'Bible Seminar' for Bible seminars and their sessions; 'STAFF' for staff or leaders' meetings; 'Young Adults' for other YA events such as fellowship, outings, retreats and Bible study.",
    "Repeat codes: none, d1 every day, w1 every week, w2 every 2 weeks, w3 every 3 weeks, w4 every 4 weeks, m1 every month on the same date, mw every month on the same weekday (e.g. 'first Saturday of every month'), y1 every year. Default none.",
    "Location: the place as typed ('church', 'Griffith Park'). Notes: any other useful detail that has no field, else null.",
    "Title: short and in Title Case, without the date, time, place or group words that already have fields (except in duty titles).",
    "If something is ambiguous, pick the most likely reading and say what you guessed in 'unsure' in under 15 words; otherwise unsure is null."
  ].join("\n");
  return {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: String(text).slice(0, 600) }] }],
    generationConfig: { responseMimeType: "application/json", responseSchema: SCHEMA, temperature: 0 }
  };
}

const CATS = ["Bible Seminar", "Church", "Young Adults", "Details", "STAFF"];
const REPS = ["none", "d1", "w1", "w2", "w3", "w4", "m1", "mw", "y1"];
const str = (v, max) => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
const time = v => { if (typeof v !== "string") return null; const m = v.trim().match(/^(\d{1,2}):(\d{2})/); if (!m) return null; const t = `${pad(+m[1])}:${m[2]}`; return TIME_RE.test(t) ? t : null; };
const date = v => typeof v === "string" && DATE_RE.test(v.trim()) && !isNaN(parseUTC(v.trim())) && ymdUTC(parseUTC(v.trim())) === v.trim() ? v.trim() : null;

// turn the model's JSON into safe form values (anything odd is dropped, not guessed)
export function cleanFields(o) {
  if (!o || typeof o !== "object") throw aiError("bad_reply");
  const out = {
    title: str(o.title, 200),
    kind: o.kind === "duty" ? "duty" : "event",
    category: CATS.includes(o.category) ? o.category : null,
    groups: Array.isArray(o.groups) ? [...new Set(o.groups.filter(g => ["YA", "YAG", "CM", "Church", "Faith", "Love"].includes(g)))] : [],
    date: date(o.date),
    endDate: date(o.endDate),
    start: time(o.start), end: time(o.end),
    who: str(o.who, 300), location: str(o.location, 200), notes: str(o.notes, 2000),
    repeat: REPS.includes(o.repeat) ? o.repeat : "none",
    repeatUntil: date(o.repeatUntil),
    unsure: str(o.unsure, 200)
  };
  if (!out.groups.length) out.groups = ["YA"];
  out.allDay = o.allDay === true || !out.start;
  if (out.allDay) { out.start = null; out.end = null; }
  if (out.end && out.start && out.end <= out.start) out.end = null;
  if (out.endDate && (!out.date || out.endDate <= out.date)) out.endDate = null;
  if (out.repeatUntil && (!out.date || out.repeatUntil < out.date)) out.repeatUntil = null;
  if (out.repeat === "none") out.repeatUntil = null;
  if (!out.title && !out.date) throw aiError("empty");
  return out;
}

export function readReply(json) {
  const c = json?.candidates?.[0];
  if (!c) throw aiError(json?.promptFeedback?.blockReason ? "blocked" : "bad_reply");
  const text = (c.content?.parts || []).filter(p => !p.thought && typeof p.text === "string").map(p => p.text).join("");
  if (!text) throw aiError(c.finishReason === "SAFETY" ? "blocked" : "bad_reply");
  let obj;
  try { obj = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { throw aiError("bad_reply"); }
  return cleanFields(obj);
}

// tidy a pasted key: drop spaces, line breaks and invisible characters anywhere, wrapping quotes,
// and a leading label like GEMINI_API_KEY= or key=. Gemini's own answer is the real check.
export function cleanKey(v) {
  let k = String(v || "").replace(/[\s\u200B-\u200D\u2060\uFEFF]+/g, "");
  k = k.replace(/^(?:export)?(?:[A-Z_]*API_KEY|key|x-goog-api-key)[:=]/i, "");
  k = k.replace(/^["'`]+|["'`]+$/g, "");
  return k;
}
// only rules out what can't be sent as a key at all (header-safe characters, sane length)
export const keyLooksOk = k => /^[\x21-\x7e]{10,400}$/.test(k);

function aiError(code, detail) { const e = new Error(code); e.aiCode = code; e.detail = detail; return e; }

export async function askGemini({ key, model = AI_DEFAULT_MODEL, text, formDate, fetchImpl = fetch, timeoutMs = 20000 }) {
  key = cleanKey(key);
  if (!key) throw aiError("no_key");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(buildPrompt(text, { formDate }))
    });
  } catch (e) {
    throw aiError(e.name === "AbortError" ? "timeout" : "network");
  } finally { clearTimeout(timer); }
  let json = null;
  try { json = await res.json(); } catch {}
  if (!res.ok) {
    const msg = json?.error?.message || "";
    const reason = (json?.error?.details || []).map(d => d.reason).find(Boolean) || "";
    if (res.status === 429) throw aiError("rate_limit", msg);
    if (/leaked/i.test(msg)) throw aiError("leaked_key", msg);
    if (/API_KEY_INVALID|API key not valid|expired/i.test(reason + " " + msg)) throw aiError("bad_key", msg);
    if (/referer|referrer|blocked/i.test(reason + " " + msg)) throw aiError("referrer", msg);
    if (res.status === 404) throw aiError("no_model", msg);
    if (res.status === 403) throw aiError("forbidden", msg);
    if (res.status >= 500) throw aiError("busy", msg);
    throw aiError("http", `${res.status} ${msg}`.trim());
  }
  return readReply(json);
}

// plain words for each problem; the manual form always still works
export function aiMessage(e, owner) {
  const fix = owner ? " You can check it under Menu → AI key." : " Ask Noah to check the AI key.";
  return ({
    no_key: "Type-it-in isn't set up yet." + fix,
    bad_key: "Gemini didn't accept the AI key." + (owner && e?.detail ? ` Google said: ${e.detail}` : "") + fix,
    leaked_key: "Google turned this AI key off because it was seen in public. Make a new one in Google AI Studio." + (owner ? " Then paste it under Menu → AI key." : ""),
    referrer: "Gemini only allows this key from certain web addresses, and this page isn't one of them." + fix,
    forbidden: "Gemini refused the request." + (owner && e?.detail ? ` Google said: ${e.detail}` : "") + fix,
    no_model: "That Gemini model isn't available." + (owner ? " Pick the other one under Menu → AI key." : " Ask Noah to check the AI key."),
    rate_limit: "The free Gemini limit is used up for the moment. Try again in a minute, or fill in the form yourself.",
    busy: "Gemini is busy right now. Try again in a moment, or fill in the form yourself.",
    timeout: "Gemini took too long to answer. Try again, or fill in the form yourself.",
    network: "Couldn't reach Gemini. Check your connection and try again.",
    blocked: "Gemini wouldn't read that line. Try wording it differently.",
    empty: "Gemini couldn't find an event in that. Try adding what it is and the day.",
    bad_reply: "Gemini's answer didn't make sense. Try again or reword it."
  })[e?.aiCode] || "Something went wrong asking Gemini" + (e?.detail ? ` (${e.detail})` : "") + ". You can still fill in the form yourself.";
}
