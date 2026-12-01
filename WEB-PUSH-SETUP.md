# Website and PWA Web Push ? source release v37

This feature uses standard Web Push/VAPID for supported website/PWA browsers. It does not convert the Capacitor APK to browser push. The existing Android notification permission, sound, WorkManager and device-capability flows remain separate. No Firebase project setup is required; browsers may use their vendor's push transport internally.

## Architecture and events

The project is React/TanStack Start with a Nitro Cloudflare target and Supabase Auth/Postgres. The existing protected `user_roles`, customer portal/RLS and durable `customer_notifications` remain authoritative. No previous service worker, manifest, caching or offline worker was found.

- Customer health, weight, vaccination, linked-animal/photo/detail, customer/contact and payment updates reuse the existing database notices. A notice commits before dispatch; a push failure cannot roll back a business save. Read notices, revoked access and settled payment reminders are excluded at send time.
- Explicit owner unpaid-reminder clicks still create a new manual notice on every eligible press. Automatic customer debt reminders retain daily deduplication.
- Owners who opt in receive one daily outstanding-account alert and one daily alert for each currently due active animal vaccine. These derive from owned database records, including personal animal vaccines. Owner payment destinations are `/customers`; vaccine destinations are `/animals/ID`.
- Customer animal notices open `/animals/ID`; account/payment notices open `/my-animals`. Sender self-updates are not enqueued. Amounts, customer names, medical details and private profile fields are excluded from push payloads.

`0023_web_push.sql` adds private device, event, delivery-job and dispatcher-health tables. Trigger-created events are expanded into one job per opted-in browser. Service-only RPCs validate live Auth sessions, roles, access and debt. Leases, exponential retries and stable event tags avoid unnecessary duplicates. A crash between provider acceptance and acknowledgement can still replace the same tagged notice; exactly-once external delivery cannot be guaranteed.

## Server configuration

Install dependencies using `npm ci`. Generate keys ONCE:

```powershell
node scripts/generate-web-push-keys.mjs
```

This writes `.env.web-push.local` exclusively and refuses to overwrite it. Actual private values are not printed, committed or included in delivery archives. Back up this file securely. Use `.env.web-push.example` as a names-only template.

Configure these server environment/secrets in the EXISTING deployment:

| Name | Value |
| --- | --- |
| `WEB_PUSH_VAPID_PUBLIC_KEY` | Generated public key; exposed only through the public configuration endpoint |
| `WEB_PUSH_VAPID_PRIVATE_KEY` | Matching generated private key; server-only secret |
| `WEB_PUSH_VAPID_SUBJECT` | A real monitored `mailto:you@your-domain` contact or valid HTTPS contact URL |
| `WEB_PUSH_DISPATCH_SECRET` | Generated random secret shared only with the trusted scheduler/webhook |
| `WEB_PUSH_ORIGIN` | Exact canonical HTTPS website origin, without a trailing slash; localhost HTTP is allowed for development |
| `SUPABASE_URL` | Existing backend URL |
| `SUPABASE_PUBLISHABLE_KEY` | Existing public key used for Auth token verification |
| `SUPABASE_SERVICE_ROLE_KEY` | Existing server-only privileged key for restricted push RPCs |

Never prefix private values with `VITE_`, regenerate keys during startup, place the service-role key in frontend configuration, change the existing Auth project or copy login tokens into the worker. VAPID key rotation requires deliberate re-subscription of existing browsers. The generated private file is not automatically loaded by Vite; copy its values into deployment server secrets, and use the correct public origin/contact before deployment.

The implementation uses `web-push` 4 to generate encrypted requests and native `fetch` to send them, with redirects prohibited and an 8-second total deadline. Nitro enables Cloudflare `nodejs_compat` for the library's crypto primitives. Verify provider delivery on the actual deployed runtime, including its CPU/request limits; local Node encryption and the production build have been checked.

## Database and background dispatcher

1. Back up the current database through your usual process. Apply **`APPLY-UPDATE-v37.sql`** to the existing project. This combined transactional update contains the earlier v35 upgrades and the new Web Push migration. It does not reset Auth users/sessions or business data.
2. If all v35 SQL is already applied, **`APPLY-WEB-PUSH-v37.sql`** is the standalone additive alternative. Do not run historical farm/schema-creation migrations again. The new migration and combined file are designed for reruns, preserving subscriptions/jobs.
3. Deploy the new website/server with the environment above. Keep the existing app ID/backend/local origin for native builds.
4. Configure a trusted background sender using option A or B below. An open page is NOT the dispatcher. Without this step, the subscription UI reports that the background sender has not checked in.

### A. Supabase Cron + pg_net + Vault

Enable `pg_cron`, `pg_net` and Supabase Vault using your database administrator/Lovable's supported database tooling. Store these two Vault secrets:

- `web_push_dispatch_url`: `https://YOUR-CANONICAL-SITE/api/internal/web-push`
- `web_push_dispatch_secret`: the exact server `WEB_PUSH_DISPATCH_SECRET`

Use Vault's secret creation/update UI or `vault.create_secret`/`vault.update_secret`; do not paste actual secrets into committed SQL. Then apply **`supabase/web-push-scheduler.sql`**. It validates prerequisites, installs a nonblocking database-event wake-up hook and creates/updates the named `farm-web-push` cron job to run every minute. Trigger wake failures leave the business notice/event intact; scheduled dispatch retries later. `pg_net` sends after transaction commit.

The SQL intentionally fails clearly if extensions are unavailable. This environment has no live Lovable database administration access, so extension availability, Vault configuration and the live cron job are pending verification.

### B. Trusted external scheduler/webhook

If the managed database cannot enable those extensions, configure a trusted server-side scheduler to POST every minute to:

```text
https://YOUR-CANONICAL-SITE/api/internal/web-push
Authorization: Bearer <WEB_PUSH_DISPATCH_SECRET>
Content-Type: application/json
Body: {}
```

Keep this secret in the scheduler's secret store. A database INSERT webhook for `web_push_events` may call the same fixed endpoint for faster wake-up; retain the schedule for retries, owner due alerts and automatic customer reminders. There is no public endpoint accepting arbitrary notification recipients or target URLs. Do not put the dispatch secret or dispatch timer in browser JavaScript.

The endpoint claims at most ten jobs per request and processes five concurrently. Health/payment notices are prioritized. Monitor queue backlog and invoke additional bounded requests if needed for your volume. Overlapping requests are safe because they claim different leased jobs.

5. Make one authenticated scheduler POST, then check that subsequent POSTs return success. The dispatcher records a heartbeat even if the queue is empty. Public configuration returns `deliveryReady`; setup requires a check-in within five minutes.
6. Serve `/farm-push-sw.js` as JavaScript from the same HTTPS origin with root scope, not an HTML fallback or immutable cache response. Publish `/manifest.webmanifest`, `/branding/pwa-192.png`, `/branding/pwa-512.png` and `/branding/pwa-180.png`. The worker has no fetch handler and does not cache pages or alter app update/offline behavior.

## Browser controls and account safety

Profile/settings Notifications shows Enable, Disable and Refresh status for the website/PWA. Permission is requested synchronously only from an explicit Enable click, after setup has been verified. Denied permission requires a browser/site-settings change. HTTPS or localhost and supported Service Worker/PushManager/IndexedDB APIs are required.

Enable reuses an existing browser subscription where possible and binds it to the verified account and Auth session through an authenticated API. Multiple independently opted-in browsers/devices have separate rows. Provider URLs are restricted to supported HTTPS Apple/Google/Mozilla/Windows push hosts/paths; credentials, unusual ports, non-provider URLs and redirects are rejected.

A random device proof and account-binding nonce live in origin-scoped IndexedDB. The backend stores only a hash of the device proof. Disable/logout/account switching clears the local binding BEFORE network work, unsubscribes and closes only farm-tagged notices. Failed backend removals retain only device proof/nonces for retry on reconnect/login, never an old Auth token. A delayed old removal cannot erase a newer binding. Worker messages and clicks must match the current binding; stale/malformed payloads are dropped. Do not clear this database/storage casually, as it is part of local account isolation.

A stopped sender is reported separately from a saved browser subscription. Expired provider subscriptions (404/410) are removed; transient 429/5xx/network and provider authentication failures retry without disrupting farm operations. Every attempt reauthorizes current association, session and debt. Accepted provider messages already queued outside our server cannot be recalled; their generic text and authenticated destination minimize exposure if access changes in that interval.

Notification paths are restricted to known internal destinations. Existing windows are navigated/focused; otherwise the worker opens a same-origin page. Password login retains that route. Google OAuth saves and restores a validated intended path in session storage. The normal AuthGate and protected RPCs still enforce access after login; a notification never grants access.

## Platform limitations

- Supported desktop/Android browsers may receive push with the tab/PWA closed. The browser/OS push service wakes the worker; it is not continuously running.
- iPhone/iPad require supported iOS/iPadOS (16.4 or later), Add to Home Screen, opening the installed web app and an explicit Enable tap. Regular tabs/private modes and older devices may lack support.
- Offline devices, browser force-stop, device power-off, OS battery/background policies and provider delays prevent guaranteed immediate delivery. Browser/OS controls notification sound and focus behavior.
- This is Web/PWA push. The current native APK keeps its existing no-Firebase WorkManager behavior and is not changed to instant push by deploying this website.

## Verification and remaining live checks

Local automated checks cover endpoint/destination validation, authenticated recipient binding, permission/denial/unsupported/setup-failure UI, enable/reuse/disable, offline cleanup, account switch, native separation, encrypted VAPID request generation, provider expiry/retry outcomes, dispatcher authorization, queue RLS/leases, owner/customer recipients, multiple devices, live access/session rechecks, and click focus/open behavior.

Chrome testing used the real service worker and IndexedDB with a mocked subscription API. A synthetic DevTools push woke a stopped worker after the app tab was closed and displayed an alert. This is a local worker test, NOT evidence of live encrypted provider delivery. Layouts at 320/390/1024px and Disable were checked. The worker fixture does not replace a production end-to-end test.

After deployment:

1. Enable for two independently signed-in customer browsers, record a health update as the owner, and verify one appropriate system notice per opted-in browser. Test tab open, tab closed and PWA closed.
2. Click notices with an existing window, all windows closed and login required; verify the correct record after authentication.
3. Test denied permission, unsupported browser, stopped scheduler, lost connectivity, failed bind, disable and reconnection.
4. Switch accounts in the same browser, including queued old messages, and verify the new account never sees old-account alerts. Sign out one device and verify other devices remain independently subscribed.
5. Revoke access, reassign/delete an animal, settle a balance and complete a vaccine early before dispatch; verify stale notices are suppressed. Repeat explicit unpaid reminders and verify distinct events.
6. Confirm owner payment/vaccine daily destinations and duplicate protection. Observe retries, provider 404/410 cleanup, queue backlog and scheduler heartbeat.
7. Test an installed iPhone/iPad PWA, Android browser/PWA, desktop browsers, lock screen and actual browser/OS sound behavior.

Live secrets, database migration, pg_net/cron/Vault setup, provider acceptance, production Cloudflare runtime behavior, real closed-browser delivery and physical iOS/Android tests were not performed here. No new APK is included in this Web/PWA delivery.

## Main changed files

- `src/lib/web-push.server.ts`, `web-push-policy.ts`: authenticated API and encrypted sender.
- `src/routes/api/public/web-push.ts`, `api/internal/web-push.ts`: public configuration/subscription management and secret-protected dispatcher.
- `drizzle/migrations/0023_web_push.sql`, combined/standalone SQL and `supabase/web-push-scheduler.sql`: private storage, queue, access checks, wake-up/retry schedule.
- `src/lib/web-push.ts`, `web-push-state.ts`, `src/components/WebPushSettings.tsx`: browser lifecycle, storage, controls and account cleanup.
- `public/farm-push-sw.js`, manifest/PWA icons: push display and safe click handling.
- `NotificationPermissionControl.tsx`, `__root.tsx`, `LoginScreen.tsx`, `background-notices.ts`: existing UI/auth integration.
- `scripts/generate-web-push-keys.mjs`, `.env.web-push.example`, `vite.config.ts`, dependency lockfile, tests and documentation.

Primary references: [Web Push library](https://github.com/web-push-libs/web-push), [Supabase pg_net](https://supabase.com/docs/guides/database/extensions/pg_net), [Supabase Cron](https://supabase.com/docs/guides/cron/quickstart), [Apple Home Screen Web Push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/), [PushManager secure context](https://developer.mozilla.org/en-US/docs/Web/API/PushManager).
