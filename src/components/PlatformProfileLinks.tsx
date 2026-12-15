import { Link } from "@tanstack/react-router";
import { ChevronRight, Info, ShieldCheck, Shield, FileText } from "lucide-react";
import { useSuperAdmin } from "@/lib/platform-admin";

export function PlatformProfileLinks() {
  const access = useSuperAdmin();
  return <section className="divide-y overflow-hidden rounded-2xl border bg-card" aria-label="About and administration">
    <Link to="/about" className="flex min-h-16 items-center gap-3 px-5 py-4"><Info className="h-5 w-5 text-primary" /><span className="flex-1 text-sm font-semibold">About us</span><ChevronRight className="h-4 w-4 text-muted-foreground" /></Link>
    <Link to="/privacy-policy" className="flex min-h-16 items-center gap-3 px-5 py-4"><Shield className="h-5 w-5 text-primary" /><span className="flex-1 text-sm font-semibold">Privacy Policy</span><ChevronRight className="h-4 w-4 text-muted-foreground" /></Link>
    <Link to="/terms-conditions" className="flex min-h-16 items-center gap-3 px-5 py-4"><FileText className="h-5 w-5 text-primary" /><span className="flex-1 text-sm font-semibold">Terms &amp; Conditions</span><ChevronRight className="h-4 w-4 text-muted-foreground" /></Link>
    {access.data && <Link to="/admin" className="flex min-h-16 items-center gap-3 px-5 py-4"><ShieldCheck className="h-5 w-5 text-primary" /><span className="flex-1"><span className="block text-sm font-semibold">Superadmin dashboard</span><span className="text-xs text-muted-foreground">All farms, About Us and legal pages</span></span><ChevronRight className="h-4 w-4 text-muted-foreground" /></Link>}
    {access.error && <div className="p-4 text-xs text-muted-foreground">Administration access could not be checked. <button className="font-semibold underline" onClick={() => void access.refetch()}>Retry</button></div>}
  </section>;
}
