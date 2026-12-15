import { Link } from "@tanstack/react-router";

export function LegalLinks() {
  return <nav aria-label="Legal information" className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 py-4 text-xs font-medium text-muted-foreground"><Link to="/privacy-policy" className="underline underline-offset-4">Privacy Policy</Link><Link to="/terms-conditions" className="underline underline-offset-4">Terms &amp; Conditions</Link></nav>;
}
