# LA Central Young Adult Calendar

Shared calendar for LA Central Church YA, Faith and Love. Anyone with the link can view it. Editors sign in with Google to add and change events.

- Live site: https://lacc-ya.github.io/
- Demo with sample data (nothing saved): add `?demo` to the URL
- Data: Firebase project `lacc-ya-calendar` (Firestore `events` collection; editor list in `config/editors`)
- Security rules: `firestore.rules`. Paste them into Firebase console → Firestore → Rules → Publish.
- `vendor/firebase.js` is the Firebase JS SDK 13.4.0, bundled with esbuild.
- Church schedule: `church-events.json`, built from the church's calendar.online feed by `scripts/sync-church.mjs`. A GitHub Action (`.github/workflows/sync-church.yml`) refreshes it every morning (only events between FROM and TO at the top of the script — currently all of 2026); run it any time from the Actions tab → "Sync church calendar" → Run workflow. Editors can edit, move or delete church events; those changes are saved as overrides (replaces: <church id>) so the daily sync never undoes them.
- 2027 duties and Saturday events: `master-events.json`, built from the "2027 YA Master" sheet (Schedule + Staff & Roles tabs) by `scripts/sync-master.mjs`. To make it sync by itself, publish those two tabs to the web as CSV and save the links as repo variables MASTER_SCHEDULE_CSV and MASTER_ROLES_CSV.
- Subscribe link: `calendar.ics` (rebuilt hourly by `.github/workflows/feeds.yml` / `scripts/build-feeds.mjs`).
- Backups: `backups/latest.json` plus one dated copy per day for 90 days (same workflow).
- Change history: Firestore `history` collection (editors only); Undo appears in the message after each change.
