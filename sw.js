// Keeps a copy of the page on the phone so the app opens with no connection. Registered only by offline.js (?try=offline).
// With a connection the newest page always wins; the copy is used when the network is missing or very slow.
const CACHE = "yacal-page-v1";
const PAGE = new URL("./", self.registration.scope).href;
const EXTRA = ["vendor/firebase-offline.js", "icon-192.png", "manifest.webmanifest?v=5"];
const SLOW = 3000;
let slowUntil = 0;

// "?t=123" only means "don't use an old copy", so it's left out of the name a file is kept under
const keyOf = url => { const u = new URL(url); u.searchParams.delete("t"); u.hash = ""; return u.href; };
const filesIn = text => [...text.matchAll(/["'(](?:\.\/)?([\w\-/]+\.(?:js|css|json|svg|png|webp|woff2|webmanifest)(?:\?v=\w+)?)(?=["')?])/g)].map(m => new URL(m[1], PAGE).href);

// Store everything a new page needs first and the page itself last, so a half-finished update is never used.
async function keepPage(res) {
  const cache = await caches.open(CACHE), html = await res.clone().text();
  const old = await cache.match(PAGE);
  if (old && await old.text() === html) return;
  const seen = new Set(), queue = [...filesIn(html), ...EXTRA.map(f => new URL(f, PAGE).href)];
  while (queue.length) {
    const url = queue.pop(); if (seen.has(url)) continue; seen.add(url);
    let r = url.includes("?v=") ? await cache.match(url) : null;
    if (!r) {
      r = await fetch(url, { cache: "no-cache" });
      if (!r.ok) { if (/\.(js|css)(\?|$)/.test(url)) throw new Error("missing " + url); continue; }
      await cache.put(keyOf(url), r.clone());
    }
    if (/\.(js|css)(\?|$)/.test(url) && !url.includes("/vendor/")) queue.push(...filesIn(await r.text()));
  }
  await cache.put(PAGE, res.clone());
  for (const k of await cache.keys()) if (k.url.includes("?v=") && !seen.has(k.url)) await cache.delete(k); // earlier versions
}

self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(fetch(PAGE, { cache: "no-cache" }).then(r => { if (!r.ok) throw new Error("page " + r.status); return keepPage(r); })); });
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (req.mode === "navigate") {
    if (url.pathname !== new URL(PAGE).pathname && !url.pathname.endsWith("/index.html")) return;
    e.respondWith(answer(e, PAGE, r => keepPage(r))); return;
  }
  const key = keyOf(req.url);
  e.respondWith(answer(e, key, async r => (await caches.open(CACHE)).put(key, r), url.searchParams.has("v")));
});

async function answer(e, key, keep, fixed) {
  const cache = await caches.open(CACHE), copy = await cache.match(key);
  if (copy && fixed) return copy; // "?v=" files never change
  const net = fetch(e.request).then(r => { if (r.ok) e.waitUntil(keep(r.clone()).catch(() => {})); return r; });
  if (!copy) return net;
  e.waitUntil(net.catch(() => {}));
  if (!navigator.onLine || Date.now() < slowUntil) return copy;
  return Promise.race([
    net.then(r => r.status >= 500 ? copy : r, () => copy),
    new Promise(r => setTimeout(() => { slowUntil = Date.now() + 20000; r(copy); }, SLOW))
  ]);
}
