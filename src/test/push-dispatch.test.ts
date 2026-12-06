// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ native: vi.fn(), configured: vi.fn(), web: vi.fn(), auth: vi.fn() }));
vi.mock("@/lib/customer-fcm.server", () => ({ dispatchCustomerFcm: mocks.native, nativeFcmConfigured: mocks.configured }));
vi.mock("@/lib/web-push.server", () => ({ handleWebPushDispatch: mocks.web }));
vi.mock("@/integrations/supabase/cron-auth", () => ({ authenticateCronRequest: mocks.auth }));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (options: unknown) => options }));
import { handleAuthenticatedPushDispatch } from "@/lib/push-dispatch.server";
import { Route } from "@/routes/api/public/web-push-dispatch";

const request = () => new Request("https://farm.test/api/public/web-push-dispatch", { method: "POST" });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.configured.mockReturnValue(true);
  mocks.native.mockResolvedValue({ configured: true, processed: 1, sent: 1, retry: 0, dropped: 0, retired: 0 });
  mocks.web.mockImplementation(async () => Response.json({ processed: 2, sent: 2 }));
  mocks.auth.mockResolvedValue(null);
});

describe("Separate native and browser dispatcher health", () => {
  it("reports both successful channels without changing legacy browser counts", async () => {
    const response = await handleAuthenticatedPushDispatch(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ processed: 2, sent: 2,
      native: { configured: true, status: "ok", processed: 1, sent: 1 },
      webPush: { status: "ok", statusCode: 200, processed: 2, sent: 2 } });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("exposes missing native configuration even when browser sending succeeds", async () => {
    mocks.native.mockResolvedValue({ configured: false, processed: 0, sent: 0 });
    const response = await handleAuthenticatedPushDispatch(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ native: { configured: false, status: "not-configured" }, webPush: { status: "ok" } });
    expect(mocks.web).toHaveBeenCalledWith(expect.any(Request), true);
  });

  it("does not hide native acknowledgement failure behind web success", async () => {
    mocks.native.mockRejectedValue(new Error("Native push acknowledgement unavailable"));
    const response = await handleAuthenticatedPushDispatch(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ native: { configured: true, status: "failed" }, webPush: { status: "ok" } });
    expect(mocks.web).toHaveBeenCalledOnce();
  });

  it("reports retriable native provider failures separately", async () => {
    mocks.native.mockResolvedValue({ configured: true, processed: 1, sent: 0, retry: 1, dropped: 0, retired: 0 });
    const response = await handleAuthenticatedPushDispatch(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ native: { status: "retrying", retry: 1 }, webPush: { status: "ok" } });
  });

  it("preserves browser failure independently of native success", async () => {
    mocks.web.mockResolvedValue(Response.json({ error: "Web push unavailable" }, { status: 503 }));
    const response = await handleAuthenticatedPushDispatch(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ native: { status: "ok" }, webPush: { status: "failed", statusCode: 503 } });
  });

  it("rejects unverified callers before either queue is claimed", async () => {
    mocks.auth.mockResolvedValue(new Response("Unauthorized", { status: 401 }));
    const route = Route as unknown as { server: { handlers: { POST: (context: { request: Request }) => Promise<Response> } } };
    expect((await route.server.handlers.POST({ request: request() })).status).toBe(401);
    expect(mocks.native).not.toHaveBeenCalled();
    expect(mocks.web).not.toHaveBeenCalled();
  });

  it("dispatches both channels only after managed authentication succeeds", async () => {
    const route = Route as unknown as { server: { handlers: { POST: (context: { request: Request }) => Promise<Response> } } };
    expect((await route.server.handlers.POST({ request: request() })).status).toBe(200);
    expect(mocks.auth).toHaveBeenCalledOnce();
    expect(mocks.native).toHaveBeenCalledOnce();
    expect(mocks.web).toHaveBeenCalledOnce();
  });
});