import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

export const Route = createFileRoute("/api/public/web-push-dispatch")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;
        // Android customer wake signals share this schedule; a failure never blocks web push.
        try {
          await (await import("@/lib/customer-fcm.server")).dispatchCustomerFcm();
        } catch {
          console.error("Native push dispatch failed; it will retry on the next run");
        }
        return (await import("@/lib/web-push.server")).handleWebPushDispatch(request, true);
      },
    },
  },
});
