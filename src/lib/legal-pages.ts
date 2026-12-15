import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";

export const legalKinds = ["privacy", "terms"] as const;
export type LegalKind = typeof legalKinds[number];
export const legalTitle = (kind: LegalKind) => kind === "privacy" ? "Privacy Policy" : "Terms & Conditions";
export function validLegalDate(value: string) {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export const legalSchema = z.object({
  title: z.string().trim().min(1).max(120),
  effectiveDate: z.string().refine(validLegalDate, "Enter a valid effective date."),
  introduction: z.string().max(5000),
  sections: z.array(z.object({ id: z.string().uuid(), heading: z.string().max(160), body: z.string().max(10000) }).strict()).max(40),
}).strict().superRefine((doc, ctx) => {
  if (new Set(doc.sections.map(section => section.id)).size !== doc.sections.length) ctx.addIssue({ code: "custom", path: ["sections"], message: "Sections must have unique IDs." });
  // Allow for JSON spacing added by PostgreSQL's representation.
  if (new TextEncoder().encode(JSON.stringify(doc)).length > 190000) ctx.addIssue({ code: "custom", message: "This page is too long. Shorten it before saving." });
});
export type LegalDocument = z.infer<typeof legalSchema>;
const publicSchema = z.object({ document: legalSchema.nullable(), revision: z.number().int().nullable(), published_at: z.string().nullable() });
const adminSchema = z.object({ draft: legalSchema, revision: z.number().int(), published: legalSchema.nullable(), published_revision: z.number().int().nullable(), published_at: z.string().nullable(), updated_at: z.string() });
export type LegalAdminRecord = z.infer<typeof adminSchema>;
export function validateLegalDocument(document: LegalDocument, action: "draft" | "publish") {
  const checked = legalSchema.safeParse(document);
  if (!checked.success) throw new Error(checked.error.issues.map(issue => `${issue.path.join(" / ") || "Page"}: ${issue.message}`).join(" "));
  const doc = checked.data;
  if (action === "publish") {
    if (!doc.effectiveDate) throw new Error("Add an effective date before publishing.");
    if (!doc.introduction.trim() && !doc.sections.length) throw new Error("Add policy text before publishing.");
    if (doc.sections.some(section => !section.heading.trim() || !section.body.trim())) throw new Error("Complete every section before publishing.");
  }
  return doc;
}
async function rpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await (supabase as unknown as SupabaseClient).rpc(name, args);
  if (error) throw new Error(error.code === "PGRST202" ? "Legal pages need the v41 database update. Apply it through Lovable and retry." : error.message);
  return data;
}
export const readLegalPage = async (kind: LegalKind) => publicSchema.parse(await rpc("read_legal_page", { _kind: kind }));
export const adminReadLegalPage = async (kind: LegalKind) => adminSchema.parse(await rpc("admin_read_legal_page", { _kind: kind }));
export const saveLegalPage = async (kind: LegalKind, document: LegalDocument, revision: number, action: "draft" | "publish") => adminSchema.parse(await rpc("save_legal_page", { _kind: kind, _document: validateLegalDocument(document, action), _revision: revision, _action: action }));
