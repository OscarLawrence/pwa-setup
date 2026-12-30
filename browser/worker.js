// The CLI inserts a revision and an integrity-checked list of public files.
const { version, files } = /* PWA_SETUP_BUILD */ null;
const scope = new URL(self.registration.scope);
const cachePrefix = `pwa-setup:${scope.href}:`;
const cacheName = cachePrefix + version;

const entries = new Map(
  files.map(([path, integrity]) => [new URL(path, scope).href, integrity]),
);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const requests = [...entries].map(([url, integrity]) => new Request(url, {
      integrity,
      cache: "reload",
      credentials: "same-origin",
      redirect: "error",
    }));
    try {
      await cache.addAll(requests);
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
  })());
});

// The browser activates updates after all tabs using the previous version close.
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(cachePrefix) && key !== cacheName) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("range")) return;
  const url = new URL(request.url);
  if (request.mode === "navigate" && url.origin === scope.origin && url.pathname === scope.pathname) {
    url.href = new URL("index.html", scope).href;
  }
  if (!entries.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(url.href)) ?? fetch(request);
  })());
});
