// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), dispatch: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mocks.rpc } }));
vi.mock("@/lib/push-dispatch.server", () => ({ handleAuthenticatedPushDispatch: mocks.dispatch }));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (options: unknown) => options }));
import { Route } from "@/routes/api/public/push-wake";

const token = "a".repeat(96);
const post = (authorization?: string) => (Route as unknown as { server: { handlers: { POST: (ctx: { request: Request }) => Promise<Response> } } })
  .server.handlers.POST({ request: new Request("https://farm.test/api/public/push-wake", { method: "POST", headers: authorization ? { authorization } : {} }) });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.dispatch.mockResolvedValue(Response.json({ ok: true }));
});

describe("Immediate push wake is only accepted from the database", () => {
  it("rejects a call without a credential and never dispatches", async () => {
    expect((await post()).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
  it("rejects a credential the database does not recognise", async () => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    expect((await post(`Bearer ${token}`)).status).toBe(401);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
  it("does not dispatch when the credential check itself fails", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "down" } });
    expect((await post(`Bearer ${token}`)).status).toBe(503);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
  it("runs the shared dispatcher once the database confirms the credential", async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    expect((await post(`Bearer ${token}`)).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("verify_push_wake", { _token: token });
    expect(mocks.dispatch).toHaveBeenCalledTimes(1);
  });
});
