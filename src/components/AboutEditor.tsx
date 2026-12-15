import { AboutPhoto } from "@/components/AboutPhoto";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { aboutSchema, readAbout, saveAbout, uploadAboutPhoto, type AboutContent, type AboutDocument } from "@/lib/platform-admin";

function TextField({ label, value, onChange, maxLength, multiline = false, required = false, type = "text" }: { label: string; value: string; onChange: (value: string) => void; maxLength: number; multiline?: boolean; required?: boolean; type?: string }) {
  const props = { value, onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(event.target.value), maxLength, required, className: "mt-2 rounded-xl" };
  return <label className="block text-sm font-semibold">{label}{multiline ? <Textarea {...props} rows={4} /> : <Input {...props} type={type} />}</label>;
}
function PhotoField({ label, path, disabled, onChoose, onRemove }: { label: string; path: string; disabled: boolean; onChoose: (file: File) => void; onRemove: () => void }) {
  const [selected, setSelected] = useState<File | null>(null);
  const [localPreview, setLocalPreview] = useState("");
  useEffect(() => { if (!selected) { setLocalPreview(""); return; } const url = URL.createObjectURL(selected); setLocalPreview(url); return () => URL.revokeObjectURL(url); }, [selected]);
  useEffect(() => { setSelected(null); }, [path]);
  useEffect(() => { if (!disabled) setSelected(null); }, [disabled]);
  return <div className="space-y-3 rounded-xl border p-4"><p className="text-sm font-semibold">{label}</p>{path && !localPreview && <AboutPhoto path={path} alt={`${label} preview`} className="max-h-56 w-full rounded-xl object-contain" />}{localPreview && <img src={localPreview} alt={`${label} selected preview`} className="max-h-56 w-full rounded-xl object-contain" />}<label className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border p-3 text-sm font-semibold ${disabled ? "opacity-50" : "hover:bg-muted"}`}><ImagePlus className="h-4 w-4" />{path ? "Replace photo" : "Upload photo"}<input type="file" className="sr-only" aria-label={label} accept="image/jpeg,image/png,image/webp,image/bmp" disabled={disabled} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) { setSelected(file); onChoose(file); } }} /></label>{path && <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => { setSelected(null); onRemove(); }}>Remove from page</Button>}<p className="text-xs text-muted-foreground">Photos use private storage and temporary viewing links. Published photos are visible on About Us. New images resize before upload.</p></div>;
}
export function AboutEditor({ uid }: { uid: string }) {
  const query = useQuery({ queryKey: ["about-editor", uid], queryFn: readAbout, refetchOnWindowFocus: false });
  return <section className="space-y-4">{query.isPending && <p role="status">Loading content editor…</p>}{query.error && <div role="alert"><p>{query.error.message}</p><Button variant="outline" onClick={() => void query.refetch()}>Retry</Button></div>}{query.data && <Editor key={`${uid}:${query.data.revision}`} initial={query.data} onReload={() => void query.refetch()} />}</section>;
}
function Editor({ initial, onReload }: { initial: AboutContent; onReload: () => void }) {
  const queries = useQueryClient();
  const [document, setDocument] = useState<AboutDocument>(initial.document);
  const [revision, setRevision] = useState(initial.revision);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const update = <K extends keyof AboutDocument>(key: K, value: AboutDocument[K]) => { setMessage(""); setDocument(current => ({ ...current, [key]: value })); };
  const photo = async (file: File, apply: (path: string) => void) => {
    if (busy) return; setBusy(true); setError(""); setMessage("");
    try { const path = await uploadAboutPhoto(file); if (alive.current) apply(path); }
    catch (error) { if (alive.current) setError(error instanceof Error ? error.message : "Photo upload failed"); }
    finally { if (alive.current) setBusy(false); }
  };
  return <form className="space-y-5" onSubmit={async event => {
    event.preventDefault(); if (busy) return;
    const checked = aboutSchema.safeParse(document);
    if (!checked.success) { setError(checked.error.issues.map(issue => `${issue.path.join(" / ")}: ${issue.message}`).join(" ")); return; }
    setBusy(true); setError(""); setMessage("");
    try {
      const saved = await saveAbout(checked.data, revision);
      if (!alive.current) return;
      setDocument(saved.document); setRevision(saved.revision); setMessage("About Us published. Everyone can see the updated page.");
      await queries.invalidateQueries({ queryKey: ["farm-about"] });
    } catch (error) { if (alive.current) setError(error instanceof Error ? error.message : "Could not publish About Us"); }
    finally { if (alive.current) setBusy(false); }
  }}>
    <div className="rounded-2xl border bg-card p-5"><h2 className="text-xl font-bold">Edit About Us</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">Publish farm details, owner introductions and your journey. Only the information and photos entered here are shown publicly. Private customer and animal records stay private.</p><p className="mt-2 text-xs text-muted-foreground">Published revision {revision}. Changes appear after Publish.</p></div>
    <fieldset disabled={busy} className="space-y-5 disabled:opacity-70">
      <section className="space-y-4 rounded-2xl border bg-card p-5"><h3 className="text-lg font-bold">Farm details</h3>
        <TextField label="Farm name" value={document.farmName} onChange={value => update("farmName", value)} maxLength={120} required />
        <TextField label="Tagline" value={document.tagline} onChange={value => update("tagline", value)} maxLength={300} />
        <TextField label="About the farm" value={document.description} onChange={value => update("description", value)} maxLength={10000} multiline />
        <TextField label="Location" value={document.location} onChange={value => update("location", value)} maxLength={300} />
        <div className="grid gap-4 sm:grid-cols-2"><TextField label="Public phone" type="tel" value={document.phone} onChange={value => update("phone", value)} maxLength={30} /><TextField label="Public email" type="email" value={document.email} onChange={value => update("email", value)} maxLength={254} /></div>
        <PhotoField label="Farm cover photo" path={document.heroPath} disabled={busy} onChoose={file => void photo(file, path => update("heroPath", path))} onRemove={() => update("heroPath", "")} />
      </section>
      <section className="space-y-4 rounded-2xl border bg-card p-5"><h3 className="text-lg font-bold">Farm owners</h3><p className="text-sm text-muted-foreground">These are public introductions, separate from registered farm accounts.</p>
        {document.owners.map((owner, index) => {
          const edit = (patch: Partial<typeof owner>) => setDocument(current => ({ ...current, owners: current.owners.map(row => row.id === owner.id ? { ...row, ...patch } : row) }));
          return <div key={owner.id} className="space-y-4 rounded-xl border p-4"><div className="flex items-center justify-between gap-2"><h4 className="font-bold">Owner {index + 1}</h4><Button type="button" variant="ghost" size="sm" aria-label={`Remove owner ${index + 1}`} onClick={() => update("owners", document.owners.filter(row => row.id !== owner.id))}><Trash2 className="h-4 w-4" /></Button></div><TextField label={`Owner ${index + 1} name`} value={owner.name} onChange={name => edit({ name })} maxLength={120} required /><TextField label="Role or introduction" value={owner.role} onChange={role => edit({ role })} maxLength={300} /><TextField label="Biography and personal journey" value={owner.bio} onChange={bio => edit({ bio })} maxLength={5000} multiline /><PhotoField label={`Owner ${index + 1} photo`} path={owner.photoPath} disabled={busy} onChoose={file => void photo(file, photoPath => edit({ photoPath }))} onRemove={() => edit({ photoPath: "" })} /></div>;
        })}
        <Button type="button" variant="outline" disabled={document.owners.length >= 12} onClick={() => update("owners", [...document.owners, { id: crypto.randomUUID(), name: "", role: "", bio: "", photoPath: "" }])}><Plus className="h-4 w-4" />Add farm owner</Button>
      </section>
      <section className="space-y-4 rounded-2xl border bg-card p-5"><h3 className="text-lg font-bold">Our journey</h3><p className="text-sm text-muted-foreground">Milestones display in the order entered below.</p>{document.journey.map((entry, index) => {
        const edit = (patch: Partial<typeof entry>) => update("journey", document.journey.map(row => row.id === entry.id ? { ...row, ...patch } : row));
        return <div key={entry.id} className="space-y-4 rounded-xl border p-4"><div className="flex items-center justify-between"><h4 className="font-bold">Milestone {index + 1}</h4><Button type="button" variant="ghost" size="sm" aria-label={`Remove milestone ${index + 1}`} onClick={() => update("journey", document.journey.filter(row => row.id !== entry.id))}><Trash2 className="h-4 w-4" /></Button></div><TextField label="Year or period" value={entry.year} onChange={year => edit({ year })} maxLength={40} /><TextField label="Milestone title" value={entry.title} onChange={title => edit({ title })} maxLength={160} required /><TextField label="Story" value={entry.story} onChange={story => edit({ story })} maxLength={5000} multiline /></div>;
      })}<Button type="button" variant="outline" disabled={document.journey.length >= 30} onClick={() => update("journey", [...document.journey, { id: crypto.randomUUID(), year: "", title: "", story: "" }])}><Plus className="h-4 w-4" />Add milestone</Button></section>
    </fieldset>
    {error && <p role="alert" className="rounded-xl border border-destructive/30 p-4 text-sm text-destructive">{error}</p>}
    {message && <p role="status" className="rounded-xl border p-4 text-sm font-medium">{message}</p>}
    {busy && <p role="status" className="text-sm text-muted-foreground">Preparing photo or publishing…</p>}
    <Button disabled={busy} className="h-12 w-full rounded-xl"><Save className="h-4 w-4" />{busy ? "Please wait…" : "Publish About Us"}</Button>
    <Button type="button" variant="ghost" disabled={busy} className="w-full" onClick={onReload}>Reload published content (discard unsaved edits)</Button>
  </form>;
}
