import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Eye, Plus, Save, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LegalDocumentView } from "@/components/LegalPage";
import { adminReadLegalPage, legalTitle, saveLegalPage, type LegalAdminRecord, type LegalDocument, type LegalKind } from "@/lib/legal-pages";

export function LegalEditor({ uid, kind }: { uid: string; kind: LegalKind }) {
  const [reloadKey, setReloadKey] = useState(0);
  const query = useQuery({ queryKey: ["legal-editor", uid, kind], queryFn: () => adminReadLegalPage(kind), refetchOnWindowFocus: false });
  if (query.isPending) return <p role="status">Loading {legalTitle(kind)} editor…</p>;
  if (query.error) return <div role="alert" className="space-y-3 rounded-2xl border p-5"><p>{query.error.message}</p><Button variant="outline" onClick={() => void query.refetch()}>Retry</Button></div>;
  return <Editor key={`${uid}:${kind}:${query.data.revision}:${reloadKey}`} kind={kind} initial={query.data} reload={() => { void query.refetch().then(() => setReloadKey(value => value + 1)); }} />;
}
function Editor({ kind, initial, reload }: { kind: LegalKind; initial: LegalAdminRecord; reload: () => void }) {
  const [document, setDocument] = useState<LegalDocument>(initial.draft);
  const [record, setRecord] = useState(initial);
  const [busy, setBusy] = useState(false); const [preview, setPreview] = useState(false);
  const [error, setError] = useState(""); const [message, setMessage] = useState("");
  const alive = useRef(true); const saving = useRef(false);
  const queries = useQueryClient();
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const change = (next: LegalDocument) => { setDocument(next); setMessage(""); };
  const save = async (action: "draft" | "publish") => {
    if (saving.current) return; saving.current = true; setBusy(true); setError(""); setMessage("");
    try {
      const saved = await saveLegalPage(kind, document, record.revision, action);
      if (!alive.current) return;
      setRecord(saved); setDocument(saved.draft); setMessage(action === "publish" ? `${legalTitle(kind)} published. Everyone can view the updated page.` : "Draft saved. The published page has not changed.");
      if (action === "publish") await queries.invalidateQueries({ queryKey: ["legal-public", kind] });
    } catch (error) { if (alive.current) setError(error instanceof Error ? error.message : "Could not save this page."); }
    finally { saving.current = false; if (alive.current) setBusy(false); }
  };
  const reorder = (index: number, direction: number) => { const next = [...document.sections]; const target = index + direction; if (target < 0 || target >= next.length) return; [next[index], next[target]] = [next[target]!, next[index]!]; change({ ...document, sections: next }); };
  return <form className="space-y-5" onSubmit={event => { event.preventDefault(); void save("draft"); }}>
    <section className="space-y-3 rounded-2xl border bg-card p-5"><h2 className="text-xl font-bold">Edit {legalTitle(kind)}</h2><p className="text-sm leading-6 text-muted-foreground">Write your own page, save a private draft, then publish when ready. Use wording that matches how your farm and app operate. Nothing is published automatically.</p><p className="text-xs text-muted-foreground">Draft revision {record.revision} · {record.published_revision === null ? "Not published" : `Published version ${record.published_revision}`}</p><Button type="button" variant="outline" disabled={busy} onClick={() => setPreview(value => !value)}><Eye className="h-4 w-4" />{preview ? "Continue editing" : "Preview page"}</Button></section>
    {preview ? <LegalDocumentView document={document} draft /> : <fieldset disabled={busy} className="space-y-5 disabled:opacity-70">
      <section className="space-y-4 rounded-2xl border bg-card p-5"><label className="block text-sm font-semibold">Page title<Input className="mt-2 rounded-xl" maxLength={120} value={document.title} onChange={event => change({ ...document, title: event.target.value })} /></label><label className="block text-sm font-semibold">Effective date<Input className="mt-2 min-w-0 rounded-xl" type="date" value={document.effectiveDate} onChange={event => change({ ...document, effectiveDate: event.target.value })} /></label><label className="block text-sm font-semibold">Introduction<Textarea className="mt-2 rounded-xl" rows={5} maxLength={5000} value={document.introduction} onChange={event => change({ ...document, introduction: event.target.value })} /></label><p className="text-xs text-muted-foreground">Plain text and paragraph breaks are preserved. An effective date and completed text are required to publish.</p></section>
      <section className="space-y-4"><h3 className="text-lg font-bold">Page sections</h3>{document.sections.map((section, index) => <div key={section.id} className="space-y-4 rounded-2xl border bg-card p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-bold">Section {index + 1}</h4><div className="flex gap-1"><Button type="button" variant="ghost" size="icon" disabled={index === 0} aria-label={`Move section ${index + 1} up`} onClick={() => reorder(index, -1)}><ArrowUp className="h-4 w-4" /></Button><Button type="button" variant="ghost" size="icon" disabled={index === document.sections.length - 1} aria-label={`Move section ${index + 1} down`} onClick={() => reorder(index, 1)}><ArrowDown className="h-4 w-4" /></Button><Button type="button" variant="ghost" size="icon" aria-label={`Remove section ${index + 1}`} onClick={() => change({ ...document, sections: document.sections.filter(row => row.id !== section.id) })}><Trash2 className="h-4 w-4" /></Button></div></div><label className="block text-sm font-semibold">Section {index + 1} heading<Input className="mt-2 rounded-xl" maxLength={160} value={section.heading} onChange={event => change({ ...document, sections: document.sections.map(row => row.id === section.id ? { ...row, heading: event.target.value } : row) })} /></label><label className="block text-sm font-semibold">Section {index + 1} text<Textarea className="mt-2 rounded-xl" rows={7} maxLength={10000} value={section.body} onChange={event => change({ ...document, sections: document.sections.map(row => row.id === section.id ? { ...row, body: event.target.value } : row) })} /></label></div>)}<Button type="button" variant="outline" disabled={document.sections.length >= 40} onClick={() => change({ ...document, sections: [...document.sections, { id: crypto.randomUUID(), heading: "", body: "" }] })}><Plus className="h-4 w-4" />Add section</Button></section>
    </fieldset>}
    {error && <p role="alert" className="rounded-xl border border-destructive/30 p-4 text-sm text-destructive">{error}</p>}{message && <p role="status" className="rounded-xl border p-4 text-sm font-medium">{message}</p>}
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Button type="button" variant="outline" className="h-12 rounded-xl" disabled={busy} onClick={() => void save("draft")}><Save className="h-4 w-4" />{busy ? "Please wait…" : "Save draft"}</Button><Button type="button" className="h-12 rounded-xl" disabled={busy} onClick={() => void save("publish")}><Send className="h-4 w-4" />{busy ? "Please wait…" : "Publish page"}</Button></div>
    <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={reload}>Reload saved draft (discard unsaved edits)</Button>
  </form>;
}
