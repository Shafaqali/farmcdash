// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { randomBytes, createECDH } from "node:crypto";
import * as webpush from "web-push";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), getUser: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mocks.rpc } }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getUser: mocks.getUser } }),
}));
import { handleWebPush, handleWebPushDispatch, sendWebPush } from "@/lib/web-push.server";
const uid = "00000000-0000-4000-8000-000000000001",
  sid = "00000000-0000-4000-8000-000000000002",
  device = "00000000-0000-4000-8000-000000000003",
  binding = "00000000-0000-4000-8000-000000000004";
const keys = webpush.generateVAPIDKeys();
const ecdh = createECDH("prime256v1");
ecdh.generateKeys();
const subscription = {
  endpoint: "https://fcm.googleapis.com/fcm/send/test",
  keys: {
    p256dh: ecdh.getPublicKey().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  },
};
const token = `header.${Buffer.from(JSON.stringify({ session_id: sid })).toString("base64url")}.signature`;
function request(
  method: string,
  body?: object,
  headers: Record<string, string> = { Authorization: `Bearer ${token}` },
) {
  return new Request("https://farm.test/api/public/web-push", {
    method,
    headers: { Origin: "https://farm.test", "Content-Type": "application/json", ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("WEB_PUSH_VAPID_PUBLIC_KEY", keys.publicKey);
  vi.stubEnv("WEB_PUSH_VAPID_PRIVATE_KEY", keys.privateKey);
  vi.stubEnv("WEB_PUSH_VAPID_SUBJECT", "mailto:admin@example.com");
  vi.stubEnv("WEB_PUSH_ORIGIN", "https://farm.test");
  vi.stubEnv("WEB_PUSH_DISPATCH_SECRET", "a".repeat(64));
  vi.stubEnv("SUPABASE_URL", "https://db.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "public");
  mocks.getUser.mockResolvedValue({ data: { user: { id: uid } }, error: null });
  mocks.rpc.mockImplementation(async (name) => ({
    data: ["web_push_session_valid", "web_push_delivery_health"].includes(name) ? true : null,
    error: null,
  }));
});
it("returns only the public VAPID key", async () => {
  const r = await handleWebPush(request("GET", undefined, {}));
  expect(await r.json()).toEqual({ publicKey: keys.publicKey, deliveryReady: true });
});
it("rejects missing auth and cross-origin requests", async () => {
  expect((await handleWebPush(request("POST", {}, {}))).status).toBe(401);
  expect((await handleWebPush(request("POST", {}, { Origin: "https://evil.test" }))).status).toBe(
    403,
  );
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it("binds the verified server identity instead of a supplied recipient", async () => {
  const response = await handleWebPush(
    request("POST", { device, binding, secret: "b".repeat(64), subscription, userId: "attacker" }),
  );
  expect(response.status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith(
    "bind_web_push_device",
    expect.objectContaining({ _user: uid, _session: sid, _device: device, _binding: binding }),
  );
});
it("rejects arbitrary subscription endpoints before they can be saved", async () => {
  const response = await handleWebPush(
    request("POST", {
      device,
      binding,
      secret: "b".repeat(64),
      subscription: { ...subscription, endpoint: "https://localhost/secret" },
    }),
  );
  expect(response.status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalledWith("bind_web_push_device", expect.anything());
});
it("requires verified live Auth sessions", async () => {
  mocks.rpc.mockResolvedValue({ data: false, error: null });
  expect(
    (await handleWebPush(request("PATCH", { device, binding, secret: "b".repeat(64) }))).status,
  ).toBe(401);
});
it("does not expose privileged dispatch to ordinary users", async () => {
  expect((await handleWebPushDispatch(request("POST", {}))).status).toBe(401);
});
it("creates a real encrypted VAPID request and removes expired endpoints", async () => {
  const transport = vi.fn(
    async (_input: RequestInfo | URL, _options?: RequestInit) =>
      new Response(null, { status: 410 }),
  );
  const result = await sendWebPush(
    { ...subscription, binding, event_id: device, code: "health", path: "/animals/U01-G0001" },
    transport,
  );
  expect(result).toBe("expired");
  const options = transport.mock.calls[0]?.[1] as RequestInit;
  expect(options.redirect).toBe("error");
  expect(options.body).toBeInstanceOf(ArrayBuffer);
  expect(new Headers(options.headers).get("TTL")).toBe("3600");
  expect(new Headers(options.headers).get("Urgency")).toBe("high");
  expect(new Headers(options.headers).get("Authorization")).toMatch(/^vapid /);
});
it("retries transient failures without deleting the browser subscription", async () => {
  expect(
    await sendWebPush(
      { ...subscription, binding, event_id: device, code: "payment", path: "/my-animals" },
      async () => new Response(null, { status: 503 }),
    ),
  ).toBe("retry");
});
it("rechecks authorization immediately before sending and acknowledges outcomes", async () => {
  mocks.rpc.mockImplementation(async (name) => ({
    error: null,
    data: name === "claim_web_push_jobs" ? [{ job_id: device, claim: binding }] : [],
  }));
  const response = await handleWebPushDispatch(
    request("POST", {}, { Authorization: `Bearer ${"a".repeat(64)}` }),
  );
  expect(response.status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith("authorize_web_push_job", {
    _job: device,
    _claim: binding,
  });
  expect(mocks.rpc).toHaveBeenCalledWith("finish_web_push_job", {
    _job: device,
    _claim: binding,
    _result: "drop",
  });
});

it("rejects an invalid P-256 curve point before saving the subscription", async () => {
  const response = await handleWebPush(
    request("POST", {
      device,
      binding,
      secret: "b".repeat(64),
      subscription: {
        ...subscription,
        keys: { ...subscription.keys, p256dh: "B" + "A".repeat(86) },
      },
    }),
  );
  expect(response.status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalledWith("bind_web_push_device", expect.anything());
});
it("acknowledges an expired provider response for subscription cleanup", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 410 })),
  );
  mocks.rpc.mockImplementation(async (name) => ({
    error: null,
    data:
      name === "claim_web_push_jobs"
        ? [{ job_id: device, claim: binding }]
        : name === "authorize_web_push_job"
          ? [
              {
                ...subscription,
                binding,
                event_id: device,
                code: "health",
                path: "/animals/U01-G0001",
              },
            ]
          : null,
  }));
  try {
    expect(
      (
        await handleWebPushDispatch(
          request("POST", {}, { Authorization: `Bearer ${"a".repeat(64)}` }),
        )
      ).status,
    ).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("finish_web_push_job", {
      _job: device,
      _claim: binding,
      _result: "expired",
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("VAPID seed derivation", () => {
  it("derives a valid stable key pair from the seed", async () => {
    vi.stubEnv("WEB_PUSH_VAPID_PUBLIC_KEY", "");
    vi.stubEnv("WEB_PUSH_VAPID_PRIVATE_KEY", "");
    vi.stubEnv("WEB_PUSH_VAPID_SEED", "s".repeat(64));
    vi.stubEnv("WEB_PUSH_VAPID_SUBJECT", "mailto:admin@example.com");
    vi.stubEnv("WEB_PUSH_ORIGIN", "https://farm.test");
    vi.stubEnv("WEB_PUSH_DISPATCH_SECRET", "a".repeat(64));
    const { webPushConfig } = await import("@/lib/web-push.server");
    const a = webPushConfig(), b = webPushConfig();
    expect(a.publicKey).toMatch(/^B[A-Za-z0-9_-]{86}$/);
    expect(a.privateKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(b.publicKey).toBe(a.publicKey);
  });
});
