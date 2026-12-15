import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ sign: vi.fn(), uid: "admin-one" as string | null }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { storage: { from: () => ({ createSignedUrl: mocks.sign }) } } }));
vi.mock("@/lib/farm-data", () => ({ useFarm: () => ({ uid: mocks.uid }) }));
import { AboutPhoto } from "@/components/AboutPhoto";
import { signAboutPhoto } from "@/lib/platform-admin";
const path = "about/00000000-0000-4000-8000-000000000001.webp";
beforeEach(() => { vi.resetAllMocks(); mocks.uid = "admin-one"; });
afterEach(cleanup);
describe("Private About Us photos", () => {
  it("uses an expiring signed URL instead of requiring a public bucket", async () => {
    mocks.sign.mockResolvedValue({ data: { signedUrl: "https://photos.test/signed?token=temporary" }, error: null });
    expect(await signAboutPhoto(path)).toContain("token=temporary"); expect(mocks.sign).toHaveBeenCalledWith(path, 600);
  });
  it("rejects external paths without contacting Storage", async () => { await expect(signAboutPhoto("https://evil.test/photo.jpg")).rejects.toThrow("Invalid"); expect(mocks.sign).not.toHaveBeenCalled(); });
  it("shows a clear failure and allows a retry", async () => {
    mocks.sign.mockResolvedValueOnce({ data: null, error: { message: "Denied" } }).mockResolvedValue({ data: { signedUrl: "https://photos.test/recovered" }, error: null });
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><AboutPhoto path={path} alt="Farm cover" /></QueryClientProvider>);
    // Hook retries once automatically; a subsequent failed image load still has a manual retry.
    const photo = await screen.findByAltText("Farm cover", {}, { timeout: 4000 });
    fireEvent.error(photo); expect(screen.getByText("Photo unavailable")).toBeInTheDocument(); expect(screen.getByRole("button", { name: "Retry photo" })).toBeInTheDocument();
  });
  it("does not reuse an administrator's draft link after account switching", async () => {
    mocks.sign.mockResolvedValue({ data: { signedUrl: "https://photos.test/admin-draft" }, error: null });
    const client = new QueryClient();
    const element = () => <QueryClientProvider client={client}><AboutPhoto path={path} alt="Draft photo" /></QueryClientProvider>;
    const view = render(element()); await screen.findByAltText("Draft photo");
    mocks.uid = null; mocks.sign.mockImplementation(() => new Promise(() => {})); view.rerender(element());
    expect(screen.queryByAltText("Draft photo")).not.toBeInTheDocument(); expect(screen.getByRole("status")).toHaveTextContent("Loading photo");
  });
});
