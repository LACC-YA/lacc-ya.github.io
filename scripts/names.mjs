// The Faith and Love groups became Salt and Light (Dec 2026). Events saved with the old names are read with the new ones.
// Keep this in step with the copies in app.js, scripts/names.mjs and bot/yacal.mjs.
const NEW_NAME = { faith: "Salt", love: "Light" };
const newGroupText = s => typeof s !== "string" ? s : s
  .replace(/^((?:sun(?:day)?\s*)?(?:cook|clean)ing\s*[-–:]\s*(?:all\s+)?)(faith|love)\b/i, (m, a, g) => a + NEW_NAME[g.toLowerCase()])
  .replace(/\b(faith|love)(?=\s+(?:group|brothers|sisters)\b|\s*\((?:b|s|all)\))/gi, m => NEW_NAME[m.toLowerCase()])
  .replace(/^(\s*(?:all\s+)?)(faith|love)(\s*(?:all\s*)?)$/i, (m, a, g, z) => a + NEW_NAME[g.toLowerCase()] + z);
export const newNames = ev => !ev ? ev : { ...ev, title: newGroupText(ev.title),
  ...(ev.who ? { who: newGroupText(ev.who) } : {}),
  ...(Array.isArray(ev.groups) ? { groups: ev.groups.map(g => NEW_NAME[String(g).toLowerCase()] || g) } : {}) };
