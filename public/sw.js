const CACHE_NAME = "evergreen-static-v3";
const CACHE_PREFIX = "evergreen-";
const APPROVED_PUBLIC_ASSETS = new Set(["/manifest.webmanifest"]);

function isPublicCacheableResponse(response) {
  if (!response || !response.ok || response.type !== "basic") return false;
  if (response.headers.has("set-cookie")) return false;
  const cacheControl = response.headers.get("cache-control")?.toLowerCase() ?? "";
  return !cacheControl.includes("private") && !cacheControl.includes("no-store");
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const response = await fetch("/manifest.webmanifest", { cache: "no-store" });
    if (isPublicCacheableResponse(response)) {
      const cache = await caches.open(CACHE_NAME);
      await cache.put("/manifest.webmanifest", response.clone());
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(
      cacheNames
        .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
        .map((name) => caches.delete(name)),
    );
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (
    url.origin !== self.location.origin ||
    url.search !== "" ||
    !APPROVED_PUBLIC_ASSETS.has(url.pathname)
  ) return;

  event.respondWith((async () => {
    let response;
    try {
      response = await fetch(event.request);
    } catch (error) {
      const cached = await caches.match(event.request);
      if (cached) return cached;
      throw error;
    }
    if (isPublicCacheableResponse(response)) {
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(event.request, response.clone());
      } catch (error) {
        console.warn("public_static_cache_write_failed", error);
      }
    }
    return response;
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "CLEAR_AUTH_CACHE") {
    event.waitUntil((async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((name) => name.startsWith(CACHE_PREFIX)).map((name) => caches.delete(name)),
      );
    })());
  }
});
