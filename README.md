# LA Central Young Adult

Shared calendar for LA Central Church YA, Salt and Light. Anyone with the link can view it. Editors sign in with Google to add and change events.

- Live site: https://lacc-ya.github.io/
- Demo with sample data (nothing saved): add `?demo` to the URL
- Data: Firebase project `lacc-ya-calendar` (Firestore `events` collection; editor list in `config/editors`)
- Security rules: `firestore.rules`. Paste them into Firebase console → Firestore → Rules → Publish.
- `vendor/firebase.js` is the Firebase JS SDK 13.4.0, bundled with esbuild.
- Church schedule: `church-events.json`, built from the church's calendar.online feed by `scripts/sync-church.mjs`. A GitHub Action (`.github/workflows/sync-church.yml`) refreshes it every morning (only events between FROM and TO at the top of the script — currently all of 2026); run it any time from the Actions tab → "Sync church calendar" → Run workflow. Editors can edit, move or delete church events; those changes are saved as overrides (replaces: <church id>) so the daily sync never undoes them.
- Subscribe link: `calendar.ics` (rebuilt hourly by `.github/workflows/feeds.yml` / `scripts/build-feeds.mjs`).
- Backups: `backups/latest.json` plus one dated copy per day for 90 days (same workflow).
- Type it in: on the New event form, editors can type an event in plain words and Gemini fills in the form for them to check and save. `ai.js` talks to the Gemini API (free tier, model `gemini-3.5-flash-lite` by default). The key lives in Firestore `config/ai` (editors can read it, only the owner can change it), set from ☰ Menu → AI key. It is never in this public repo, because Google turns off Gemini keys it finds on GitHub. With `?demo`, the key `demo` gives a pretend answer for testing.
- The header and toolbar are solid, so events never show through them.
- Change history: Firestore `history` collection (editors only); Undo appears in the message after each change.
- Android app: a small APK that opens the site at `?try=offline`. `.well-known/assetlinks.json` lets it open full screen.
- Bible reading (the Upcoming, Reading and Info tabs and the day view): `reading-plan.json`, one entry per date, one reading per line. 2027 is copied by hand from the "2027 M'Cheyne Bible Reading Plan" sheet (2027 YA Staff > Reading Chart); edits in the sheet don't reach the site until this file is updated.
- Reading checkmarks: kept in each person's own browser (`localStorage`, key `yacal.readDone`), by date and passage, and nothing is sent to the server unless they turn on saving to their account. Changing a day's passage in the file leaves that reading unmarked.
- Saved progress (optional): "Sign in to save progress" on the Reading tab uses Google sign-in and keeps one record per person in Firestore `progress/<uid>` (name, checkmarks, last check-off). The device's checkmarks are added to the account at first sign-in, then sync across devices and keep working offline (`progress.js`). Each person can read, write and delete only their own record; only the owner can list them ("Members' progress" on the Reading tab). `firestore.rules` enforces this and gives no calendar access.
- The sign-in button is off until `reading-signin.json` is `{ "on": true }`. Publish `firestore.rules` first. `?try=progress` shows the button early for testing.
- Reading tab: what's next, missed days and progress through the 2027 plan, worked out on the device from those checkmarks and `reading-plan.json`. It replaced the List tab; old List links open Month.
- Saturday duties (Upcoming and Info tabs): the cooking and cleaning teams are the calendar's own "Cooking - ..." and "Cleaning - ..." items on that Saturday, so changing one on the calendar changes the card. The translator comes from `saturday-translation.json`, copied by hand from the 2027 YA Master sheet's Schedule tab (Sat Translator column), with S. or B. added in front of each name like the dish duties. Edits in the sheet don't reach the site until this file is updated; the same goes for `sunday-cleaning.json`. Its `dishes` list only names the Sundays without dish duty (retreats, Outdoor Fellowship); the names come from the calendar's own Dish items.
- Memory verses (Upcoming and Info tabs): `memory-verses.json`, copied by hand from the "Bible Memory Verses - KRV NKJV RV1960" sheet, by week.
- Offline viewing and editing: only on with `?try=offline`, so the normal site is unchanged. `sw.js` keeps the page on the device, `offline.js` holds changes made offline and sends them later (it asks when someone else changed the same event), and `vendor/firebase-offline.js` is the same Firebase SDK 13.4.0 with transactions added. When the `?v=` number is bumped, bump it on `offline.js` in `app.js` too.
