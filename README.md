# LACC YA Calendar

Shared calendar for LA Central Church YA, Faith and Love. Anyone with the link can view it. Editors sign in with Google to add and change events.

- Live site: https://noah72496.github.io/LACC-YA-Calendar/
- Demo with sample data (nothing saved): add `?demo` to the URL
- Data: Firebase project `lacc-ya-calendar` (Firestore `events` collection; editor list in `config/editors`)
- Security rules: `firestore.rules`. Paste them into Firebase console → Firestore → Rules → Publish.
- `vendor/firebase.js` is the Firebase JS SDK 13.4.0, bundled with esbuild.
