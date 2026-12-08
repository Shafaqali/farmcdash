import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const db = supabaseAdmin as unknown as SupabaseClient;

/**
 * The wake credential is generated and kept inside the database; the server only asks
 * the database whether a presented credential matches, so it never appears in code.
 */
export async function authenticatePushWake(request: Request): Promise<Response | null> {
  const token = /^Bearer ([A-Za-z0-9]{32,200})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return new Response("Unauthorized", { status: 401 });
  const { data, error } = await db.rpc("verify_push_wake", { _token: token });
  if (error) return new Response("Wake check unavailable", { status: 503 });
  return data === true ? null : new Response("Unauthorized", { status: 401 });
}
