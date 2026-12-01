import { createFileRoute } from "@tanstack/react-router";
const handle = async ({ request }: { request: Request }) =>
  (await import("@/lib/web-push.server")).handleWebPush(request);
export const Route = createFileRoute("/api/public/web-push")({
  server: { handlers: { GET: handle, POST: handle, PATCH: handle, DELETE: handle } },
});
