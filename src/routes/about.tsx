import { createFileRoute } from "@tanstack/react-router";
import { AboutPage } from "@/components/AboutPage";

export const Route = createFileRoute("/about")({
  component: AboutPage,
  head: () => ({ meta: [{"title": "About us \u2014 Star Goats Farm"}, {"name": "description", "content": "Discover the public farm story, owner introductions and journey of Star Goats Farm."}, {"property": "og:title", "content": "About us \u2014 Star Goats Farm"}, {"property": "og:description", "content": "Discover the public farm story, owner introductions and journey of Star Goats Farm."}, {"property": "og:type", "content": "website"}, {"name": "twitter:card", "content": "summary"}] }),
});
