import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight, Building2, ChevronLeft, ChevronRight, RefreshCw, ShieldCheck, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AboutEditor } from "@/components/AboutEditor";
import { LegalEditor } from "@/components/LegalEditor";
import { useFarm, inr, fmtDate } from "@/lib/farm-data";
import { adminDashboard, adminRecords, recordSections, useSuperAdmin, type AdminOwner, type RecordSection } from "@/lib/platform-admin";

export function AdminPage() {
  const { uid } = useFarm();
  const access = useSuperAdmin();
  if (!uid) return <p role="alert">Sign in to continue.</p>;
  if (access.isPending) return <p role="status" className="py-10 text-center">Checking administrator access…</p>;
  if (access.error) return <div role="alert" className="space-y-3 rounded-2xl border p-5"><p>{access.error.message}</p><Button onClick={() => void access.refetch()}>Retry access check</Button></div>;
  if (!access.data) return <div role="alert" className="space-y-3 rounded-2xl border p-6"><ShieldCheck className="h-8 w-8 text-muted-foreground" /><h1 className="text-xl font-bold">Restricted access</h1><p className="text-sm text-muted-foreground">This dashboard is available only to an authorized superadmin.</p><Link to="/about" className="inline-block font-semibold text-primary">View About Us</Link></div>;
  return <AdminWorkspace key={uid} uid={uid} />;
}
function AdminWorkspace({ uid }: { uid: string }) {
  const [tab, setTab] = useState<"dashboard" | "about" | "privacy" | "terms">("dashboard");
  return <div className="space-y-5"><div><p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-primary"><ShieldCheck className="h-4 w-4" />Platform administration</p><h1 className="mt-2 text-3xl font-bold">Superadmin dashboard</h1><p className="mt-2 text-sm leading-6 text-muted-foreground">View every farm and its customers. Publish the farm story from one place.</p></div><div className="grid grid-cols-2 gap-2 rounded-2xl bg-muted p-1.5" aria-label="Administration sections"><Button className="h-auto min-h-11 min-w-0 whitespace-normal rounded-xl px-2 py-2 text-xs sm:text-sm" variant={tab === "dashboard" ? "default" : "ghost"} onClick={() => setTab("dashboard")}>All farms</Button><Button className="h-auto min-h-11 min-w-0 whitespace-normal rounded-xl px-2 py-2 text-xs sm:text-sm" variant={tab === "about" ? "default" : "ghost"} onClick={() => setTab("about")}>About Us editor</Button><Button className="h-auto min-h-11 min-w-0 whitespace-normal rounded-xl px-2 py-2 text-xs sm:text-sm" variant={tab === "privacy" ? "default" : "ghost"} onClick={() => setTab("privacy")}>Privacy Policy</Button><Button className="h-auto min-h-11 min-w-0 whitespace-normal rounded-xl px-2 py-2 text-xs sm:text-sm" variant={tab === "terms" ? "default" : "ghost"} onClick={() => setTab("terms")}>Terms &amp; Conditions</Button></div>{tab === "dashboard" ? <Dashboard uid={uid} /> : tab === "about" ? <AboutEditor uid={uid} /> : <LegalEditor key={tab} uid={uid} kind={tab} />}</div>;
}
function Search({ onSearch, placeholder }: { onSearch: (term: string) => void; placeholder: string }) {
  const [input, setInput] = useState("");
  return <form className="flex gap-2" onSubmit={event => { event.preventDefault(); onSearch(input.trim()); }}><Input type="search" maxLength={100} value={input} onChange={event => setInput(event.target.value)} placeholder={placeholder} aria-label={placeholder} className="min-w-0 flex-1 rounded-xl" /><Button type="submit" variant="outline" className="rounded-xl">Search</Button></form>;
}
function Pagination({ page, total, onChange }: { page: number; total: number; onChange: (page: number) => void }) {
  return <div className="flex items-center justify-between gap-2 border-t pt-4"><Button variant="outline" size="sm" disabled={page === 0} onClick={() => onChange(page - 1)}><ChevronLeft className="h-4 w-4" />Previous</Button><span className="text-xs text-muted-foreground">Page {page + 1} of {Math.max(1, Math.ceil(total / 20))}</span><Button variant="outline" size="sm" disabled={(page + 1) * 20 >= total} onClick={() => onChange(page + 1)}>Next<ChevronRight className="h-4 w-4" /></Button></div>;
}
function Dashboard({ uid }: { uid: string }) {
  const [search, setSearch] = useState(""); const [page, setPage] = useState(0);
  const [owner, setOwner] = useState<AdminOwner | null>(null);
  const query = useQuery({ queryKey: ["superadmin-dashboard", uid, search, page], queryFn: () => adminDashboard(search, page) });
  const data = query.data;
  if (owner) return <FarmRecords key={owner.id} uid={uid} owner={owner} onBack={() => setOwner(null)} />;
  return <div className="space-y-5"><div className="flex justify-end"><Button variant="ghost" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw className="h-4 w-4" />Refresh</Button></div>
    {query.isPending && <p role="status">Loading platform overview…</p>}{query.error && <p role="alert" className="text-sm text-destructive">{query.error.message}</p>}
    {data && <><section aria-label="Platform totals" className="grid grid-cols-2 gap-3">{[{ label: "Farm owners", value: data.owners }, { label: "Customers", value: data.customers }, { label: "Animals", value: data.animals }, { label: "Active animals", value: data.active_animals }, { label: "Customer logins", value: data.customer_logins }, { label: "Recorded receipts", value: inr(data.receipts_total) }].map(stat => <article key={stat.label} className="min-w-0 rounded-2xl border bg-card p-4"><p className="text-xs font-semibold text-muted-foreground">{stat.label}</p><p className="mt-2 break-words text-2xl font-bold tabular-nums">{stat.value}</p></article>)}</section><p className="text-xs leading-5 text-muted-foreground">Customer records and login accounts are counted separately. Recorded receipts show payment entries, not outstanding balances or revenue.</p></>}
    <section className="space-y-4"><h2 className="flex items-center gap-2 text-xl font-bold"><Building2 className="h-5 w-5 text-primary" />Farm directory</h2><Search placeholder="Search owner name, code or email" onSearch={term => { setSearch(term); setPage(0); }} />{data && <p className="text-xs text-muted-foreground">{data.matching} matching farm owners</p>}
      {data?.rows.map(farm => <article key={farm.id} className="rounded-2xl border bg-card p-5"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-xs font-semibold text-primary">{farm.user_code || "Farm owner"}</p><h3 className="mt-1 break-words text-lg font-bold">{farm.full_name || "Unnamed owner"}</h3><p className="mt-1 break-all text-xs text-muted-foreground">{farm.email}</p>{farm.phone && <p className="mt-1 text-xs text-muted-foreground">{farm.phone}</p>}</div><Building2 className="h-7 w-7 shrink-0 text-primary/40" /></div><div className="mt-4 flex flex-wrap gap-2 text-xs"><span className="rounded-lg bg-muted px-3 py-2">{farm.customers} customers</span><span className="rounded-lg bg-muted px-3 py-2">{farm.animals} animals</span><span className="rounded-lg bg-muted px-3 py-2">{farm.customer_logins} linked logins</span></div><div className="mt-4 flex items-center justify-between gap-2"><p className="text-xs text-muted-foreground">Joined {fmtDate(farm.created_at)}</p><Button size="sm" variant="outline" onClick={() => setOwner(farm)}>View farm<ArrowUpRight className="h-4 w-4" /></Button></div></article>)}
      {data && !data.rows.length && <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">No farms match this search.</p>}{data && <Pagination page={page} total={data.matching} onChange={setPage} />}
    </section>
  </div>;
}
const labels: Record<string, string> = { id: "Record ID", name: "Name", animal_id: "Animal ID", kg: "Weight (kg)", date: "Date", next_due: "Next due", period_start: "Care period", amount: "Payment amount", monthly_charge: "Monthly care charge", login_linked: "Login linked" };
function display(value: unknown): string { if (value === null || value === "") return "Not recorded"; if (typeof value === "boolean") return value ? "Yes" : "No"; if (typeof value === "object") return JSON.stringify(value); return String(value); }
function FarmRecords({ uid, owner, onBack }: { uid: string; owner: AdminOwner; onBack: () => void }) {
  const [section, setSection] = useState<RecordSection>("customers"); const [page, setPage] = useState(0); const [search, setSearch] = useState("");
  const query = useQuery({ queryKey: ["superadmin-records", uid, owner.id, section, page, search], queryFn: () => adminRecords(owner.id, section, page, search) });
  return <section className="space-y-4"><Button variant="ghost" onClick={onBack}><ArrowLeft className="h-4 w-4" />All farms</Button><div className="rounded-2xl border bg-card p-5"><p className="text-xs font-bold text-primary">Read-only farm records · {owner.user_code}</p><h2 className="mt-1 break-words text-2xl font-bold">{owner.full_name || "Farm owner"}</h2><p className="mt-1 break-all text-sm text-muted-foreground">{owner.email}</p></div><div className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label="Farm record types">{recordSections.map(tab => <Button key={tab} variant={section === tab ? "default" : "outline"} className="capitalize" onClick={() => { setSection(tab); setPage(0); setSearch(""); }}>{tab}</Button>)}</div><Search key={section} placeholder={`Search ${section}`} onSearch={term => { setSearch(term); setPage(0); }} /><div className="flex items-center justify-between"><p className="flex items-center gap-2 text-sm font-semibold"><Users className="h-4 w-4 text-primary" />{query.data?.total ?? "…"} records</p><Button size="sm" variant="ghost" disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw className="h-4 w-4" />Refresh</Button></div>
    {query.isPending && <p role="status">Loading farm records…</p>}{query.error && <p role="alert" className="text-sm text-destructive">{query.error.message}</p>}
    {query.data?.rows.map((row, index) => <article key={String(row["id"] ?? index)} className="rounded-2xl border bg-card p-4"><dl className="divide-y">{Object.entries(row).map(([key, value]) => <div key={key} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-2.5 text-sm"><dt className="break-words font-semibold text-muted-foreground">{labels[key] ?? key.replace(/_/g, " ").replace(/^./, letter => letter.toUpperCase())}</dt><dd className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{["amount", "monthly_charge"].includes(key) && typeof value === "number" ? inr(value) : display(value)}</dd></div>)}</dl></article>)}
    {query.data && !query.data.rows.length && <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">No {section} found.</p>}{query.data && <Pagination page={page} total={query.data.total} onChange={setPage} />}
  </section>;
}
