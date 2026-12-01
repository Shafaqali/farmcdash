import { z } from "zod";
export function validPushEndpoint(value: string) {
  try {
    const u = new URL(value);
    const allowed =
      [
        "fcm.googleapis.com",
        "updates.push.services.mozilla.com",
        "push.services.mozilla.com",
        "web.push.apple.com",
      ].includes(u.hostname) || /^[a-z0-9-]+\.notify\.windows\.com$/.test(u.hostname);
    const path =
      u.hostname === "fcm.googleapis.com"
        ? /^\/(?:fcm\/send|wp)\/[A-Za-z0-9_:.-]+$/.test(u.pathname)
        : u.hostname.endsWith("push.services.mozilla.com")
          ? /^\/wpush\/v[12]\/[A-Za-z0-9_-]+$/.test(u.pathname)
          : u.hostname === "web.push.apple.com"
            ? /^\/[A-Za-z0-9_-]+$/.test(u.pathname)
            : u.pathname === "/w/";
    return (
      path &&
      value.length <= 2048 &&
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.hash &&
      (!u.port || u.port === "443") &&
      allowed &&
      u.pathname.length > 1
    );
  } catch {
    return false;
  }
}
export function safePushPath(value: unknown) {
  return typeof value === "string" &&
    (/^\/animals\/[A-Za-z0-9_-]{1,80}$/.test(value) ||
      ["/my-animals", "/customers", "/animals"].includes(value))
    ? value
    : "/my-animals";
}
export const deviceProof = z.object({
  device: z.string().uuid(),
  secret: z.string().regex(/^[a-f0-9]{64}$/),
  binding: z.string().uuid(),
});
export const subscriptionInput = deviceProof.extend({
  subscription: z.object({
    endpoint: z.string().refine(validPushEndpoint, "Unsupported push provider"),
    keys: z.object({
      p256dh: z.string().regex(/^B[A-Za-z0-9_-]{86}$/),
      auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
    }),
  }),
  metadata: z.object({ platform: z.string().max(80), language: z.string().max(30) }).optional(),
});
export function pushContent(code: string) {
  const titles: Record<string, string> = {
    health: "Animal health update",
    payment: "Payment update",
    vaccine: "Vaccination update",
    growth: "Animal growth update",
    account: "Farm account update",
    owner_payment: "Payment reminders",
    owner_vaccine: "Vaccination due",
  };
  return {
    title: titles[code] ?? "Star Goats Farm update",
    body:
      code === "owner_payment"
        ? "Customer payments need attention. Open your customer accounts."
        : code === "owner_vaccine"
          ? "An animal vaccination needs attention. Open the care record."
          : "A new farm update is available. Open the app for the latest information.",
  };
}
