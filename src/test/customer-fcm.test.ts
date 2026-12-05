import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mocks.rpc } }));
import { dispatchCustomerFcm } from "@/lib/customer-fcm.server";

const target = { device: "test-device", token: "test-registration" };
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("LOVABLE_API_KEY", "test-app-key");
  vi.stubEnv("FIREBASE_MESSAGING_API_KEY", "test-connection-key");
  mocks.rpc.mockImplementation(async (name: string) => {
    if (name === "claim_customer_fcm") return { data: [{ job: "test-job", lease_id: "test-lease" }], error: null };
    if (name === "prepare_customer_fcm") return { data: [target], error: null };
    return { data: null, error: null };
  });
});

describe("Native customer push", () => {
  it("sends only a data wake signal without financial or health details", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { status: 200 }));
    expect(await dispatchCustomerFcm(transport)).toEqual({ processed: 1, sent: 1, retry: 0, dropped: 0, retired: 0, configured: true });
    const init = transport.mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body))).toEqual({ message: {
      token: target.token, data: { kind: "customer_updates", device: target.device },
      android: { priority: "HIGH", ttl: "120s", collapse_key: "customer_updates" },
    } });
  });

  it("does not send when the live association or session check denies the job", async () => {
    mocks.rpc.mockImplementation(async (name: string) => ({ error: null,
      data: name === "claim_customer_fcm" ? [{ job: "test-job", lease_id: "test-lease" }] : [],
    }));
    const transport = vi.fn<typeof fetch>();
    expect((await dispatchCustomerFcm(transport)).sent).toBe(0);
    expect(transport).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith("finish_customer_fcm", {
      _job: "test-job", _lease: "test-lease", _result: "dropped", _token: null,
    });
  });

  it("keeps a phone token after an unrelated gateway 404", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"error":"not_found"}', { status: 404 }));
    await dispatchCustomerFcm(transport);
    expect(mocks.rpc).toHaveBeenCalledWith("finish_customer_fcm", {
      _job: "test-job", _lease: "test-lease", _result: "retry", _token: target.token,
    });
  });

  it("retires a token only on an explicit unregistered-device response", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ error: {
      code: 404, status: "NOT_FOUND", details: [{
        "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode: "UNREGISTERED",
      }],
    } }), { status: 404 }));
    await dispatchCustomerFcm(transport);
    expect(mocks.rpc).toHaveBeenCalledWith("finish_customer_fcm", {
      _job: "test-job", _lease: "test-lease", _result: "invalid_token", _token: target.token,
    });
  });

  it("does not claim jobs without the configured Firebase connection", async () => {
    vi.stubEnv("FIREBASE_MESSAGING_API_KEY", "");
    expect(await dispatchCustomerFcm()).toEqual({ processed: 0, sent: 0, configured: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    'UNREGISTERED',
    '{"error":"UNREGISTERED"}',
    '{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}',
    '{"error":{"details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","errorCode":"UNREGISTERED"}]}}',
    '{"error":{"details":[{"@type":"type.googleapis.com/google.firebase.fcm.v1.FcmError","errorCode":"INVALID_ARGUMENT"}]}}',
  ])("never retires a token for an unconfirmed 404: %s", async (body) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status: 404 }));
    expect(await dispatchCustomerFcm(transport)).toMatchObject({ retry: 1, retired: 0 });
    expect(mocks.rpc).toHaveBeenCalledWith("finish_customer_fcm", {
      _job: "test-job", _lease: "test-lease", _result: "retry", _token: target.token,
    });
  });

  it("reports failed acknowledgement instead of claiming queue completion", async () => {
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "claim_customer_fcm") return { data: [{ job: "test-job", lease_id: "test-lease" }], error: null };
      if (name === "prepare_customer_fcm") return { data: [target], error: null };
      return { data: null, error: { message: "offline" } };
    });
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}"));
    await expect(dispatchCustomerFcm(transport)).rejects.toThrow("acknowledgement unavailable");
  });
});