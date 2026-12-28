export async function openOfflineStore(accountId: string, businessId: string) {
  if (!("indexedDB" in window)) throw new Error("IndexedDB is unavailable.");
  if (!accountId || !businessId) throw new Error("Offline scope is required.");

  return new Promise<IDBDatabase>((resolve, reject) => {
    const scope = encodeURIComponent(`${accountId}:${businessId}`);
    const request = indexedDB.open(`evergreen-nursery:${scope}`, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("pending")) {
        database.createObjectStore("pending", { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
