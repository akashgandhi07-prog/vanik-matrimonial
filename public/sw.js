/*
 * Vanik Matrimonial Register service worker.
 *
 * Deliberately caches NOTHING. Every request goes to the network exactly as it would without
 * a service worker, so a deploy is live immediately and member data is never served stale.
 * Its only jobs are to make the site installable to a phone home screen and, when a page
 * navigation fails because the phone is offline, to show a friendly offline page instead of
 * the browser's error screen.
 */

const OFFLINE_HTML = `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#7b2e3b">
<title>You're offline - Vanik Matrimonial Register</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #f6f1e9; color: #2b1e16; font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    padding: max(24px, env(safe-area-inset-top)) 24px max(24px, env(safe-area-inset-bottom)); box-sizing: border-box; }
  main { max-width: 360px; text-align: center; }
  svg { width: 56px; height: 56px; }
  h1 { font-size: 22px; margin: 16px 0 8px; }
  p { margin: 0 0 20px; color: #5c4a3d; }
  a { display: inline-block; font-weight: 600; color: #fff; background: #7b2e3b; border-radius: 8px;
    padding: 10px 22px; text-decoration: none; }
</style>
</head>
<body>
<main>
  <svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#7b2e3b"/><path d="M9.5 9.5 16 22.5 22.5 9.5" fill="none" stroke="#c79433" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
  <h1>You're offline</h1>
  <p>The register needs an internet connection. Check your Wi-Fi or mobile data, then try again.</p>
  <a href="">Try again</a>
</main>
</body>
</html>`;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Nothing is cached, but clear anything a future version might have left behind.
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // Only page loads get the offline fallback. Everything else (scripts, images, Supabase,
  // Stripe, analytics) is left entirely to the browser.
  if (req.mode !== 'navigate' || req.method !== 'GET') return;
  event.respondWith(
    fetch(req).catch(
      () =>
        new Response(OFFLINE_HTML, {
          status: 503,
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
        })
    )
  );
});
