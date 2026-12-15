- Android customer push: FCM wake signals go through the Firebase Messaging connector from the managed web-push-dispatch cron route (no edge function or service-account secret; Cloud lacks service-role keys for edge code).
- Retire native tokens only for typed FCM UNREGISTERED responses; acknowledge RPC success before counting completion and report native/web dispatch outcomes separately so browser delivery cannot hide native failure.
- Immediate delivery: a statement trigger on customer_notifications posts (pg_net, after commit) to /api/public/push-wake with a database-generated credential checked by the service-role-only verify_push_wake RPC; the one-minute managed schedule on web-push-dispatch is the retry fallback. Never dispatch from the browser.

- Platform administration uses protected UUID membership and authorization-checked read-only RPCs, never widened farm RLS, to preserve ordinary account isolation.
- About Us uses curated content and a separate append-only public marketing bucket; private farm photos must never be copied automatically. Activation waits for the specified existing verified identity.
- About Us photo publishing must verify the marketing bucket is public before committing photo paths, so workspace privacy restrictions cannot produce broken public links; text-only publishing remains available.
