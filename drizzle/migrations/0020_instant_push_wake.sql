CREATE TABLE public.push_wake_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  url text NOT NULL,
  secret text NOT NULL
);
REVOKE ALL ON public.push_wake_config FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.push_wake_config TO service_role;
ALTER TABLE public.push_wake_config ENABLE ROW LEVEL SECURITY;
-- No policies: only security-definer functions and the service role can read the wake credential.

INSERT INTO public.push_wake_config(url, secret) VALUES (
  'https://project--f3c102d7-6042-4c81-b346-646897245011.lovable.app/api/public/push-wake',
  replace(gen_random_uuid()::text || gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
) ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.verify_push_wake(_token text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.push_wake_config c
    WHERE length(_token) BETWEEN 32 AND 200
      AND sha256(convert_to(c.secret, 'UTF8')) = sha256(convert_to(_token, 'UTF8')))
$$;
REVOKE ALL ON FUNCTION public.verify_push_wake(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_push_wake(text) TO service_role;

CREATE OR REPLACE FUNCTION public.wake_push_dispatch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cfg public.push_wake_config;
BEGIN
  -- One wake per transaction; pg_net only sends the request after this transaction commits.
  IF current_setting('farm.push_wake', true) = '1' THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM inserted_notices) THEN RETURN NULL; END IF;
  SELECT * INTO cfg FROM public.push_wake_config LIMIT 1;
  IF cfg.url IS NULL THEN RETURN NULL; END IF;
  PERFORM net.http_post(
    url := cfg.url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || cfg.secret),
    timeout_milliseconds := 30000);
  PERFORM set_config('farm.push_wake', '1', true);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- Saving must never fail because of the wake; the one-minute schedule retries.
  RAISE WARNING 'Push wake failed; scheduled retry remains available';
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.wake_push_dispatch() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS customer_notice_push_wake ON public.customer_notifications;
CREATE TRIGGER customer_notice_push_wake AFTER INSERT ON public.customer_notifications
  REFERENCING NEW TABLE AS inserted_notices
  FOR EACH STATEMENT EXECUTE FUNCTION public.wake_push_dispatch();