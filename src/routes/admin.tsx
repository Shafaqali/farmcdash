import { createFileRoute } from "@tanstack/react-router";
import { AdminPage } from "@/components/AdminPage";

export const Route = createFileRoute("/admin")({
  component: AdminPage,
  head: () => ({ meta: [{"title": "Superadmin \u2014 Star Goats Farm"}, {"name": "description", "content": "Protected read-only platform administration and public farm story and legal-page publishing."}, {"property": "og:title", "content": "Superadmin \u2014 Star Goats Farm"}, {"property": "og:description", "content": "Protected read-only platform administration and public farm story and legal-page publishing."}, {"property": "og:type", "content": "website"}, {"name": "twitter:card", "content": "summary"}, {"name": "robots", "content": "noindex,nofollow"}] }),
});
