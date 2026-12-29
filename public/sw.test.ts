import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

type WorkerRequest = {
  url: string;
  method: string;
  destination: string;
  headers: { get(name: string): string | null };
};

type WorkerEvent = {
  request: WorkerRequest;
  response?: Promise<unknown>;
  intercepted?: boolean;
  respondWith?(promise: Promise<unknown>): void;
  waitUntil?(promise: Promise<unknown>): void;
};

function createServiceWorkerHarness() {
  const handlers: Record<string, (event: WorkerEvent) => void> = {};
  const stored = new Map<string, unknown>();
  const cache = {
    put: vi.fn(async (request: WorkerRequest | string, response: unknown) => {
      stored.set(typeof request === "string" ? request : request.url, response);
    }),
    match: vi.fn(async (request: WorkerRequest | string) =>
      stored.get(typeof request === "string" ? request : request.url)),
  };
  const caches = {
    open: vi.fn(async () => cache),
    keys: vi.fn(async () => ["evergreen-static-v3"]),
    delete: vi.fn(async () => true),
    match: vi.fn(async (request: WorkerRequest | string) =>
      stored.get(typeof request === "string" ? request : request.url)),
  };
  const fetchMock = vi.fn();

  runInNewContext(
    readFileSync(join(process.cwd(), "public/sw.js"), "utf8"),
    {
      self: {
        location: { origin: "https://nursery.test" },
        clients: { claim: vi.fn(async () => undefined) },
        skipWaiting: vi.fn(async () => undefined),
        addEventListener: (type: string, handler: (event: WorkerEvent) => void) => {
          handlers[type] = handler;
        },
      },
      caches,
      fetch: fetchMock,
      URL,
      Promise,
      Set,
      console,
    },
  );

  return { handlers, cache, caches, fetchMock, stored };
}

function request(url: string, destination = ""): WorkerRequest {
  return {
    url,
    method: "GET",
    destination,
    headers: { get: (name: string) => name === "accept" ? "application/json" : null },
  };
}

function response(cacheControl = "public, max-age=3600", setCookie = false) {
  return {
    ok: true,
    type: "basic",
    headers: {
      has: (name: string) => name.toLowerCase() === "set-cookie" && setCookie,
      get: (name: string) => name.toLowerCase() === "cache-control" ? cacheControl : null,
    },
    clone() { return this; },
  };
}

describe("service worker cache behavior", () => {
  it("caches only approved public static assets and awaits cache writes", async () => {
    const harness = createServiceWorkerHarness();
    harness.fetchMock.mockResolvedValue(response());
    const event: WorkerEvent = {
      request: request("https://nursery.test/manifest.webmanifest", "manifest"),
      respondWith(promise: Promise<unknown>) { this.response = promise; },
    };

    harness.handlers.fetch(event);
    await event.response;

    expect(harness.cache.put).toHaveBeenCalledTimes(1);
    expect(harness.stored.has(event.request.url)).toBe(true);
  });

  it.each(["private, max-age=600", "no-store"])(
    "does not cache a static response marked %s",
    async (cacheControl) => {
      const harness = createServiceWorkerHarness();
      harness.fetchMock.mockResolvedValue(response(cacheControl));
      const event: WorkerEvent = {
        request: request("https://nursery.test/manifest.webmanifest", "manifest"),
        respondWith(promise: Promise<unknown>) { this.response = promise; },
      };

      harness.handlers.fetch(event);
      await event.response;
      expect(harness.cache.put).not.toHaveBeenCalled();
    },
  );

  it("does not cache a response carrying Set-Cookie", async () => {
    const harness = createServiceWorkerHarness();
    harness.fetchMock.mockResolvedValue(response("public, max-age=3600", true));
    const event: WorkerEvent = {
      request: request("https://nursery.test/manifest.webmanifest", "manifest"),
      respondWith(promise: Promise<unknown>) { this.response = promise; },
    };
    harness.handlers.fetch(event);
    await event.response;
    expect(harness.cache.put).not.toHaveBeenCalled();
  });

  it("does not intercept HTML, API, auth, arbitrary images, or query variants", () => {
    const harness = createServiceWorkerHarness();
    for (const [url, destination] of [
      ["https://nursery.test/dashboard", "document"],
      ["https://nursery.test/api/private", ""],
      ["https://nursery.test/auth/callback", ""],
      ["https://nursery.test/private/photo.png", "image"],
      ["https://nursery.test/manifest.webmanifest?user=1", "manifest"],
    ]) {
      const event: WorkerEvent = {
        request: request(url, destination),
        respondWith() { this.intercepted = true; },
      };
      harness.handlers.fetch(event);
      expect(event.intercepted).toBeUndefined();
    }
    expect(harness.fetchMock).not.toHaveBeenCalled();
  });

  it("serves an approved cached asset only when the network is offline", async () => {
    const harness = createServiceWorkerHarness();
    const offlineManifest = response();
    harness.stored.set("https://nursery.test/manifest.webmanifest", offlineManifest);
    harness.fetchMock.mockRejectedValue(new Error("offline"));
    const event: WorkerEvent = {
      request: request("https://nursery.test/manifest.webmanifest", "manifest"),
      respondWith(promise: Promise<unknown>) { this.response = promise; },
    };

    harness.handlers.fetch(event);
    await expect(event.response).resolves.toBe(offlineManifest);
  });
});
