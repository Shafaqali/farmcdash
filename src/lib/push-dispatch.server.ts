import { dispatchCustomerFcm, nativeFcmConfigured } from "./customer-fcm.server";
import { handleWebPushDispatch } from "./web-push.server";

/** Only called after the route has verified the managed scheduler credential. */
export async function handleAuthenticatedPushDispatch(request: Request) {
  let native;
  try {
    const result = await dispatchCustomerFcm();
    native = { ...result, status: !result.configured ? "not-configured" :
      "retry" in result && result.retry > 0 ? "retrying" : "ok" };
  } catch {
    console.error("Native push dispatch failed; queue leases remain retryable");
    native = { configured: nativeFcmConfigured(), status: "failed",
      error: "Native push queue or acknowledgement failed; delivery is not confirmed." };
  }

  // Always run browser delivery, including when native configuration or acknowledgement fails.
  const webResponse = await handleWebPushDispatch(request, true);
  const webData = await webResponse.json();
  const nativeHealthy = native.status === "ok";
  return Response.json({
    ...webData,
    native,
    webPush: { ...webData, status: webResponse.ok ? "ok" : "failed", statusCode: webResponse.status },
  }, {
    status: !webResponse.ok ? webResponse.status : nativeHealthy ? webResponse.status : 503,
    headers: { "Cache-Control": "no-store" },
  });
}