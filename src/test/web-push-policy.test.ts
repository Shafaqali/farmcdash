import { expect, it } from "vitest";
import { validPushEndpoint, safePushPath, pushContent } from "@/lib/web-push-policy";
it("allows known HTTPS push services and rejects SSRF destinations", () => {
  for (const endpoint of [
    "https://fcm.googleapis.com/fcm/send/token",
    "https://updates.push.services.mozilla.com/wpush/v2/token",
    "https://web.push.apple.com/token",
    "https://wns2-test.notify.windows.com/w/?token=x",
  ])
    expect(validPushEndpoint(endpoint)).toBe(true);
  for (const endpoint of [
    "http://fcm.googleapis.com/fcm/send/token",
    "https://localhost/private",
    "https://127.0.0.1/x",
    "https://169.254.169.254/latest",
    "https://fcm.googleapis.com.evil.com/token",
    "https://fcm.googleapis.com@evil.com/x",
    "https://fcm.googleapis.com:8443/x",
    "https://user:pass@web.push.apple.com/x",
    "https://evil.com/x",
  ])
    expect(validPushEndpoint(endpoint)).toBe(false);
});
it("accepts only narrow in-app destinations", () => {
  expect(safePushPath("/animals/U01-G0001")).toBe("/animals/U01-G0001");
  for (const value of [
    "//evil.com",
    "https://evil.com",
    "/api/public/accounts",
    "/animals/../customers",
    "/animals/%2F%2Fevil.com",
    "/customers?next=https://evil.com",
    null,
  ])
    expect(safePushPath(value)).toBe("/my-animals");
});
it("uses generic notification copy with no financial or medical record details", () => {
  expect(pushContent("health").title).toBe("Animal health update");
  expect(pushContent("payment").body).not.toMatch(/amount|medicine|diagnosis/i);
  expect(pushContent("unknown").title).toBe("Star Goats Farm update");
});
