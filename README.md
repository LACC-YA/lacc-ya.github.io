# LA Central Young Adult Calendar

Shared calendar for LA Central Church YA, Faith and Love. Anyone with the link can view it. Editors sign in with Google to add and change events.

- Live site: https://lacc-ya.github.io/
- Demo with sample data (nothing saved): add `?demo` to the URL
- Data: Firebase project `lacc-ya-calendar` (Firestore `events` collection; editor list in `config/editors`)
- Security rules: `firestore.rules`. Paste them into Firebase console → Firestore → Rules → Publish.
- `vendor/firebase.js` is the Firebase JS SDK 13.4.0, bundled with esbuild.
- Church schedule: `church-events.json`, built from the church's calendar.online feed by `scripts/sync-church.mjs`. A GitHub Action (`.github/workflows/sync-church.yml`) refreshes it every morning (only events between FROM and TO at the top of the script — currently all of 2026); run it any time from the Actions tab → "Sync church calendar" → Run workflow. Editors can edit, move or delete church events; those changes are saved as overrides (replaces: <church id>) so the daily sync never undoes them.
- Subscribe link: `calendar.ics` (rebuilt hourly by `.github/workflows/feeds.yml` / `scripts/build-feeds.mjs`).
- Backups: `backups/latest.json` plus one dated copy per day for 90 days (same workflow).
- Type it in: on the New event form, editors can type an event in plain words and Gemini fills in the form for them to check and save. `ai.js` talks to the Gemini API (free tier, model `gemini-3.5-flash-lite` by default). The key lives in Firestore `config/ai` (editors can read it, only the owner can change it), set from ☰ Menu → AI key. It is never in this public repo, because Google turns off Gemini keys it finds on GitHub. With `?demo`, the key `demo` gives a pretend answer for testing.
- Previews: `?try=solidbar` or `?try=solidpills` shows a solid toolbar, or solid toolbar buttons only.
- Change history: Firestore `history` collection (editors only); Undo appears in the message after each change.
