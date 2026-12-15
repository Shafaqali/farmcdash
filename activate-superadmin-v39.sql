-- Apply once on the existing v38 database. Run the entire file together.
-- Additive platform access. Existing owner/customer roles and policies are unchanged.
CREATE TABLE public.platform_superadmins (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.platform_superadmins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_superadmins FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.platform_superadmins TO service_role;

CREATE OR REPLACE FUNCTION public.is_platform_superadmin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS (
  SELECT 1 FROM public.platform_superadmins a JOIN auth.users u ON u.id=a.user_id
  WHERE a.user_id=auth.uid() AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until<now())
 )
$$;
REVOKE ALL ON FUNCTION public.is_platform_superadmin() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.is_platform_superadmin() TO authenticated,service_role;

-- Pin this grant to the existing, verified Auth identity. Never trust client email/metadata.
DO $$ DECLARE target uuid; BEGIN
 SELECT id INTO target FROM auth.users
 WHERE lower(email)='sakinzo.work@gmail.com' AND email_confirmed_at IS NOT NULL
   AND deleted_at IS NULL AND (banned_until IS NULL OR banned_until<now());
 IF target IS NULL THEN
  RAISE EXCEPTION 'Create and verify sakinzo.work@gmail.com in the existing app before applying v39';
 END IF;
 INSERT INTO public.platform_superadmins(user_id) VALUES(target) ON CONFLICT DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.superadmin_dashboard(_search text DEFAULT '', _page integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE result jsonb; BEGIN
 IF NOT public.is_platform_superadmin() THEN RAISE EXCEPTION 'Superadmin access required' USING ERRCODE='42501'; END IF;
 IF _page IS NULL OR _page<0 OR _page>100000 OR _search IS NULL OR length(_search)>100 THEN RAISE EXCEPTION 'Invalid search or page'; END IF;
 WITH owners AS (
  SELECT p.id,p.full_name,p.user_code,p.phone,p.created_at,u.email,
   (SELECT count(*) FROM public.customers c WHERE c.user_id=p.id) customers,
   (SELECT count(*) FROM public.animals a WHERE a.user_id=p.id) animals,
   (SELECT count(*) FROM public.customer_access ca WHERE ca.owner_id=p.id) customer_logins
  FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.id AND r.role='owner'
  JOIN auth.users u ON u.id=p.id WHERE u.deleted_at IS NULL
 ), filtered AS (
  SELECT * FROM owners WHERE _search='' OR position(lower(_search) IN lower(full_name||' '||coalesce(email,'')||' '||coalesce(user_code,'')))>0
 ), page AS (SELECT * FROM filtered ORDER BY created_at DESC,id LIMIT 20 OFFSET _page*20)
 SELECT jsonb_build_object('owners',(SELECT count(*) FROM owners),
  'customers',(SELECT count(*) FROM public.customers),
  'animals',(SELECT count(*) FROM public.animals),
  'active_animals',(SELECT count(*) FROM public.animals WHERE status='Active'),
  'customer_logins',(SELECT count(*) FROM public.user_roles WHERE role='customer'),
  'receipts_total',(SELECT coalesce(sum(amount),0) FROM public.payments),
  'matching',(SELECT count(*) FROM filtered),'rows',coalesce((SELECT jsonb_agg(to_jsonb(page)) FROM page),'[]'::jsonb)) INTO result;
 RETURN result;
END $$;

-- Read-only, paged records. No broadened RLS on the private farm tables.
CREATE OR REPLACE FUNCTION public.superadmin_farm_records(_owner uuid,_section text,_page integer DEFAULT 0,_search text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE result jsonb; BEGIN
 IF NOT public.is_platform_superadmin() THEN RAISE EXCEPTION 'Superadmin access required' USING ERRCODE='42501'; END IF;
 IF _owner IS NULL OR NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_owner AND role='owner') THEN RAISE EXCEPTION 'Farm owner not found'; END IF;
 IF _page IS NULL OR _page<0 OR _page>100000 OR _search IS NULL OR length(_search)>100 OR _section IS NULL OR _section NOT IN ('customers','animals','payments','health','weights','vaccinations') THEN RAISE EXCEPTION 'Invalid records request'; END IF;
 WITH records AS (
  SELECT c.id::text id,c.created_at::text sort_date,jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'email',c.email,'address',c.address,'village',c.village,'login_linked',EXISTS(SELECT 1 FROM public.customer_access ca WHERE ca.customer_id=c.id AND ca.owner_id=_owner),'animals',(SELECT count(*) FROM public.animals a WHERE a.owner_id=c.id AND a.user_id=_owner)) item
   FROM public.customers c WHERE _section='customers' AND c.user_id=_owner
  UNION ALL
  SELECT a.id,a.created_at::text,jsonb_build_object('id',a.id,'category',cat.name,'breed',a.breed,'customer',coalesce(c.name,'Personal farm animal'),'status',a.status,'care_started',a.arrival,'vaccine_due',a.vaccine_due,'monthly_charge',a.monthly_charge,'notes',a.notes)
   FROM public.animals a LEFT JOIN public.customers c ON c.id=a.owner_id AND c.user_id=_owner LEFT JOIN public.categories cat ON cat.id=a.category_id WHERE _section='animals' AND a.user_id=_owner
  UNION ALL
  SELECT p.id::text,p.date::text,jsonb_build_object('id',p.id,'customer',c.name,'amount',p.amount,'date',p.date,'animal_id',p.animal_id,'period_start',p.period_start)
   FROM public.payments p LEFT JOIN public.customers c ON c.id=p.customer_id AND c.user_id=_owner WHERE _section='payments' AND p.user_id=_owner
  UNION ALL
  SELECT h.id::text,h.created_at::text,to_jsonb(h)-'user_id' FROM public.animal_health h JOIN public.animals a ON a.id=h.animal_id AND a.user_id=_owner WHERE _section='health' AND h.user_id=_owner
  UNION ALL
  SELECT w.id::text,w.date::text,jsonb_build_object('id',w.id,'animal_id',w.animal_id,'date',w.date,'kg',w.kg) FROM public.weights w JOIN public.animals a ON a.id=w.animal_id AND a.user_id=_owner WHERE _section='weights' AND w.user_id=_owner
  UNION ALL
  SELECT v.id::text,v.date::text,jsonb_build_object('id',v.id,'animal_id',v.animal_id,'name',v.name,'date',v.date,'next_due',v.next_due) FROM public.vaccinations v JOIN public.animals a ON a.id=v.animal_id AND a.user_id=_owner WHERE _section='vaccinations' AND v.user_id=_owner
 ), filtered AS (SELECT * FROM records WHERE _search='' OR position(lower(_search) IN lower(item::text))>0),
 page AS (SELECT * FROM filtered ORDER BY sort_date DESC,id LIMIT 20 OFFSET _page*20)
 SELECT jsonb_build_object('total',(SELECT count(*) FROM filtered),'rows',coalesce((SELECT jsonb_agg(item ORDER BY sort_date DESC,id) FROM page),'[]'::jsonb)) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.superadmin_dashboard(text,integer),public.superadmin_farm_records(uuid,text,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.superadmin_dashboard(text,integer),public.superadmin_farm_records(uuid,text,integer,text) TO authenticated;

