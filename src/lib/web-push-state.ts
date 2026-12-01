export type PushDeviceState = {
  device: string;
  secret: string;
  user: string | null;
  binding: string | null;
  pending: string[];
};
export async function pushState(write?: PushDeviceState): Promise<PushDeviceState | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("farm-web-push", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("state");
    };
    request.onerror = () => reject(new Error("Browser notification storage is unavailable."));
    request.onsuccess = () => {
      const db = request.result,
        tx = db.transaction("state", write ? "readwrite" : "readonly"),
        store = tx.objectStore("state");
      const op = write ? store.put(write, "device") : store.get("device");
      let result: PushDeviceState | null = null;
      op.onsuccess = () => {
        result = write ?? op.result ?? null;
      };
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onerror = () => {
        db.close();
        reject(new Error("Browser notification storage failed."));
      };
      tx.onabort = tx.onerror;
    };
  });
}
export function newPushDevice(): PushDeviceState {
  return {
    device: crypto.randomUUID(),
    secret: Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join(""),
    user: null,
    binding: null,
    pending: [],
  };
}
