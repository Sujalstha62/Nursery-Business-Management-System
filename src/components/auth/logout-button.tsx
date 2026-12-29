"use client";

import { useRouter } from "next/navigation";
import { clearOfflineStores } from "@/lib/offline/indexeddb";

export function LogoutButton() {
  const router = useRouter();

  async function logout() {
    try {
      await fetch("/auth/logout", {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin",
      });
    } catch {
      console.error("logout_request_failed");
    } finally {
      try {
        for (const key of Object.keys(localStorage)) {
          if (/^sb-.+-auth-token(?:\.\d+)?$/.test(key)) localStorage.removeItem(key);
        }
      } catch {
        console.error("logout_local_storage_cleanup_failed");
      }
      try {
        if ("indexedDB" in window) await clearOfflineStores();
      } catch {
        console.error("logout_offline_storage_cleanup_failed");
      }
      try {
        if ("caches" in window) {
          const cacheNames = await caches.keys();
          await Promise.all(
            cacheNames
              .filter((name) => name.startsWith("evergreen-"))
              .map((name) => caches.delete(name)),
          );
        }
      } catch {
        console.error("logout_cache_cleanup_failed");
      }
      router.replace("/login");
      router.refresh();
    }
  }

  return (
    <button
      type="button"
      onClick={logout}
      className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
    >
      Sign out
    </button>
  );
}
