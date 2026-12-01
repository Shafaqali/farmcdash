-- Web Push is separate from Android capabilities. All writes are service-only.
CREATE TABLE IF NOT EXISTS public.web_push_devices (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 session_id uuid NOT NULL, secret_hash text NOT NULL, binding uuid NOT NULL,
 endpoint text UNIQUE NOT NULL CHECK(length(endpoint)<=2048), keys jsonb NOT NULL,
 metadata jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.web_push_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), recipient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 notice_id uuid UNIQUE REFERENCES public.customer_notifications(id) ON DELETE CASCADE,
 owner_kind text CHECK(owner_kind IN ('payment','vaccine')), animal_id text,
 event_day date, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((notice_id IS NOT NULL AND owner_kind IS NULL) OR (notice_id IS NULL AND owner_kind IS NOT NULL AND event_day IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS web_push_owner_day ON public.web_push_events(recipient_id,owner_kind,coalesce(animal_id,''),event_day) WHERE owner_kind IS NOT NULL;
CREATE TABLE IF NOT EXISTS public.web_push_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id uuid NOT NULL REFERENCES public.web_push_events(id) ON DELETE CASCADE,
 device_id uuid NOT NULL REFERENCES public.web_push_devices(id) ON DELETE CASCADE,
 binding uuid NOT NULL, state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sent','dropped')),
 attempts integer NOT NULL DEFAULT 0, next_attempt timestamptz NOT NULL DEFAULT now(), lease uuid,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(event_id,device_id)
);
CREATE INDEX IF NOT EXISTS web_push_jobs_pending ON public.web_push_jobs(next_attempt) WHERE state='pending';
ALTER TABLE public.web_push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.web_push_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.web_push_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.web_push_devices,public.web_push_events,public.web_push_jobs FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.web_push_devices,public.web_push_events,public.web_push_jobs TO service_role;

CREATE TABLE IF NOT EXISTS public.web_push_delivery_state(id boolean PRIMARY KEY DEFAULT true CHECK(id),last_run timestamptz NOT NULL);
ALTER TABLE public.web_push_delivery_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.web_push_delivery_state FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.web_push_delivery_state TO service_role;
CREATE OR REPLACE FUNCTION public.web_push_delivery_health() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.web_push_delivery_state WHERE last_run>now()-interval '5 minutes')
$$;
REVOKE ALL ON FUNCTION public.web_push_delivery_health() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.web_push_delivery_health() TO service_role;
CREATE OR REPLACE FUNCTION public.web_push_session_valid(_user uuid,_session uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id JOIN public.user_roles r ON r.user_id=u.id
 WHERE s.id=_session AND s.user_id=_user AND (s.not_after IS NULL OR s.not_after>now())
 AND (u.banned_until IS NULL OR u.banned_until<now()) AND r.role IN ('owner','customer'))
$$;
CREATE OR REPLACE FUNCTION public.bind_web_push_device(_user uuid,_session uuid,_device uuid,_secret text,_binding uuid,_endpoint text,_keys jsonb,_metadata jsonb DEFAULT '{}') RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NOT public.web_push_session_valid(_user,_session) THEN RAISE EXCEPTION 'Session unavailable' USING ERRCODE='28000'; END IF;
 IF _secret !~ '^[a-f0-9]{64}$' OR _endpoint IS NULL OR length(_endpoint)>2048 OR _keys IS NULL OR jsonb_typeof(_keys)<>'object' THEN RAISE EXCEPTION 'Invalid device'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(_device::text,0));
 IF EXISTS(SELECT 1 FROM public.web_push_devices WHERE id=_device AND secret_hash<>encode(sha256(_secret::bytea),'hex')) THEN RAISE EXCEPTION 'Device proof required'; END IF;
 DELETE FROM public.web_push_jobs j USING public.web_push_devices d WHERE d.id=_device AND j.device_id=d.id
 AND (d.binding<>_binding OR d.user_id<>_user OR d.session_id<>_session OR d.endpoint<>_endpoint OR d.keys<>_keys);
 INSERT INTO public.web_push_devices(id,user_id,session_id,secret_hash,binding,endpoint,keys,metadata)
 VALUES(_device,_user,_session,encode(sha256(_secret::bytea),'hex'),_binding,_endpoint,_keys,_metadata)
 ON CONFLICT(id) DO UPDATE SET user_id=excluded.user_id,session_id=excluded.session_id,binding=excluded.binding,endpoint=excluded.endpoint,keys=excluded.keys,metadata=excluded.metadata,
 created_at=CASE WHEN web_push_devices.binding<>excluded.binding OR web_push_devices.user_id<>excluded.user_id THEN now() ELSE web_push_devices.created_at END,updated_at=now();
END $$;
CREATE OR REPLACE FUNCTION public.remove_web_push_device(_device uuid,_secret text,_binding uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
 DELETE FROM public.web_push_devices WHERE id=_device AND binding=_binding AND secret_hash=encode(sha256(_secret::bytea),'hex')
$$;
CREATE OR REPLACE FUNCTION public.web_push_device_status(_user uuid,_session uuid,_device uuid,_secret text,_binding uuid,_endpoint text DEFAULT NULL,_keys jsonb DEFAULT NULL) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT public.web_push_session_valid(_user,_session) AND EXISTS(SELECT 1 FROM public.web_push_devices WHERE id=_device AND user_id=_user AND session_id=_session AND binding=_binding AND secret_hash=encode(sha256(_secret::bytea),'hex') AND (_endpoint IS NULL OR endpoint=_endpoint) AND (_keys IS NULL OR keys=_keys))
$$;
CREATE OR REPLACE FUNCTION public.queue_web_push_notice() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.viewer_id IS DISTINCT FROM auth.uid() THEN
  INSERT INTO public.web_push_events(recipient_id,notice_id) VALUES(NEW.viewer_id,NEW.id) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 -- Business saves and the existing durable inbox must survive push queue failures.
 RAISE WARNING 'Web push event could not be queued'; RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS customer_notice_web_push ON public.customer_notifications;
CREATE TRIGGER customer_notice_web_push AFTER INSERT ON public.customer_notifications FOR EACH ROW EXECUTE FUNCTION public.queue_web_push_notice();

CREATE OR REPLACE FUNCTION public.web_push_event_allowed(_device uuid,_event uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.web_push_devices d JOIN public.web_push_events e ON e.recipient_id=d.user_id
 JOIN public.user_roles r ON r.user_id=d.user_id
 WHERE d.id=_device AND e.id=_event AND public.web_push_session_valid(d.user_id,d.session_id)
 AND e.created_at>now()-interval '24 hours'
 AND CASE WHEN e.notice_id IS NOT NULL THEN r.role='customer' AND EXISTS(
  SELECT 1 FROM public.customer_notifications n JOIN public.customer_access ca ON ca.viewer_id=n.viewer_id AND ca.owner_id=n.owner_id AND ca.customer_id=n.customer_id
  JOIN public.customers c ON c.id=n.customer_id AND c.user_id=n.owner_id
  WHERE n.id=e.notice_id AND n.viewer_id=d.user_id AND n.read_at IS NULL AND
  CASE WHEN n.kind='payment' THEN public.customer_has_payment_due(n.customer_id,n.owner_id)
   WHEN n.kind='account' THEN n.animal_id IS NULL
   ELSE EXISTS(SELECT 1 FROM public.animals a WHERE a.id=n.animal_id AND a.user_id=n.owner_id AND a.owner_id=n.customer_id) END)
 ELSE r.role='owner' AND e.event_day=(now() AT TIME ZONE 'Asia/Kolkata')::date AND
  CASE WHEN e.owner_kind='payment' THEN EXISTS(SELECT 1 FROM public.customers c WHERE c.user_id=d.user_id AND public.customer_has_payment_due(c.id,d.user_id))
  ELSE EXISTS(SELECT 1 FROM public.animals a WHERE a.id=e.animal_id AND a.user_id=d.user_id AND a.status='Active' AND a.vaccine_due<=(now() AT TIME ZONE 'Asia/Kolkata')::date) END END)
$$;
CREATE OR REPLACE FUNCTION public.fill_web_push_jobs() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE today date:=(now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
 -- Customers with a browser subscription also get the existing automatic daily debt reminder.
 INSERT INTO public.customer_notifications(viewer_id,owner_id,customer_id,animal_id,kind,title,message)
 SELECT DISTINCT d.user_id,c.user_id,c.id,NULL,'payment','Payment reminder','Open your farm account for the latest payment status.'
 FROM public.web_push_devices d JOIN public.customer_access ca ON ca.viewer_id=d.user_id
 JOIN public.customers c ON c.id=ca.customer_id AND c.user_id=ca.owner_id
 JOIN public.user_roles r ON r.user_id=d.user_id AND r.role='customer'
 WHERE public.web_push_session_valid(d.user_id,d.session_id) AND public.customer_has_payment_due(c.id,c.user_id)
 AND NOT EXISTS(SELECT 1 FROM public.customer_notifications n WHERE n.viewer_id=d.user_id AND n.owner_id=c.user_id AND n.customer_id=c.id AND n.kind='payment' AND n.reminder_day=current_date)
 ON CONFLICT DO NOTHING;
 INSERT INTO public.web_push_events(recipient_id,owner_kind,event_day)
 SELECT DISTINCT d.user_id,'payment',today FROM public.web_push_devices d JOIN public.user_roles r ON r.user_id=d.user_id AND r.role='owner'
 WHERE EXISTS(SELECT 1 FROM public.customers c WHERE c.user_id=d.user_id AND public.customer_has_payment_due(c.id,d.user_id)) ON CONFLICT DO NOTHING;
 INSERT INTO public.web_push_events(recipient_id,owner_kind,animal_id,event_day)
 SELECT DISTINCT d.user_id,'vaccine',a.id,today FROM public.web_push_devices d JOIN public.user_roles r ON r.user_id=d.user_id AND r.role='owner'
 JOIN public.animals a ON a.user_id=d.user_id AND a.status='Active' AND a.vaccine_due<=today ON CONFLICT DO NOTHING;
 INSERT INTO public.web_push_jobs(event_id,device_id,binding)
 SELECT e.id,d.id,d.binding FROM public.web_push_events e JOIN public.web_push_devices d ON d.user_id=e.recipient_id
 WHERE e.created_at>now()-interval '24 hours' AND (e.owner_kind IS NOT NULL OR e.created_at>=d.created_at)
 AND public.web_push_event_allowed(d.id,e.id) ON CONFLICT DO NOTHING;
 UPDATE public.web_push_jobs SET state='dropped',lease=NULL WHERE state='pending' AND attempts>=8 AND next_attempt<now();
 DELETE FROM public.web_push_events WHERE created_at<now()-interval '7 days';
 DELETE FROM public.web_push_devices WHERE NOT public.web_push_session_valid(user_id,session_id);
END $$;
CREATE OR REPLACE FUNCTION public.claim_web_push_jobs() RETURNS TABLE(job_id uuid,claim uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 INSERT INTO public.web_push_delivery_state(id,last_run) VALUES(true,now()) ON CONFLICT(id) DO UPDATE SET last_run=excluded.last_run;
 PERFORM public.fill_web_push_jobs();
 RETURN QUERY WITH picked AS (
 SELECT j.id FROM public.web_push_jobs j JOIN public.web_push_events e ON e.id=j.event_id LEFT JOIN public.customer_notifications n ON n.id=e.notice_id
 WHERE j.state='pending' AND j.next_attempt<=now() AND j.attempts<8
 ORDER BY CASE WHEN n.title ILIKE '%health%' OR n.title ILIKE '%payment%' THEN 0 ELSE 1 END,j.created_at,j.id LIMIT 10 FOR UPDATE OF j SKIP LOCKED
 ) UPDATE public.web_push_jobs j SET lease=gen_random_uuid(),attempts=j.attempts+1,next_attempt=now()+interval '2 minutes'
 FROM picked WHERE picked.id=j.id RETURNING j.id,j.lease;
END $$;
CREATE OR REPLACE FUNCTION public.authorize_web_push_job(_job uuid,_claim uuid) RETURNS TABLE(endpoint text,keys jsonb,binding uuid,event_id uuid,code text,path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT d.endpoint,d.keys,d.binding,e.id,
 CASE WHEN e.owner_kind IS NOT NULL THEN 'owner_'||e.owner_kind WHEN n.kind='payment' OR n.title ILIKE '%payment%' THEN 'payment'
 WHEN n.title ILIKE '%health%' THEN 'health' WHEN n.title ILIKE '%vaccin%' THEN 'vaccine' WHEN n.title ILIKE '%growth%' OR n.title ILIKE '%weight%' THEN 'growth' ELSE 'account' END,
 CASE WHEN e.owner_kind='payment' THEN '/customers' WHEN e.owner_kind='vaccine' THEN '/animals/'||e.animal_id
 WHEN n.animal_id IS NOT NULL THEN '/animals/'||n.animal_id ELSE '/my-animals' END
 FROM public.web_push_jobs j JOIN public.web_push_events e ON e.id=j.event_id JOIN public.web_push_devices d ON d.id=j.device_id LEFT JOIN public.customer_notifications n ON n.id=e.notice_id
 WHERE j.id=_job AND j.lease=_claim AND j.state='pending' AND j.binding=d.binding AND public.web_push_event_allowed(d.id,e.id)
$$;
CREATE OR REPLACE FUNCTION public.finish_web_push_job(_job uuid,_claim uuid,_result text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF _result NOT IN ('sent','retry','drop','expired') THEN RAISE EXCEPTION 'Invalid delivery state'; END IF;
 IF _result='expired' THEN
  DELETE FROM public.web_push_devices d USING public.web_push_jobs j WHERE j.id=_job AND j.lease=_claim AND j.device_id=d.id AND j.binding=d.binding; RETURN;
 END IF;
 UPDATE public.web_push_jobs SET state=CASE WHEN _result='sent' THEN 'sent' WHEN _result='retry' AND attempts<8 THEN 'pending' ELSE 'dropped' END,
 next_attempt=now()+make_interval(secs=>least(3600,30*power(2,attempts)::integer)),lease=NULL WHERE id=_job AND lease=_claim;
END $$;
-- Do not expose capabilities, endpoints, auth sessions or privileged delivery RPCs.
REVOKE ALL ON FUNCTION public.web_push_session_valid(uuid,uuid),public.bind_web_push_device(uuid,uuid,uuid,text,uuid,text,jsonb,jsonb),public.remove_web_push_device(uuid,text,uuid),
 public.web_push_device_status(uuid,uuid,uuid,text,uuid,text,jsonb),public.queue_web_push_notice(),public.web_push_event_allowed(uuid,uuid),public.fill_web_push_jobs(),
 public.claim_web_push_jobs(),public.authorize_web_push_job(uuid,uuid),public.finish_web_push_job(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.web_push_session_valid(uuid,uuid),public.bind_web_push_device(uuid,uuid,uuid,text,uuid,text,jsonb,jsonb),public.remove_web_push_device(uuid,text,uuid),
 public.web_push_device_status(uuid,uuid,uuid,text,uuid,text,jsonb),public.fill_web_push_jobs(),public.claim_web_push_jobs(),public.authorize_web_push_job(uuid,uuid),public.finish_web_push_job(uuid,uuid,text) TO service_role;