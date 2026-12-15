import { createFileRoute } from "@tanstack/react-router";
import { LegalPage } from "@/components/LegalPage";

export const Route = createFileRoute("/privacy-policy")({
  component: () => <LegalPage kind="privacy" />,
  head: () => ({
    meta: [
      { title: "Privacy Policy — Star Goats Farm" },
      { name: "description", content: "Read the published Privacy Policy for Star Goats Farm." },
      { property: "og:title", content: "Privacy Policy — Star Goats Farm" },
      { property: "og:description", content: "Read the published Privacy Policy for Star Goats Farm." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});
