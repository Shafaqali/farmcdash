import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createECDH, createHash } from "node:crypto";
import {
  deviceProof,
  subscriptionInput,
  validPushEndpoint,
  safePushPath,
  pushContent,
} from "./web-push-policy";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
// New service-only RPCs are validated at this boundary; never imported by browser modules.
const db = supabaseAdmin as unknown as SupabaseClient;
const headers = { "Cache-Control": "no-store" };
const reply = (data: object, status = 200) => Response.json(data, { status, headers });
export function webPushConfig() {
  let publicKey = process.env["WEB_PUSH_VAPID_PUBLIC_KEY"],
    privateKey = process.env["WEB_PUSH_VAPID_PRIVATE_KEY"];
  const seed = process.env["WEB_PUSH_VAPID_SEED"];
  if ((!publicKey || !privateKey) && seed && seed.length >= 32) {
    // Keys derive from a stored random seed so no key value ever passes through chat or code.
    const priv = createHash("sha256").update(`vapid:${seed}`).digest();
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(priv);
    privateKey = priv.toString("base64url");
    publicKey = ecdh.getPublicKey().toString("base64url");
  }
  const
    subject = process.env["WEB_PUSH_VAPID_SUBJECT"],
    origin = process.env["WEB_PUSH_ORIGIN"];
  if (
    !process.env["WEB_PUSH_DISPATCH_SECRET"] ||
    process.env["WEB_PUSH_DISPATCH_SECRET"]!.length < 32
  )
    throw new Error("Dispatcher secret missing");
  if (
    !publicKey ||
    !/^B[A-Za-z0-9_-]{86}$/.test(publicKey) ||
    !privateKey ||
    !/^[A-Za-z0-9_-]{43}$/.test(privateKey) ||
    !subject ||
    !/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(subject) ||
    !origin
  )
    throw new Error("Web push is not configured on the server.");
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
  )
    throw new Error("Invalid web push origin");
  return { publicKey, privateKey, subject, origin };
}
async function authenticated(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  const url = process.env["SUPABASE_URL"],
    key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!token || !url || !key) throw new Error("Authentication required");
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("authorization") === `Bearer ${key}`)
          h.delete("authorization");
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) throw new Error("Authentication required");
  // Only decode claims AFTER server verification of this exact token.
  const payload = JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")));
  const session = z.string().uuid().parse(payload.session_id);
  const check = await db.rpc("web_push_session_valid", { _user: data.user.id, _session: session });
  if (check.error) throw new Error("Database setup unavailable");
  if (!check.data) throw new Error("Authentication required");
  return { uid: data.user.id, session };
}
async function input(request: Request) {
  if (Number(request.headers.get("content-length")) > 8192) throw new Error("Invalid input");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Invalid input");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    if (size > 8192) {
      await reader.cancel();
      throw new Error("Invalid input");
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
export async function handleWebPush(request: Request) {
  try {
    const config = webPushConfig();
    if (request.headers.get("origin") && request.headers.get("origin") !== config.origin)
      return reply({ error: "Request not allowed" }, 403);
    if (request.method === "GET") {
      const health = await db.rpc("web_push_delivery_health");
      if (health.error) throw health.error;
      return reply({ publicKey: config.publicKey, deliveryReady: health.data === true });
    }
    const user = await authenticated(request);
    const body = await input(request);
    if (request.method === "POST") {
      const value = subscriptionInput.parse(body);
      try {
        const bytes = Uint8Array.from(
          atob(value.subscription.keys.p256dh.replace(/-/g, "+").replace(/_/g, "/")),
          (c) => c.charCodeAt(0),
        );
        await crypto.subtle.importKey(
          "raw",
          bytes,
          { name: "ECDH", namedCurve: "P-256" },
          false,
          [],
        );
      } catch {
        return reply({ error: "Invalid subscription encryption key" }, 400);
      }

      const health = await db.rpc("web_push_delivery_health");
      if (health.error || !health.data)
        return reply(
          {
            error:
              "Background sender is not running. Configure the server scheduler before enabling.",
          },
          503,
        );
      const { error } = await db.rpc("bind_web_push_device", {
        _user: user.uid,
        _session: user.session,
        _device: value.device,
        _secret: value.secret,
        _binding: value.binding,
        _endpoint: value.subscription.endpoint,
        _keys: value.subscription.keys,
        _metadata: value.metadata ?? {},
      });
      if (error)
        return reply(
          { error: "Could not bind this browser. Check database setup or disable and retry." },
          409,
        );
      return reply({ enabled: true, binding: value.binding });
    }
    const proof = deviceProof.parse(body);
    if (request.method === "DELETE") {
      const { error } = await db.rpc("remove_web_push_device", {
        _device: proof.device,
        _secret: proof.secret,
        _binding: proof.binding,
      });
      return error
        ? reply({ error: "Could not remove subscription" }, 503)
        : reply({ enabled: false });
    }
    if (request.method === "PATCH") {
      const value = subscriptionInput.parse(body);
      const result = await db.rpc("web_push_device_status", {
        _endpoint: value.subscription.endpoint,
        _keys: value.subscription.keys,
        _user: user.uid,
        _session: user.session,
        _device: proof.device,
        _secret: proof.secret,
        _binding: proof.binding,
      });
      return result.error
        ? reply({ error: "Could not verify subscription" }, 503)
        : reply({ enabled: result.data === true });
    }
    return reply({ error: "Method not allowed" }, 405);
  } catch (error) {
    if (
      error instanceof z.ZodError ||
      error instanceof SyntaxError ||
      (error instanceof Error && error.message === "Invalid input")
    )
      return reply({ error: "Invalid subscription request" }, 400);
    if (error instanceof Error && error.message === "Authentication required")
      return reply({ error: "Sign in to manage notifications" }, 401);
    return reply(
      { error: "Web push setup is unavailable. Configure the server and apply the Web Push SQL." },
      503,
    );
  }
}
function authorizedDispatch(request: Request) {
  const secret = process.env["WEB_PUSH_DISPATCH_SECRET"];
  const value = request.headers.get("authorization") ?? "";
  // Fixed-time comparison avoids leaking a matching prefix. Secret is never returned/logged.
  const expected = `Bearer ${secret ?? ""}`;
  let difference = value.length ^ expected.length;
  for (let i = 0; i < Math.max(value.length, expected.length); i++)
    difference |= (value.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  return !!secret && secret.length >= 32 && difference === 0;
}
export type PushDelivery = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  binding: string;
  event_id: string;
  code: string;
  path: string;
};
export async function sendWebPush(delivery: PushDelivery, transport: typeof fetch = fetch) {
  if (!validPushEndpoint(delivery.endpoint)) return "drop" as const;
  const config = webPushConfig();
  const webpush = await import("web-push");
  const details = webpush.generateRequestDetails(
    { endpoint: delivery.endpoint, keys: delivery.keys },
    JSON.stringify({
      v: 1,
      binding: delivery.binding,
      id: delivery.event_id,
      ...pushContent(delivery.code),
      path: safePushPath(delivery.path),
    }),
    {
      vapidDetails: {
        subject: config.subject,
        publicKey: config.publicKey,
        privateKey: config.privateKey,
      },
      TTL: 3600,
      urgency: /health|payment/.test(delivery.code) ? "high" : "normal",
      topic: delivery.event_id.replace(/-/g, ""),
    },
  );
  const body = details.body ? new Uint8Array(details.body).buffer : undefined;
  const response = await transport(delivery.endpoint, {
    method: "POST",
    headers: details.headers as Record<string, string>,
    ...(body ? { body } : {}),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (response.status === 404 || response.status === 410) return "expired" as const;
  if (response.ok) return "sent" as const;
  return response.status === 401 ||
    response.status === 403 ||
    response.status === 408 ||
    response.status === 429 ||
    response.status >= 500
    ? ("retry" as const)
    : ("drop" as const);
}
export async function handleWebPushDispatch(request: Request, cronVerified = false) {
  if (!cronVerified && !authorizedDispatch(request)) return reply({ error: "Not allowed" }, 401);
  try {
    webPushConfig();
    const claimed = await db.rpc("claim_web_push_jobs");
    if (claimed.error) throw claimed.error;
    const jobs = z
      .array(z.object({ job_id: z.string().uuid(), claim: z.string().uuid() }))
      .parse(claimed.data);
    let sent = 0;
    // Bounded concurrency and durable leases survive request interruption or cold restarts.
    for (let i = 0; i < jobs.length; i += 5)
      await Promise.all(
        jobs.slice(i, i + 5).map(async (job) => {
          let result: "sent" | "retry" | "drop" | "expired" = "drop";
          try {
            const allowed = await db.rpc("authorize_web_push_job", {
              _job: job.job_id,
              _claim: job.claim,
            });
            if (allowed.error) throw allowed.error;
            const delivery = allowed.data?.[0] as PushDelivery | undefined;
            if (delivery) result = await sendWebPush(delivery);
          } catch {
            result = "retry";
          }
          if (result === "sent") sent++;
          const finished = await db.rpc("finish_web_push_job", {
            _job: job.job_id,
            _claim: job.claim,
            _result: result,
          });
          if (finished.error) throw new Error("Push acknowledgement unavailable");
        }),
      );
    return reply({ processed: jobs.length, sent });
  } catch {
    return reply(
      { error: "Push delivery will retry; check server configuration and queue health." },
      503,
    );
  }
}
