import { useCallback, useEffect, useState, useRef } from "react";
import { useFarm } from "@/lib/farm-data";
import {
  disableWebPush,
  enableWebPush,
  reconcileWebPush,
  webPushStatus,
  webPushSupport,
  restorePushDestination,
} from "@/lib/web-push";
import { Button } from "@/components/ui/button";
export function WebPushSettings() {
  const { uid } = useFarm();
  const [message, setMessage] = useState("Checking notification setup..."),
    [enabled, setEnabled] = useState(false),
    [busy, setBusy] = useState(false),
    [supported, setSupported] = useState(false),
    [verified, setVerified] = useState(false);
  const account = useRef(uid);
  account.current = uid;
  const read = useRef(0);
  const invalidateRead = useCallback(() => {
    ++read.current;
  }, []);
  const refresh = useCallback(async () => {
    if (!uid) return;
    const request = ++read.current;
    const reason = webPushSupport();
    setSupported(!reason);
    if (reason) {
      setMessage(reason);
      return;
    }
    try {
      const status = await webPushStatus(uid);
      if (account.current !== uid || request !== read.current) return;
      setEnabled(status.enabled);
      setVerified(!("setupReady" in status) || status.setupReady !== false);
      setMessage(status.message);
    } catch (error) {
      if (account.current !== uid || request !== read.current) return;
      setVerified(false);
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not verify notifications. Retry when online.",
      );
    }
  }, [uid]);
  useEffect(() => {
    setBusy(false);
    setEnabled(false);
    setVerified(false);
    let active = true;
    const run = () => {
      if (active) void refresh();
    };
    run();
    window.addEventListener("focus", run);
    window.addEventListener("online", run);
    navigator.serviceWorker?.addEventListener("message", run);
    document.addEventListener("visibilitychange", run);
    return () => {
      active = false;
      invalidateRead();
      window.removeEventListener("focus", run);
      window.removeEventListener("online", run);
      navigator.serviceWorker?.removeEventListener("message", run);
      document.removeEventListener("visibilitychange", run);
    };
  }, [refresh, invalidateRead]);
  return (
    <section aria-label="Web push notifications" className="space-y-3">
      <p role="status" className="text-sm">
        {message}
      </p>
      {supported && (
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={busy || enabled || !uid || !verified}
            onClick={() => {
              // Request immediately within the user's click; no automatic/repeated prompts.
              const permission =
                Notification.permission === "default"
                  ? Notification.requestPermission()
                  : Promise.resolve(Notification.permission);
              setBusy(true);
              void enableWebPush(uid!, permission)
                .then(() => {
                  if (account.current !== uid) return;
                  setEnabled(true);
                  setMessage("Notifications enabled on this browser.");
                })
                .catch((error) => {
                  if (account.current !== uid) return;
                  setEnabled(false);
                  setMessage(
                    error instanceof Error ? error.message : "Could not enable notifications.",
                  );
                })
                .finally(() => {
                  if (account.current === uid) setBusy(false);
                });
            }}
          >
            Enable notifications
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void disableWebPush()
                .then((result) => {
                  if (account.current !== uid) return;
                  setEnabled(false);
                  setMessage(
                    result.browserFailed
                      ? "Alerts are blocked locally. Browser unsubscribe failed; retry Disable."
                      : result.pending
                        ? "Disabled on this browser. Server removal will retry when online."
                        : "Notifications disabled on this browser.",
                  );
                })
                .catch((error) =>
                  setMessage(
                    error instanceof Error ? error.message : "Could not disable notifications.",
                  ),
                )
                .finally(() => {
                  if (account.current === uid) setBusy(false);
                });
            }}
          >
            Disable notifications
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => void refresh()}>
            Refresh status
          </Button>
        </div>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        Supported browsers can deliver alerts after the tab or PWA closes. Offline devices,
        force-stopped browsers and battery restrictions can delay delivery. This setting applies
        only to this browser.
      </p>
    </section>
  );
}
export function WebPushBridge() {
  const { uid, authReady } = useFarm();
  useEffect(() => {
    if (!authReady) return;
    if (uid) restorePushDestination();
    void reconcileWebPush(uid).catch(() => {});
    const online = () => void reconcileWebPush(uid).catch(() => {});
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [uid, authReady]);
  return null;
}
