export async function openOfflineStore(accountId: string, businessId: string) {
  if (!("indexedDB" in window)) throw new Error("IndexedDB is unavailable.");
  if (!accountId || !businessId) throw new Error("Offline scope is required.");

  return new Promise<IDBDatabase>((resolve, reject) => {
    const scope = encodeURIComponent(`${accountId}:${businessId}`);
    const databaseName = `evergreen-nursery:${scope}:v1`;
    const namesKey = "evergreen-nursery:database-names";
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(namesKey) ?? "[]");
      const names = Array.isArray(saved)
        ? saved.filter((name): name is string => typeof name === "string")
        : [];
      localStorage.setItem(namesKey, JSON.stringify([...new Set([...names, databaseName])]));
    } catch {
      reject(new Error("Could not register the scoped offline database."));
      return;
    }

    const request = indexedDB.open(databaseName, 1);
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

export async function clearOfflineStores() {
  const namesKey = "evergreen-nursery:database-names";
  const saved: unknown = JSON.parse(localStorage.getItem(namesKey) ?? "[]");
  const registered = Array.isArray(saved)
    ? saved.filter((name): name is string => typeof name === "string")
    : [];
  const discovered = typeof indexedDB.databases === "function"
    ? (await indexedDB.databases()).flatMap(({ name }) => name ? [name] : [])
    : [];
  const names = new Set(
    [...registered, ...discovered].filter((name) => name.startsWith("evergreen-nursery:")),
  );

  await Promise.all([...names].map((name) =>
    new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error ?? new Error("Could not clear offline data."));
      request.onblocked = () => reject(new Error("Offline data is still open in another tab."));
    }),
  ));
  localStorage.removeItem(namesKey);
}
