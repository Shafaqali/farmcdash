import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ read: vi.fn(), admin: vi.fn(), save: vi.fn(), rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("@/lib/farm-data", () => ({ fmtDate: (value: string) => value }));
vi.mock("@/components/LegalLinks", () => ({ LegalLinks: () => <nav aria-label="Legal information"><a href="/privacy-policy">Privacy Policy</a><a href="/terms-conditions">Terms &amp; Conditions</a></nav> }));
vi.mock("@/lib/legal-pages", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/legal-pages")>(), readLegalPage: mocks.read, adminReadLegalPage: mocks.admin, saveLegalPage: mocks.save }));
import { LegalPage } from "@/components/LegalPage";
import { LegalEditor } from "@/components/LegalEditor";
import { legalSchema, validLegalDate, validateLegalDocument } from "@/lib/legal-pages";
const section = { id: "00000000-0000-4000-8000-000000000001", heading: "Contact", body: "Contact the farm." };
const document = { title: "Privacy Policy", effectiveDate: "2026-12-16", introduction: "Private draft introduction", sections: [section] };
const record = { draft: document, revision: 0, published: null, published_revision: null, published_at: null, updated_at: "2026-12-16" };
function wrapped(node: React.ReactNode) { return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>; }
beforeEach(() => { vi.resetAllMocks(); mocks.admin.mockResolvedValue(record); mocks.save.mockImplementation(async (_kind, doc, revision, action) => ({ ...record, draft: doc, revision: revision + 1, published: action === "publish" ? doc : null, published_revision: action === "publish" ? revision + 1 : null })); });
afterEach(cleanup);
describe("Legal page publication", () => {
  it("does not invent policy text before the first publication", async () => {
    mocks.read.mockResolvedValue({ document: null, revision: null, published_at: null }); render(wrapped(<LegalPage kind="privacy" />));
    expect(await screen.findByText(/has not been published yet/)).toBeInTheDocument(); expect(screen.queryByText("Private draft introduction")).not.toBeInTheDocument();
  });
  it("renders published text safely without executing HTML", async () => {
    mocks.read.mockResolvedValue({ document: { ...document, introduction: "<script>malicious()</script>" }, revision: 2, published_at: "2026-12-16" });
    const view = render(wrapped(<LegalPage kind="terms" />)); expect(await screen.findByText("<script>malicious()</script>")).toBeInTheDocument(); expect(view.container.querySelector("script")).toBeNull(); expect(mocks.read).toHaveBeenCalledWith("terms");
  });
  it("distinguishes Save draft from an explicit Publish", async () => {
    render(wrapped(<LegalEditor uid="admin-one" kind="privacy" />)); const introduction = await screen.findByLabelText("Introduction");
    fireEvent.change(introduction, { target: { value: "Revised content" } }); fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByText(/Draft saved/); expect(mocks.save).toHaveBeenLastCalledWith("privacy", expect.objectContaining({ introduction: "Revised content" }), 0, "draft");
    fireEvent.click(screen.getByRole("button", { name: "Publish page" })); await screen.findByText(/Everyone can view/);
    expect(mocks.save).toHaveBeenLastCalledWith("privacy", expect.any(Object), 1, "publish");
  });
  it("preserves edits on a revision conflict", async () => {
    mocks.save.mockRejectedValue(new Error("This page changed elsewhere. Reload before saving."));
    render(wrapped(<LegalEditor uid="admin-one" kind="privacy" />)); const field = await screen.findByLabelText("Page title"); fireEvent.change(field, { target: { value: "My policy" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" })); expect(await screen.findByRole("alert")).toHaveTextContent("changed elsewhere"); expect(field).toHaveValue("My policy");
  });
  it("previews and reorders sections before publication", async () => {
    mocks.admin.mockResolvedValue({ ...record, draft: { ...document, sections: [section, { ...section, id: "00000000-0000-4000-8000-000000000002", heading: "Second", body: "Second text" }] } });
    render(wrapped(<LegalEditor uid="admin-one" kind="privacy" />)); await screen.findByLabelText("Page title");
    fireEvent.click(screen.getByRole("button", { name: "Move section 2 up" })); expect(screen.getByLabelText("Section 1 heading")).toHaveValue("Second");
    fireEvent.click(screen.getByRole("button", { name: "Preview page" })); expect(screen.getByText("Unpublished preview")).toBeInTheDocument(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("discards unsaved edits when reloading an unchanged saved revision", async () => {
    render(wrapped(<LegalEditor uid="admin-one" kind="privacy" />)); const title = await screen.findByLabelText("Page title");
    fireEvent.change(title, { target: { value: "Unsaved replacement" } });
    fireEvent.click(screen.getByRole("button", { name: "Reload saved draft (discard unsaved edits)" }));
    await waitFor(() => expect(screen.getByLabelText("Page title")).toHaveValue("Privacy Policy"));
  });
  it("discards the previous editor's private text when account identity changes", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const node = (uid: string) => <QueryClientProvider client={client}><LegalEditor uid={uid} kind="privacy" /></QueryClientProvider>;
    const view = render(node("admin-one")); await screen.findByDisplayValue("Private draft introduction");
    mocks.admin.mockRejectedValue(new Error("Superadmin access required")); view.rerender(node("owner-two"));
    await waitFor(() => expect(screen.queryByDisplayValue("Private draft introduction")).not.toBeInTheDocument()); expect(await screen.findByRole("alert")).toHaveTextContent("Superadmin access required");
  });
});
describe("Legal content validation", () => {
  it("permits incomplete drafts but requires complete publication", () => {
    const draft = { ...document, effectiveDate: "", sections: [{ ...section, heading: "", body: "" }] };
    expect(validateLegalDocument(draft, "draft")).toBeDefined(); expect(() => validateLegalDocument(draft, "publish")).toThrow("effective date");
    expect(() => validateLegalDocument({ ...draft, effectiveDate: "2026-12-16" }, "publish")).toThrow("Complete every section");
  });
  it("validates real calendar dates and duplicate sections", () => {
    expect(validLegalDate("2026-02-31")).toBe(false); expect(validLegalDate("2028-02-29")).toBe(true);
    expect(legalSchema.safeParse({ ...document, sections: [section, section] }).success).toBe(false);
    expect(legalSchema.safeParse({ ...document, customers: [] }).success).toBe(false);
  });
});
