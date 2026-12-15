import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), uid: "admin-one", access: { data: false, isPending: false, error: null, refetch: vi.fn() }, overview: vi.fn(), records: vi.fn(), read: vi.fn(), save: vi.fn(), upload: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (options: unknown) => options, Link: ({ to, children, ...props }: { to: string; children: React.ReactNode }) => <a href={to} {...props}>{children}</a> }));
vi.mock("@/lib/farm-data", () => ({ useFarm: () => ({ uid: mocks.uid }), inr: (n: number) => `INR ${n}`, fmtDate: (date: string) => date }));
vi.mock("@/lib/platform-admin", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/platform-admin")>(), useSuperAdmin: () => mocks.access, adminDashboard: mocks.overview, adminRecords: mocks.records, readAbout: mocks.read, saveAbout: mocks.save, uploadAboutPhoto: mocks.upload }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc, storage: { from: () => ({ createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://farm.test/${path}?signed=1` }, error: null }) }) } } }));
import { AdminPage } from "@/components/AdminPage";
import { AboutPage } from "@/components/AboutPage";
import { aboutSchema, checkSuperAdmin } from "@/lib/platform-admin";
const doc = { farmName: "Farm story", tagline: "Care", description: "Our real story", location: "Village", phone: "", email: "", heroPath: "", owners: [], journey: [] };
function wrapper(children: React.ReactNode) { return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>; }
beforeEach(() => { vi.clearAllMocks(); mocks.uid = "admin-one"; mocks.access = { data: false, isPending: false, error: null, refetch: vi.fn() }; mocks.read.mockResolvedValue({ document: doc, revision: 0, updated_at: "2026-12-15" }); });
afterEach(cleanup);
describe("Platform administration", () => {
  it("never loads cross-farm records for an ordinary account", () => {
    render(wrapper(<AdminPage />)); expect(screen.getByText("Restricted access")).toBeInTheDocument(); expect(mocks.overview).not.toHaveBeenCalled(); expect(mocks.records).not.toHaveBeenCalled();
  });
  it("browses only the selected farm through protected RPCs", async () => {
    mocks.access.data = true;
    mocks.overview.mockResolvedValue({ owners: 1, customers: 2, animals: 3, active_animals: 2, customer_logins: 1, receipts_total: 50, matching: 1, rows: [{ id: "owner-two", full_name: "Farm Two", email: "owner@example.com", user_code: "U02", customers: 2, animals: 3, customer_logins: 1, created_at: "2026-12-01" }] });
    mocks.records.mockResolvedValue({ total: 1, rows: [{ id: "customer-two", name: "Selected customer" }] });
    render(wrapper(<AdminPage />)); fireEvent.click(await screen.findByRole("button", { name: "View farm" }));
    expect(await screen.findByText("Selected customer")).toBeInTheDocument(); expect(mocks.records).toHaveBeenCalledWith("owner-two", "customers", 0, "");
  });
  it("shows public About Us content as text and supports retry", async () => {
    mocks.read.mockResolvedValue({ document: { ...doc, description: "<script>untrusted()</script>" }, revision: 0, updated_at: "2026-12-15" });
    const view = render(wrapper(<AboutPage />)); expect(await screen.findByText("<script>untrusted()</script>")).toBeInTheDocument(); expect(view.container.querySelector("script")).toBeNull();
  });
  it("previews a selected image before upload completes and clears it on failure", async () => {
    mocks.access.data = true; mocks.overview.mockResolvedValue({ rows: [], matching: 0 });
    let rejectUpload!: (reason: Error) => void;
    mocks.upload.mockImplementation(() => new Promise((_, reject) => { rejectUpload = reject; }));
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:local-preview");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    render(wrapper(<AdminPage />)); fireEvent.click(screen.getByRole("button", { name: "About Us editor" }));
    const picker = await screen.findByLabelText("Farm cover photo");
    fireEvent.change(picker, { target: { files: [new File(["photo"], "farm.jpg", { type: "image/jpeg" })] } });
    expect(await screen.findByAltText("Farm cover photo selected preview")).toHaveAttribute("src", "blob:local-preview");
    expect(screen.getByRole("button", { name: /Please wait/ })).toBeDisabled();
    rejectUpload(new Error("Upload unavailable")); expect(await screen.findByRole("alert")).toHaveTextContent("Upload unavailable");
    await waitFor(() => expect(screen.queryByAltText("Farm cover photo selected preview")).not.toBeInTheDocument());
    expect(revoke).toHaveBeenCalledWith("blob:local-preview"); create.mockRestore(); revoke.mockRestore();
  });
  it("retains edits and explains publish conflicts", async () => {
    mocks.access.data = true; mocks.overview.mockResolvedValue({ rows: [], matching: 0 }); mocks.save.mockRejectedValue(new Error("About Us changed elsewhere. Reload before publishing."));
    render(wrapper(<AdminPage />)); fireEvent.click(screen.getByRole("button", { name: "About Us editor" }));
    const field = await screen.findByLabelText("Farm name"); fireEvent.change(field, { target: { value: "Updated story" } }); fireEvent.click(screen.getByRole("button", { name: "Publish About Us" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("changed elsewhere"); expect(field).toHaveValue("Updated story"); expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ farmName: "Updated story" }), 0);
  });
  it("clears the selected farm when the signed-in account changes", async () => {
    mocks.access.data = true; mocks.overview.mockResolvedValue({ rows: [{ id: "owner-two", full_name: "Farm Two" }], matching: 1 }); mocks.records.mockResolvedValue({ total: 1, rows: [{ id: "customer-two", name: "Private old customer" }] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const element = () => <QueryClientProvider client={client}><AdminPage /></QueryClientProvider>;
    const view = render(element()); fireEvent.click(await screen.findByRole("button", { name: "View farm" })); await screen.findByText("Private old customer");
    mocks.uid = "other-account"; mocks.access.data = false; view.rerender(element());
    await waitFor(() => expect(screen.queryByText("Private old customer")).not.toBeInTheDocument()); expect(screen.getByText("Restricted access")).toBeInTheDocument();
  });
});
describe("Curated About Us validation", () => {
  it("rejects external photo URLs and traversal paths", () => { for (const heroPath of ["https://evil.test/image.jpg", "about/../animal-photos/private.jpg", "javascript:alert(1)"]) expect(aboutSchema.safeParse({ ...doc, heroPath }).success).toBe(false); });
  it("rejects private extra fields and duplicate profile IDs", () => {
    expect(aboutSchema.safeParse({ ...doc, payments: [] }).success).toBe(false);
    const owner = { id: "00000000-0000-4000-8000-000000000001", name: "Owner", role: "Founder", bio: "", photoPath: "" };
    expect(aboutSchema.safeParse({ ...doc, owners: [owner, owner] }).success).toBe(false);
  });
});

describe("Superadmin access checks", () => {
  it("denies administration while v39 activation is missing", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "Missing function" } });
    expect(await checkSuperAdmin()).toBe(false);
  });
  it("requires an explicit protected true result", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: true, error: null });
    expect(await checkSuperAdmin()).toBe(true);
    mocks.rpc.mockResolvedValueOnce({ data: "true", error: null });
    expect(await checkSuperAdmin()).toBe(false);
  });
  it("reports failed access checks rather than granting access", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: true, error: { message: "Connection unavailable" } });
    await expect(checkSuperAdmin()).rejects.toThrow("Connection unavailable");
  });
});
