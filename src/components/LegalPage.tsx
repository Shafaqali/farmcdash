import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CalendarDays, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LegalLinks } from "@/components/LegalLinks";
import { legalTitle, readLegalPage, type LegalDocument, type LegalKind } from "@/lib/legal-pages";
import { fmtDate } from "@/lib/farm-data";

export function LegalDocumentView({ document, draft = false }: { document: LegalDocument; draft?: boolean }) {
  return <article className="overflow-hidden rounded-3xl border bg-card">
    <div className="space-y-4 border-b p-5 sm:p-7"><p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-primary"><FileText className="h-4 w-4" />{draft ? "Unpublished preview" : "Legal information"}</p><h1 className="break-words text-3xl font-bold leading-tight">{document.title}</h1>{document.effectiveDate && <p className="flex items-center gap-2 text-xs text-muted-foreground"><CalendarDays className="h-4 w-4" />Effective {fmtDate(document.effectiveDate)}</p>}</div>
    <div className="space-y-7 p-5 sm:p-7">{document.introduction && <p className="whitespace-pre-wrap break-words text-sm leading-7 text-muted-foreground [overflow-wrap:anywhere]">{document.introduction}</p>}
      {document.sections.map((section, index) => <section key={section.id} className="space-y-3"><h2 className="flex items-start gap-3 text-lg font-bold"><span className="mt-0.5 rounded-lg bg-secondary px-2 py-1 text-xs font-bold tabular-nums text-primary">{String(index + 1).padStart(2, "0")}</span><span className="min-w-0 break-words">{section.heading || "Untitled section"}</span></h2><p className="whitespace-pre-wrap break-words text-sm leading-7 text-muted-foreground [overflow-wrap:anywhere]">{section.body || (draft ? "Section text has not been added." : "")}</p></section>)}
    </div>
  </article>;
}
export function LegalPage({ kind }: { kind: LegalKind }) {
  const query = useQuery({ queryKey: ["legal-public", kind], queryFn: () => readLegalPage(kind), staleTime: 0 });
  return <div className="space-y-5 pb-4"><Button variant="ghost" size="sm" onClick={() => { if (window.history.length > 1) window.history.back(); else window.location.assign("/"); }}><ArrowLeft className="h-4 w-4" />Back</Button>
    {query.isPending && <p role="status" className="py-12 text-center text-muted-foreground">Loading {legalTitle(kind)}…</p>}
    {query.error && <div role="alert" className="space-y-3 rounded-2xl border bg-card p-5"><h1 className="text-xl font-bold">{legalTitle(kind)}</h1><p className="text-sm text-muted-foreground">This page is temporarily unavailable. Please try again.</p><Button variant="outline" onClick={() => void query.refetch()}>Retry</Button></div>}
    {query.data && (query.data.document ? <><LegalDocumentView document={query.data.document} /><p className="text-center text-xs text-muted-foreground">Published version {query.data.revision}</p></> : <section className="space-y-3 rounded-3xl border bg-card p-6"><h1 className="text-2xl font-bold">{legalTitle(kind)}</h1><p className="text-sm leading-6 text-muted-foreground">This page has not been published yet. Please check back later.</p></section>)}
    <LegalLinks />
  </div>;
}
