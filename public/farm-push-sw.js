/* Farm Web Push worker. No fetch handler, cache mutation, auth tokens or polling. */
self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
function bindingState() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("farm-web-push", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("state");
    request.onerror = () => reject(new Error("storage"));
    request.onsuccess = () => {
      const db = request.result,
        tx = db.transaction("state", "readonly"),
        get = tx.objectStore("state").get("device");
      let state = null;
      get.onsuccess = () => {
        state = get.result ?? null;
      };
      tx.oncomplete = () => {
        db.close();
        resolve(state);
      };
      tx.onerror = () => {
        db.close();
        reject(new Error("storage"));
      };
    };
  });
}
function safePath(value) {
  return typeof value === "string" &&
    (/^\/animals\/[A-Za-z0-9_-]{1,80}$/.test(value) ||
      ["/my-animals", "/customers", "/animals"].includes(value))
    ? value
    : "/my-animals";
}
self.addEventListener("push", (event) =>
  event.waitUntil(
    (async () => {
      try {
        let payload;
        try {
          payload = event.data?.json();
        } catch {
          payload = null;
        }
        const state = await bindingState();
        if (
          !state?.user ||
          !state?.binding ||
          !payload ||
          payload.v !== 1 ||
          payload.binding !== state.binding ||
          typeof payload.id !== "string" ||
          !/^[a-f0-9-]{36}$/i.test(payload.id)
        )
          return;
        const title =
          typeof payload.title === "string" ? payload.title.slice(0, 80) : "Star Goats Farm update";
        // Payload text is server-generated and generic; never execute HTML or trust icon URLs.
        await self.registration.showNotification(title, {
          body:
            typeof payload.body === "string"
              ? payload.body.slice(0, 240)
              : "Open the app for your farm updates.",
          icon: "/branding/pwa-192.png",
          badge: "/favicon.png",
          tag: "farm:" + payload.id,
          renotify: false,
          data: { binding: payload.binding, path: safePath(payload.path) },
        });
        // If a logout raced with display, remove only the stale farm alert.
        const latest = await bindingState();
        if (latest?.binding !== payload.binding)
          for (const notice of await self.registration.getNotifications({
            tag: "farm:" + payload.id,
          }))
            notice.close();
      } catch {
        /* Fail closed when binding/storage/payload validation fails. */
      }
    })(),
  ),
);
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      try {
        const state = await bindingState(),
          data = event.notification.data;
        if (!state?.user || !state?.binding || data?.binding !== state.binding) return;
        const url = new URL(safePath(data?.path), self.location.origin).href;
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        const existing = windows.find(
          (client) => new URL(client.url).origin === self.location.origin,
        );
        if (existing) {
          await existing.navigate(url);
          await existing.focus();
        } else await self.clients.openWindow(url);
      } catch {
        /* A later app visit still exposes the durable inbox. */
      }
    })(),
  );
});
self.addEventListener("pushsubscriptionchange", (event) =>
  event.waitUntil(
    (async () => {
      // No Auth refresh token lives here. The next signed-in visit reconciles status.
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) client.postMessage({ type: "farm-push-subscription-changed" });
    })(),
  ),
);
