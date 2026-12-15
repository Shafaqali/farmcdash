import { createFileRoute } from "@tanstack/react-router";
import { LegalPage } from "@/components/LegalPage";

export const Route = createFileRoute("/terms-conditions")({
  component: () => <LegalPage kind="terms" />,
  head: () => ({
    meta: [
      { title: "Terms & Conditions — Star Goats Farm" },
      { name: "description", content: "Read the published Terms & Conditions for Star Goats Farm." },
      { property: "og:title", content: "Terms & Conditions — Star Goats Farm" },
      { property: "og:description", content: "Read the published Terms & Conditions for Star Goats Farm." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});
