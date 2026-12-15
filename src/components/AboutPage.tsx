import { AboutPhoto } from "@/components/AboutPhoto";
import { LegalLinks } from "@/components/LegalLinks";
import { useQuery } from "@tanstack/react-query";
import { MapPin, Phone, Mail, ArrowLeft, Sprout } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readAbout } from "@/lib/platform-admin";

export function AboutPage() {
  const query = useQuery({ queryKey: ["farm-about"], queryFn: readAbout, staleTime: 0, retry: false });
  const content = query.data?.document;
  return <div className="space-y-6 pb-5">
    <Button variant="ghost" size="sm" onClick={() => window.history.back()}><ArrowLeft className="h-4 w-4" />Back</Button>
    {query.isPending && <p role="status" className="py-12 text-center text-muted-foreground">Loading our story…</p>}
    {query.error && <div role="alert" className="space-y-3 rounded-2xl border p-5"><p>{query.error.message}</p><Button variant="outline" onClick={() => void query.refetch()}>Try again</Button></div>}
    {content && <>
      <section className="overflow-hidden rounded-3xl border bg-card">
        {content.heroPath && <AboutPhoto path={content.heroPath} alt={`${content.farmName} farm`} fetchPriority="high" width={1600} height={1000} className="aspect-[16/10] w-full object-cover" />}
        <div className="space-y-4 p-6"><p className="text-xs font-bold uppercase tracking-widest text-primary">About us</p><h1 className="break-words text-3xl font-bold">{content.farmName}</h1>{content.tagline && <p className="text-lg font-medium text-primary">{content.tagline}</p>}
          <p className="whitespace-pre-wrap break-words text-sm leading-7 text-muted-foreground">{content.description || "Our farm story will be shared here soon."}</p>
          {(content.location || content.phone || content.email) && <div className="space-y-3 border-t pt-4 text-sm">
            {content.location && <p className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><span className="break-words">{content.location}</span></p>}
            {content.phone && <p className="flex items-center gap-2"><Phone className="h-4 w-4 shrink-0 text-primary" /><a href={`tel:${content.phone.replace(/[^+0-9]/g, "")}`} className="break-all underline">{content.phone}</a></p>}
            {content.email && <p className="flex items-center gap-2"><Mail className="h-4 w-4 shrink-0 text-primary" /><a href={`mailto:${content.email}`} className="break-all underline">{content.email}</a></p>}
          </div>}
        </div>
      </section>
      {content.owners.length > 0 && <section className="space-y-4"><div><p className="text-xs font-bold uppercase tracking-widest text-primary">The people behind the farm</p><h2 className="mt-1 text-2xl font-bold">Meet our farm owners</h2></div>{content.owners.map(owner => <article key={owner.id} className="overflow-hidden rounded-3xl border bg-card sm:flex">
        {owner.photoPath ? <AboutPhoto loading="lazy" width={640} height={640} path={owner.photoPath} alt={owner.name} className="aspect-square w-full object-cover sm:w-44 sm:self-start" /> : <div className="grid h-36 place-items-center bg-secondary sm:w-44 sm:shrink-0"><Sprout className="h-10 w-10 text-primary" /></div>}
        <div className="min-w-0 space-y-2 p-5"><h3 className="break-words text-xl font-bold">{owner.name}</h3>{owner.role && <p className="text-sm font-semibold text-primary">{owner.role}</p>}<p className="whitespace-pre-wrap break-words text-sm leading-7 text-muted-foreground">{owner.bio}</p></div>
      </article>)}</section>}
      {content.journey.length > 0 && <section className="rounded-3xl border bg-card p-6"><p className="text-xs font-bold uppercase tracking-widest text-primary">How we got here</p><h2 className="mt-1 text-2xl font-bold">Our journey</h2><ol className="mt-6 space-y-7 border-l-2 border-primary/20 pl-5">{content.journey.map(entry => <li key={entry.id} className="relative"><span className="absolute -left-[1.625rem] top-1.5 h-3 w-3 rounded-full border-2 border-background bg-primary" />{entry.year && <p className="text-xs font-bold uppercase tracking-wider text-primary">{entry.year}</p>}<h3 className="mt-1 break-words text-lg font-bold">{entry.title}</h3><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-7 text-muted-foreground">{entry.story}</p></li>)}</ol></section>}
    </>}
    <LegalLinks />
  </div>;
}
