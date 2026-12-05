import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const GATEWAY_URL = "https://connector-gateway.lovable.dev/firebase_messaging";
const db = supabaseAdmin as unknown as SupabaseClient;

type FcmResult = "sent" | "dropped" | "retry" | "invalid_token";

/** Sends data-only wake signals; the phone then fetches authorized notices itself. */
export async function dispatchCustomerFcm(transport: typeof fetch = fetch) {
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const connectionKey = process.env["FIREBASE_MESSAGING_API_KEY"];
  if (!lovableKey || !connectionKey) return { processed: 0, sent: 0, configured: false };
  const claimed = await db.rpc("claim_customer_fcm");
  if (claimed.error) throw new Error("Native push queue unavailable");
  const jobs = (claimed.data ?? []) as { job: string; lease_id: string }[];
  let sent = 0;
  for (let i = 0; i < jobs.length; i += 5)
    await Promise.all(
      jobs.slice(i, i + 5).map(async (job) => {
        let result: FcmResult = "retry";
        let token: string | null = null;
        try {
          const prepared = await db.rpc("prepare_customer_fcm", { _job: job.job, _lease: job.lease_id });
          if (prepared.error) throw new Error("check failed");
          const target = (prepared.data as { device: string; token: string }[] | null)?.[0];
          if (!target) result = "dropped";
          else {
            token = target.token;
            const response = await transport(`${GATEWAY_URL}/v1/projects/_/messages:send`, {
              method: "POST",
              signal: AbortSignal.timeout(15000),
              headers: {
                Authorization: `Bearer ${lovableKey}`,
                "X-Connection-Api-Key": connectionKey,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                message: {
                  token,
                  data: { kind: "customer_updates", device: target.device },
                  android: { priority: "HIGH", ttl: "120s", collapse_key: "customer_updates" },
                },
              }),
            });
            if (response.ok) result = "sent";
            else {
              const body = await response.text();
              console.error(`FCM send failed [${response.status}]`);
              // A gateway 404 is not proof that the phone token expired.
              if (body.includes('"UNREGISTERED"')) result = "invalid_token";
              else if (response.status === 400) result = "dropped";
            }
          }
        } catch {
          result = "retry";
        }
        if (result === "sent") sent++;
        const finished = await db.rpc("finish_customer_fcm", { _job: job.job, _lease: job.lease_id, _result: result, _token: token });
        if (finished.error) throw new Error("Native push acknowledgement unavailable");
      }),
    );
  return { processed: jobs.length, sent, configured: true };
}
