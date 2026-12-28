export async function openOfflineStore() {
  if (!("indexedDB" in window)) throw new Error("IndexedDB is unavailable.");

  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("evergreen-nursery", 1);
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
