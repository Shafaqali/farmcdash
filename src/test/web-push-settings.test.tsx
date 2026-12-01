import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  uid: "account-a",
  status: vi.fn(),
  enable: vi.fn(),
  disable: vi.fn(),
  permission: vi.fn(),
  support: null as string | null,
}));
vi.mock("@/lib/farm-data", () => ({ useFarm: () => ({ uid: mocks.uid, authReady: true }) }));
vi.mock("@/lib/web-push", () => ({
  webPushSupport: () => mocks.support,
  webPushStatus: mocks.status,
  enableWebPush: mocks.enable,
  disableWebPush: mocks.disable,
  reconcileWebPush: vi.fn(),
  restorePushDestination: vi.fn(),
}));
import { WebPushSettings } from "@/components/WebPushSettings";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.uid = "account-a";
  mocks.support = null;
  mocks.status.mockResolvedValue({ enabled: false, message: "Disabled" });
  mocks.enable.mockResolvedValue(undefined);
  mocks.disable.mockResolvedValue({ pending: false, browserFailed: false });
  mocks.permission.mockResolvedValue("granted");
  Object.defineProperty(window, "Notification", {
    value: { permission: "default", requestPermission: mocks.permission },
    configurable: true,
  });
});
afterEach(cleanup);
it("requests permission only from an explicit enable click", async () => {
  render(<WebPushSettings />);
  const enable = await screen.findByRole("button", { name: "Enable notifications" });
  await waitFor(() => expect(enable).not.toBeDisabled());
  expect(mocks.permission).not.toHaveBeenCalled();
  fireEvent.click(enable);
  await screen.findByText("Notifications enabled on this browser.");
  expect(mocks.permission).toHaveBeenCalledOnce();
});
it("shows unsupported and installation guidance without prompting", () => {
  mocks.support = "Add this site to the Home Screen";
  render(<WebPushSettings />);
  expect(screen.getByText(mocks.support)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Enable notifications" })).toBeNull();
  expect(mocks.permission).not.toHaveBeenCalled();
});
it("shows an offline disable as locally disabled with pending server removal", async () => {
  mocks.disable.mockResolvedValue({ pending: true, browserFailed: false });
  render(<WebPushSettings />);
  fireEvent.click(await screen.findByRole("button", { name: "Disable notifications" }));
  await screen.findByText(/Disabled on this browser. Server removal will retry/);
});
it("does not present failed server setup as enabled", async () => {
  mocks.status.mockRejectedValue(new Error("Configure Web Push on the server"));
  render(<WebPushSettings />);
  await screen.findByText("Configure Web Push on the server");
  expect(screen.getByRole("button", { name: "Enable notifications" })).toBeDisabled();
  expect(mocks.permission).not.toHaveBeenCalled();
});
it("ignores a previous account's delayed status response", async () => {
  let finish!: (value: unknown) => void;
  mocks.status.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<WebPushSettings />);
  mocks.uid = "account-b";
  view.rerender(<WebPushSettings />);
  await screen.findByText("Disabled");
  finish({ enabled: true, message: "Old account enabled" });
  await waitFor(() => expect(screen.queryByText("Old account enabled")).toBeNull());
  expect(screen.getByRole("button", { name: "Enable notifications" })).not.toBeDisabled();
});
