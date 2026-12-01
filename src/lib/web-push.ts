import { Capacitor } from "@capacitor/core";
import { supabase } from "@/integrations/supabase/client";
import { pushState, newPushDevice, type PushDeviceState } from "./web-push-state";
const script = "/farm-push-sw.js";
let revision = 0;
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue
    .catch(() => {})
    .then(async (): Promise<T> =>
      navigator.locks ? await navigator.locks.request("farm-web-push", fn) : await fn(),
    );
  queue = next;
  return next;
}
export function webPushSupport(): string | null {
  if (typeof window === "undefined") return "Checking browser support...";
  if (Capacitor.isNativePlatform()) return "The Android app uses native notifications.";
  if (!window.isSecureContext) return "Web notifications require HTTPS or localhost.";
  const ios =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  if (
    ios &&
    !window.matchMedia("(display-mode: standalone)").matches &&
    !(navigator as Navigator & { standalone?: boolean }).standalone
  )
    return "On iPhone/iPad, add this site to the Home Screen and open it there to enable notifications (iOS/iPadOS 16.4 or later).";
  if (
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window) ||
    !("indexedDB" in window)
  )
    return "Web Push is not supported in this browser. Use a supported browser or installed PWA.";
  return null;
}
async function api(method: string, body?: object) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Sign in to manage notifications.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch("/api/public/web-push", {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${data.session.access_token}`,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Notification setup failed.");
    return result;
  } finally {
    clearTimeout(timer);
  }
}
function proof(state: PushDeviceState, binding = state.binding) {
  return { device: state.device, secret: state.secret, binding };
}
async function ownRegistration() {
  const r = await navigator.serviceWorker.getRegistration("/");
  if (!r) return null;
  const worker = r.active ?? r.waiting ?? r.installing;
  if (
    !worker ||
    new URL(worker.scriptURL).origin !== location.origin ||
    new URL(worker.scriptURL).pathname !== script
  )
    throw new Error(
      "An existing service worker owns this site. Integrate farm push handlers into that worker before enabling; it has not been replaced.",
    );
  return r;
}
async function activatedRegistration() {
  const existing = await ownRegistration();
  const registration =
    existing ??
    (await navigator.serviceWorker.register(script, { scope: "/", updateViaCache: "none" }));
  if (registration.active) return registration;
  const worker = registration.installing ?? registration.waiting;
  if (!worker) throw new Error("Service worker activation failed.");
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      worker.removeEventListener("statechange", changed);
      reject(new Error("Service worker activation timed out. Retry setup."));
    }, 12000);
    function changed() {
      if (worker!.state === "activated") {
        clearTimeout(timer);
        worker!.removeEventListener("statechange", changed);
        resolve();
      } else if (worker!.state === "redundant") {
        clearTimeout(timer);
        worker!.removeEventListener("statechange", changed);
        reject(new Error("Service worker could not activate."));
      }
    }
    worker.addEventListener("statechange", changed);
    changed();
  });
  return registration;
}
async function removePending(state: PushDeviceState) {
  const remaining: string[] = [];
  for (let i = 0; i < state.pending.length; i++) {
    const binding = state.pending[i]!;
    try {
      await api("DELETE", proof(state, binding));
    } catch {
      remaining.push(...state.pending.slice(i));
      break;
    }
  }

  const next = { ...state, pending: remaining };
  await pushState(next);
  return next;
}
async function clearDevice(state: PushDeviceState) {
  const pending = [...new Set([...state.pending, ...(state.binding ? [state.binding] : [])])];
  const cleared = { ...state, user: null, binding: null, pending };
  // Block stale queued messages BEFORE any network call or browser unsubscribe.
  await pushState(cleared);
  let browserFailed = false;
  try {
    const reg = await ownRegistration();
    const subscription = await reg?.pushManager.getSubscription();
    if (subscription && !(await subscription.unsubscribe())) browserFailed = true;
    for (const notice of (await reg?.getNotifications()) ?? [])
      if (notice.tag.startsWith("farm:")) notice.close();
  } catch {
    browserFailed = true;
  }
  const next = await removePending(cleared);
  return { pending: next.pending.length > 0, browserFailed };
}

export function disableWebPush() {
  ++revision;
  if (Capacitor.isNativePlatform() || typeof window === "undefined" || !("indexedDB" in window))
    return Promise.resolve({ pending: false, browserFailed: false });
  return serial(async () => {
    const state = await pushState();
    return state ? clearDevice(state) : { pending: false, browserFailed: false };
  });
}
export async function webPushStatus(uid: string) {
  const unsupported = webPushSupport();
  if (unsupported) return { enabled: false, message: unsupported, unsupported: true };
  return serial(async () => {
    const state = await pushState();
    const reg = await ownRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (state && state.user && state.user !== uid) {
      await clearDevice(state);
      return {
        enabled: false,
        message: "Notifications were disconnected from the previous account.",
      };
    }
    // Public config is fetched from the backend; private keys never enter this module.
    const config = await api("GET");
    if (Notification.permission === "denied")
      return {
        enabled: false,
        message: "Notifications are blocked. Allow them in browser/site settings, then retry.",
      };
    if (!state?.binding || !sub || Notification.permission !== "granted")
      return {
        enabled: false,
        setupReady: config.deliveryReady !== false,
        message:
          config.deliveryReady === false
            ? "Background sender is not running. Deploy/configure the scheduler, then refresh status."
            : state?.pending.length
              ? "Disabled locally. Server removal will retry on reconnect."
              : "Notifications are disabled on this browser.",
      };
    const status = await api("PATCH", {
      ...proof(state),
      subscription: { endpoint: sub.endpoint, keys: sub.toJSON().keys },
    });
    return {
      enabled: status.enabled === true,
      setupReady: config.deliveryReady !== false,
      message:
        config.deliveryReady === false
          ? "Browser subscription saved, but the background sender has not checked in. Configure/restart the scheduler."
          : status.enabled
            ? "Notifications are enabled on this browser."
            : "Browser subscription is not connected to this login. Enable it again.",
    };
  });
}
export function enableWebPush(uid: string, permission: Promise<NotificationPermission>) {
  const request = ++revision;
  return serial(async () => {
    const unsupported = webPushSupport();
    if (unsupported) throw new Error(unsupported);
    if ((await permission) !== "granted")
      throw new Error(
        "Notifications were not allowed. You can enable them later from browser settings.",
      );
    const config = await api("GET");
    if (config.deliveryReady === false)
      throw new Error("Background sender is not running. Configure the scheduler before enabling.");
    let state = (await pushState()) ?? newPushDevice();
    if (state.user && state.user !== uid) await clearDevice(state);
    const previous = state;
    const binding = crypto.randomUUID();
    // Old deliveries are rejected during a bind/rebind, including partial setup failures.
    state = {
      ...state,
      user: null,
      binding: null,
      pending: [...new Set([...state.pending, ...(state.binding ? [state.binding] : [])])],
    };
    await pushState(state);
    const reg = await activatedRegistration();
    let sub = await reg.pushManager.getSubscription();
    try {
      const publicKey = Uint8Array.from(
        atob(config.publicKey.replace(/-/g, "+").replace(/_/g, "/")),
        (c) => c.charCodeAt(0),
      );
      if (sub) {
        const registered =
          previous.binding && previous.user === uid
            ? await api("PATCH", {
                ...proof(previous),
                subscription: { endpoint: sub.endpoint, keys: sub.toJSON().keys },
              })
            : { enabled: false };
        if (!registered.enabled) {
          await sub.unsubscribe();
          sub = null;
        }
      }
      if (
        sub &&
        sub.options.applicationServerKey &&
        !equalBytes(new Uint8Array(sub.options.applicationServerKey), publicKey)
      ) {
        await sub.unsubscribe();
        sub = null;
      }
      sub ??= await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: publicKey,
      });
      if (request !== revision)
        throw new Error("Account changed. Notification setup was cancelled.");
      const current = await supabase.auth.getSession();
      if (current.data.session?.user.id !== uid)
        throw new Error("Account changed. Notification setup was cancelled.");
      const json = sub.toJSON();
      await api("POST", {
        ...proof(state, binding),
        subscription: { endpoint: sub.endpoint, keys: json.keys },
        metadata: {
          platform: navigator.platform.slice(0, 80),
          language: navigator.language.slice(0, 30),
        },
      });
      const latest = await supabase.auth.getSession();
      if (request !== revision || latest.data.session?.user.id !== uid)
        throw new Error("Account changed. Notification setup was cancelled.");
      await pushState({ ...state, user: uid, binding, pending: [] });
    } catch (error) {
      await clearDevice({ ...state, binding });
      throw error;
    }
  });
}
function equalBytes(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}
export function reconcileWebPush(uid: string | null) {
  ++revision;
  if (Capacitor.isNativePlatform() || typeof window === "undefined" || !("indexedDB" in window))
    return Promise.resolve();
  return serial(async () => {
    const state = await pushState();
    if (!state) return;
    if (!uid || (state.user && state.user !== uid)) {
      await clearDevice(state);
      return;
    }
    if (state.pending.length) await removePending(state);
  });
}

export function rememberPushDestination() {
  if (typeof window === "undefined" || Capacitor.isNativePlatform()) return;
  const path = location.pathname;
  if (safeDestination(path))
    try {
      sessionStorage.setItem("farm-push-return", path);
    } catch {
      /* Normal password login retains its current route. */
    }
}
function safeDestination(path: string) {
  return (
    /^\/animals\/[A-Za-z0-9_-]{1,80}$/.test(path) ||
    ["/my-animals", "/customers", "/animals"].includes(path)
  );
}
export function restorePushDestination() {
  if (Capacitor.isNativePlatform()) return;
  try {
    const path = sessionStorage.getItem("farm-push-return");
    sessionStorage.removeItem("farm-push-return");
    if (path && safeDestination(path) && location.pathname !== path)
      location.assign(new URL(path, location.origin).href);
  } catch {
    /* The durable inbox remains reachable. */
  }
}
