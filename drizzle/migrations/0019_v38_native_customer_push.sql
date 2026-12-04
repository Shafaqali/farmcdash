CREATE TABLE IF NOT EXISTS public.customer_fcm_tokens (
 device_id uuid PRIMARY KEY REFERENCES public.customer_background_devices(id) ON DELETE CASCADE,
 token text NOT NULL CHECK(length(token) BETWEEN 20 AND 4096), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.customer_fcm_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 device_id uuid NOT NULL REFERENCES public.customer_background_devices(id) ON DELETE CASCADE,
 notice_id uuid NOT NULL REFERENCES public.customer_notifications(id) ON DELETE CASCADE,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sent','dropped')),
 attempts integer NOT NULL DEFAULT 0, next_attempt timestamptz NOT NULL DEFAULT now(), lease uuid,
 UNIQUE(device_id,notice_id)
);
CREATE INDEX IF NOT EXISTS customer_fcm_pending ON public.customer_fcm_jobs(next_attempt) WHERE state='pending';
REVOKE ALL ON public.customer_fcm_tokens,public.customer_fcm_jobs FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.customer_fcm_tokens,public.customer_fcm_jobs TO service_role;
ALTER TABLE public.customer_fcm_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_fcm_jobs ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.customer_fcm_allowed(_device uuid,_notice uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.customer_background_devices d
 JOIN auth.sessions s ON s.id=d.session_id AND s.user_id=d.viewer_id
 JOIN auth.users u ON u.id=d.viewer_id
 JOIN public.user_roles r ON r.user_id=d.viewer_id AND r.role='customer'
 JOIN public.customer_notifications n ON n.viewer_id=d.viewer_id
 JOIN public.customer_access ca ON ca.viewer_id=n.viewer_id AND ca.owner_id=n.owner_id AND ca.customer_id=n.customer_id
 JOIN public.customers c ON c.id=n.customer_id AND c.user_id=n.owner_id
 WHERE d.id=_device AND n.id=_notice AND d.expires_at>now() AND (s.not_after IS NULL OR s.not_after>now())
 AND (u.banned_until IS NULL OR u.banned_until<now()) AND n.read_at IS NULL
 AND n.created_at>now()-interval '7 days'
 AND NOT EXISTS(SELECT 1 FROM public.customer_background_deliveries b WHERE b.device_id=d.id AND b.notice_id=n.id)
 AND CASE WHEN n.kind='payment' THEN public.customer_has_payment_due(n.customer_id,n.owner_id)
   AND (n.manual_reminder OR n.reminder_day=current_date)
 WHEN n.kind='account' THEN n.animal_id IS NULL
 ELSE EXISTS(SELECT 1 FROM public.animals a WHERE a.id=n.animal_id AND a.user_id=n.owner_id AND a.owner_id=n.customer_id) END)
$$;

CREATE OR REPLACE FUNCTION public.register_customer_fcm(_device uuid,_secret text,_token text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE viewer uuid := public.background_device_viewer(_device,_secret);
BEGIN
 IF _token IS NULL OR length(_token) NOT BETWEEN 20 AND 4096 THEN RAISE EXCEPTION 'Invalid token'; END IF;
 INSERT INTO public.customer_fcm_tokens(device_id,token) VALUES(_device,_token)
 ON CONFLICT(device_id) DO UPDATE SET token=excluded.token,updated_at=now();
 INSERT INTO public.customer_fcm_jobs(device_id,notice_id)
 SELECT _device,n.id FROM public.customer_notifications n WHERE n.viewer_id=viewer
 AND n.created_at>now()-interval '7 days' AND public.customer_fcm_allowed(_device,n.id)
 ON CONFLICT DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.queue_customer_fcm() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 INSERT INTO public.customer_fcm_jobs(device_id,notice_id)
 SELECT d.id,NEW.id FROM public.customer_background_devices d JOIN public.customer_fcm_tokens t ON t.device_id=d.id
 WHERE d.viewer_id=NEW.viewer_id AND public.customer_fcm_allowed(d.id,NEW.id) ON CONFLICT DO NOTHING;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Native push queue failed; polling remains available'; RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS customer_notice_fcm ON public.customer_notifications;
CREATE TRIGGER customer_notice_fcm AFTER INSERT ON public.customer_notifications FOR EACH ROW EXECUTE FUNCTION public.queue_customer_fcm();

CREATE OR REPLACE FUNCTION public.claim_customer_fcm() RETURNS TABLE(job uuid,lease_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 INSERT INTO public.customer_fcm_jobs(device_id,notice_id)
 SELECT d.id,n.id FROM public.customer_background_devices d JOIN public.customer_fcm_tokens t ON t.device_id=d.id
 JOIN public.customer_notifications n ON n.viewer_id=d.viewer_id
 WHERE n.created_at>now()-interval '7 days' AND public.customer_fcm_allowed(d.id,n.id) ON CONFLICT DO NOTHING;
 RETURN QUERY WITH picked AS (
 SELECT j.id FROM public.customer_fcm_jobs j WHERE j.state='pending' AND j.next_attempt<=now()
 ORDER BY j.next_attempt LIMIT 20 FOR UPDATE SKIP LOCKED
 ) UPDATE public.customer_fcm_jobs j SET lease=gen_random_uuid(),attempts=attempts+1,next_attempt=now()+interval '2 minutes'
 FROM picked p WHERE j.id=p.id RETURNING j.id,j.lease;
END $$;

CREATE OR REPLACE FUNCTION public.prepare_customer_fcm(_job uuid,_lease uuid) RETURNS TABLE(device uuid,token text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT j.device_id,t.token FROM public.customer_fcm_jobs j JOIN public.customer_fcm_tokens t ON t.device_id=j.device_id
 WHERE j.id=_job AND j.lease=_lease AND j.state='pending' AND j.next_attempt>now()
 AND public.customer_fcm_allowed(j.device_id,j.notice_id)
$$;
CREATE OR REPLACE FUNCTION public.finish_customer_fcm(_job uuid,_lease uuid,_result text,_token text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF _result NOT IN ('sent','dropped','retry','invalid_token') THEN RAISE EXCEPTION 'Invalid result'; END IF;
 IF _result='invalid_token' THEN
  DELETE FROM public.customer_fcm_tokens t USING public.customer_fcm_jobs j
  WHERE j.id=_job AND j.lease=_lease AND j.state='pending' AND j.device_id=t.device_id AND t.token=_token;
 END IF;
 UPDATE public.customer_fcm_jobs SET
 state=CASE WHEN _result='sent' THEN 'sent' WHEN _result='dropped' OR attempts>=8 THEN 'dropped' ELSE 'pending' END,
 next_attempt=now()+make_interval(secs=>least(3600,30*power(2,least(attempts,7))::integer)),lease=NULL
 WHERE id=_job AND lease=_lease AND state='pending';
END $$;
REVOKE ALL ON FUNCTION public.customer_fcm_allowed(uuid,uuid),public.register_customer_fcm(uuid,text,text),
 public.queue_customer_fcm(),public.claim_customer_fcm(),public.prepare_customer_fcm(uuid,uuid),public.finish_customer_fcm(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.register_customer_fcm(uuid,text,text) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.customer_fcm_allowed(uuid,uuid),public.claim_customer_fcm(),public.prepare_customer_fcm(uuid,uuid),public.finish_customer_fcm(uuid,uuid,text,text) TO service_role;