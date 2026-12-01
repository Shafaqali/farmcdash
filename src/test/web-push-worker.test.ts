// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
const code = readFileSync(new URL("../../public/farm-push-sw.js", import.meta.url), "utf8");
function worker() {
  let state: unknown = { binding: "binding-a", user: "account-a" };
  const handlers: Record<string, (event: unknown) => void> = {};
  const show = vi.fn(async () => {}),
    open = vi.fn(async () => {}),
    navigate = vi.fn(async () => {}),
    focus = vi.fn(async () => {}),
    close = vi.fn();
  let windows: unknown[] = [];
  const self = {
    location: { origin: "https://farm.test" },
    addEventListener: (event: string, handler: (event: unknown) => void) => {
      handlers[event] = handler;
    },
    registration: { showNotification: show, getNotifications: async () => [{ close }] },
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: open },
    skipWaiting: async () => {},
  };
  const indexedDB = {
    open: () => {
      const request: { result?: unknown; onsuccess?: () => void } = {};
      queueMicrotask(() => {
        request.result = {
          createObjectStore: () => {},
          close: () => {},
          transaction: () => {
            const tx: { oncomplete?: () => void; objectStore: () => unknown } = {
              objectStore: () => ({
                get: () => {
                  const get: { result: unknown; onsuccess?: () => void } = { result: state };
                  queueMicrotask(() => {
                    get.onsuccess?.();
                    queueMicrotask(() => tx.oncomplete?.());
                  });
                  return get;
                },
              }),
            };
            return tx;
          },
        };
        request.onsuccess?.();
      });
      return request;
    },
  };
  runInNewContext(code, { self, indexedDB, URL, console });
  async function emit(event: string, data: unknown) {
    let pending: Promise<unknown> | undefined;
    handlers[event]?.({
      ...(data as object),
      waitUntil: (value: Promise<unknown>) => {
        pending = value;
      },
    });
    await pending;
  }
  return {
    emit,
    show,
    open,
    navigate,
    focus,
    close,
    setState: (value: unknown) => {
      state = value;
    },
    withWindow: () => {
      windows = [{ url: "https://farm.test/my-animals", navigate, focus }];
    },
  };
}
const payload = {
  v: 1,
  binding: "binding-a",
  id: "00000000-0000-4000-8000-000000000001",
  title: "Health update",
  body: "Open the app",
  path: "/animals/U01-G0001",
};
it("shows a system notification with no open tab", async () => {
  const w = worker();
  await w.emit("push", { data: { json: () => payload } });
  expect(w.show).toHaveBeenCalledWith(
    "Health update",
    expect.objectContaining({ tag: `farm:${payload.id}`, icon: "/branding/pwa-192.png" }),
  );
});
it("rejects stale-account and malformed payloads", async () => {
  const w = worker();
  w.setState({ binding: "binding-b", user: "account-b" });
  await w.emit("push", { data: { json: () => payload } });
  await w.emit("push", {
    data: {
      json: () => {
        throw Error("invalid");
      },
    },
  });
  await w.emit("push", {});
  expect(w.show).not.toHaveBeenCalled();
});
it("opens the related same-origin page if all tabs are closed", async () => {
  const w = worker();
  await w.emit("notificationclick", {
    notification: { close: w.close, data: { binding: "binding-a", path: payload.path } },
  });
  expect(w.open).toHaveBeenCalledWith("https://farm.test/animals/U01-G0001");
});
it("focuses and navigates an existing window", async () => {
  const w = worker();
  w.withWindow();
  await w.emit("notificationclick", {
    notification: { close: w.close, data: { binding: "binding-a", path: payload.path } },
  });
  expect(w.navigate).toHaveBeenCalledWith("https://farm.test/animals/U01-G0001");
  expect(w.focus).toHaveBeenCalledOnce();
  expect(w.open).not.toHaveBeenCalled();
});
it("rejects old-account clicks and sanitizes external destinations", async () => {
  const w = worker();
  await w.emit("notificationclick", {
    notification: { close: w.close, data: { binding: "old", path: payload.path } },
  });
  expect(w.open).not.toHaveBeenCalled();
  await w.emit("notificationclick", {
    notification: { close: w.close, data: { binding: "binding-a", path: "https://evil.test" } },
  });
  expect(w.open).toHaveBeenCalledWith("https://farm.test/my-animals");
});
