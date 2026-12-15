import { useState, type ImgHTMLAttributes } from "react";
import { useQuery } from "@tanstack/react-query";
import { signAboutPhoto } from "@/lib/platform-admin";
import { useFarm } from "@/lib/farm-data";

/** Account-scoped, expiring links; draft images are only readable by superadmins. */
export function AboutPhoto({ path, alt, className = "", ...imageProps }: { path: string; alt: string } & Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "onError">) {
  const { uid } = useFarm();
  const [brokenUrl, setBrokenUrl] = useState("");
  const query = useQuery({ queryKey: ["about-photo", uid ?? "public", path], queryFn: () => signAboutPhoto(path), enabled: !!path, staleTime: 8 * 60_000, gcTime: 10 * 60_000, refetchInterval: 8 * 60_000, retry: 1 });
  if (query.error || (query.data && brokenUrl === query.data)) return <div className={`flex min-h-24 flex-col items-center justify-center gap-2 rounded-xl bg-muted p-4 text-center text-xs text-muted-foreground ${className}`}><p>Photo unavailable</p><button type="button" className="font-semibold underline" onClick={() => { setBrokenUrl(""); void query.refetch(); }}>Retry photo</button></div>;
  if (!query.data) return <div role="status" className={`grid min-h-24 place-items-center bg-muted text-xs text-muted-foreground ${className}`}>Loading photo…</div>;
  return <img {...imageProps} src={query.data} alt={alt} className={className} onError={() => setBrokenUrl(query.data)} />;
}
