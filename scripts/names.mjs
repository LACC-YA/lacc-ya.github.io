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
export const newNames = ev => !ev ? ev : { ...ev, title: groupText(ev.title, namesOn(ev.date)),
  ...(ev.who ? { who: groupText(ev.who, namesOn(ev.date)) } : {}),
  ...(Array.isArray(ev.groups) ? { groups: ev.groups.map(g => NEW_NAME[String(g).toLowerCase()] || g) } : {}) };
