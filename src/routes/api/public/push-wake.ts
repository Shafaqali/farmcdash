import { createFileRoute } from "@tanstack/react-router";

/** Called by the database right after a customer notification commits. */
export const Route = createFileRoute("/api/public/push-wake")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticatePushWake } = await import("@/lib/push-wake.server");
        const authFailure = await authenticatePushWake(request);
        if (authFailure) return authFailure;
        return (await import("@/lib/push-dispatch.server")).handleAuthenticatedPushDispatch(request);
      },
    },
  },
});
