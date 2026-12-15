import { useQuery } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { useFarm } from "@/lib/farm-data";
import { prepareAnimalPhoto } from "@/lib/prepare-animal-photo";

const db = supabase as unknown as SupabaseClient;
const photoPath = z.string().regex(/^(?:|about\/[0-9a-f-]{36}\.(?:jpg|png|webp))$/);
export const aboutSchema = z.object({
  farmName: z.string().trim().min(1).max(120), tagline: z.string().max(300),
  description: z.string().max(10000), location: z.string().max(300),
  phone: z.string().max(30), email: z.union([z.literal(""), z.string().email().max(254)]), heroPath: photoPath,
  owners: z.array(z.object({ id: z.string().uuid(), name: z.string().trim().min(1).max(120), role: z.string().max(300), bio: z.string().max(5000), photoPath }).strict()).max(12),
  journey: z.array(z.object({ id: z.string().uuid(), year: z.string().max(40), title: z.string().trim().min(1).max(160), story: z.string().max(5000) }).strict()).max(30),
}).strict().superRefine((doc, ctx) => {
  for (const key of ["owners", "journey"] as const) if (new Set(doc[key].map(row => row.id)).size !== doc[key].length)
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: "Entries must have unique IDs." });
});
export type AboutDocument = z.infer<typeof aboutSchema>;
export type AboutContent = { document: AboutDocument; revision: number; updated_at: string };
const contentSchema = z.object({ document: aboutSchema, revision: z.number().int(), updated_at: z.string() });

export async function checkSuperAdmin() {
  const { data, error } = await db.rpc("is_platform_superadmin");
  // An absent migration denies access, without breaking ordinary profiles.
  if (error?.code === "PGRST202") return false;
  if (error) throw new Error(error.message);
  return data === true;
}

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(error.code === "PGRST202" ? "This feature needs the v39 database update. Ask the administrator to apply it." : error.message);
  return data as T;
}
export function useSuperAdmin() {
  const { uid } = useFarm();
  return useQuery({ queryKey: ["platform-admin", uid], enabled: !!uid, queryFn: checkSuperAdmin, staleTime: 0, retry: false });
}
export async function readAbout() { return contentSchema.parse(await rpc("read_farm_about")); }
export async function saveAbout(document: AboutDocument, revision: number) {
  return contentSchema.parse(await rpc("save_farm_about", { _document: aboutSchema.parse(document), _revision: revision }));
}
export async function signAboutPhoto(path: string) {
  if (!path || !photoPath.safeParse(path).success) throw new Error("Invalid About Us photo path");
  const { data, error } = await supabase.storage.from("farm-about").createSignedUrl(path, 600);
  if (error || !data?.signedUrl) throw new Error("Could not load this photo. Check the v40 photo permissions and try again.");
  return data.signedUrl;
}
export async function uploadAboutPhoto(file: File) {
  const prepared = await prepareAnimalPhoto(file);
  if (prepared.size > 3 * 1024 * 1024) throw new Error("The resized image must be smaller than 3 MB. Choose a smaller photo.");
  const extension = prepared.type === "image/png" ? "png" : prepared.type === "image/webp" ? "webp" : "jpg";
  const path = `about/${crypto.randomUUID()}.${extension}`;
  const { error } = await supabase.storage.from("farm-about").upload(path, prepared, { contentType: prepared.type, upsert: false });
  if (error) throw new Error(error.message);
  return path;
}
export type AdminOwner = { id: string; full_name: string; user_code: string | null; phone: string; email: string | null; created_at: string; customers: number; animals: number; customer_logins: number };
export type AdminDashboard = { owners: number; customers: number; animals: number; active_animals: number; customer_logins: number; receipts_total: number; matching: number; rows: AdminOwner[] };
export const recordSections = ["customers", "animals", "payments", "health", "weights", "vaccinations"] as const;
export type RecordSection = typeof recordSections[number];
export type AdminRecords = { total: number; rows: Record<string, unknown>[] };
export const adminDashboard = (search: string, page: number) => rpc<AdminDashboard>("superadmin_dashboard", { _search: search, _page: page });
export const adminRecords = (owner: string, section: RecordSection, page: number, search: string) => rpc<AdminRecords>("superadmin_farm_records", { _owner: owner, _section: section, _page: page, _search: search });
