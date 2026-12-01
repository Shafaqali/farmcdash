import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  state: null as null | {
    device: string;
    secret: string;
    user: string | null;
    binding: string | null;
    pending: string[];
  },
  uid: "account-a",
  unsubscribe: vi.fn(),
  subscribe: vi.fn(),
  requestPermission: vi.fn(),
  fetch: vi.fn(),
  currentRegistration: null as unknown,
}));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "verified-token", user: { id: mocks.uid } } },
      }),
    },
  },
}));
vi.mock("@/lib/web-push-state", () => ({
  pushState: async (value: typeof mocks.state) => {
    if (value) mocks.state = structuredClone(value);
    return mocks.state ? structuredClone(mocks.state) : null;
  },
  newPushDevice: () => ({
    device: "device",
    secret: "secret",
    user: null,
    binding: null,
    pending: [],
  }),
}));
afterEach(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.uid = "account-a";
  Object.defineProperty(navigator, "userAgent", { value: "Test desktop", configurable: true });
  mocks.state = {
    device: "device",
    secret: "secret",
    user: "account-a",
    binding: "binding-a",
    pending: [],
  };
  Object.defineProperty(window, "indexedDB", { value: {}, configurable: true });
  vi.stubGlobal("crypto", { randomUUID: () => "binding-new" });
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  Object.defineProperty(window, "PushManager", { value: function () {}, configurable: true });
  Object.defineProperty(window, "Notification", {
    value: { permission: "granted", requestPermission: mocks.requestPermission },
    configurable: true,
  });
  const sub = {
    endpoint: "https://fcm.googleapis.com/fcm/send/test",
    options: {},
    toJSON: () => ({ keys: { p256dh: "key", auth: "key" } }),
    unsubscribe: mocks.unsubscribe,
  };
  mocks.unsubscribe.mockResolvedValue(true);
  mocks.subscribe.mockResolvedValue(sub);
  mocks.currentRegistration = {
    active: { scriptURL: `${location.origin}/farm-push-sw.js` },
    pushManager: { getSubscription: async () => sub, subscribe: mocks.subscribe },
    getNotifications: async () => [],
  };
  Object.defineProperty(navigator, "serviceWorker", {
    value: { getRegistration: async () => mocks.currentRegistration, register: vi.fn() },
    configurable: true,
  });
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockImplementation(
    async (_url, options) =>
      new Response(
        JSON.stringify(
          options.method === "GET"
            ? { publicKey: "BA".repeat(43) + "A" }
            : options.method === "PATCH"
              ? { enabled: true }
              : { enabled: true },
        ),
        { status: 200 },
      ),
  );
});
it("clears the account binding before failed offline removal and retains a retry proof", async () => {
  mocks.fetch.mockRejectedValue(new Error("offline"));
  const { disableWebPush } = await import("@/lib/web-push");
  const result = await disableWebPush();
  expect(result.pending).toBe(true);
  expect(mocks.state?.binding).toBeNull();
  expect(mocks.state?.user).toBeNull();
  expect(mocks.state?.pending).toEqual(["binding-a"]);
  expect(mocks.unsubscribe).toHaveBeenCalledOnce();
});
it("disconnects the previous account on account switching", async () => {
  mocks.uid = "account-b";
  const { reconcileWebPush } = await import("@/lib/web-push");
  await reconcileWebPush("account-b");
  expect(mocks.state?.binding).toBeNull();
  expect(mocks.unsubscribe).toHaveBeenCalledOnce();
});
it("does not ask permission during status reads or account reconciliation", async () => {
  const { webPushStatus, reconcileWebPush } = await import("@/lib/web-push");
  await webPushStatus("account-a");
  await reconcileWebPush("account-a");
  expect(mocks.requestPermission).not.toHaveBeenCalled();
  expect(mocks.subscribe).not.toHaveBeenCalled();
});
it("reuses an existing browser subscription when explicitly enabled", async () => {
  const { enableWebPush } = await import("@/lib/web-push");
  await enableWebPush("account-a", Promise.resolve("granted"));
  expect(mocks.subscribe).not.toHaveBeenCalled();
  expect(mocks.state?.user).toBe("account-a");
  expect(mocks.state?.binding).not.toBe("binding-a");
  expect(mocks.fetch).toHaveBeenCalledWith(
    "/api/public/web-push",
    expect.objectContaining({ method: "POST" }),
  );
});
it("leaves unrelated service workers untouched", async () => {
  mocks.currentRegistration = { active: { scriptURL: `${location.origin}/existing-worker.js` } };
  const { webPushStatus } = await import("@/lib/web-push");
  await expect(webPushStatus("account-a")).rejects.toThrow("existing service worker");
  expect(mocks.subscribe).not.toHaveBeenCalled();
});
it("handles denied permission without creating a subscription", async () => {
  const { enableWebPush } = await import("@/lib/web-push");
  await expect(enableWebPush("account-a", Promise.resolve("denied"))).rejects.toThrow(
    "not allowed",
  );
  expect(mocks.subscribe).not.toHaveBeenCalled();
});

it("replaces a browser subscription whose endpoint is no longer registered", async () => {
  mocks.fetch.mockImplementation(
    async (_url, options) =>
      new Response(
        JSON.stringify(
          options.method === "GET"
            ? { publicKey: "BA".repeat(43) + "A", deliveryReady: true }
            : options.method === "PATCH"
              ? { enabled: false }
              : { enabled: true },
        ),
        { status: 200 },
      ),
  );
  const { enableWebPush } = await import("@/lib/web-push");
  await enableWebPush("account-a", Promise.resolve("granted"));
  expect(mocks.unsubscribe).toHaveBeenCalledOnce();
  expect(mocks.subscribe).toHaveBeenCalledOnce();
});

it("reports insecure origins without requesting permission", async () => {
  Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
  const { webPushSupport } = await import("@/lib/web-push");
  expect(webPushSupport()).toMatch(/HTTPS or localhost/);
  expect(mocks.requestPermission).not.toHaveBeenCalled();
});
it("explains the Home Screen requirement on iPhone/iPad", async () => {
  Object.defineProperty(navigator, "userAgent", {
    value: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
    configurable: true,
  });
  const { webPushSupport } = await import("@/lib/web-push");
  expect(webPushSupport()).toMatch(/Home Screen/);
  expect(mocks.requestPermission).not.toHaveBeenCalled();
});
