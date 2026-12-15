-- Apply once on the existing v38 database. Run the entire file together.
BEGIN;
-- Additive platform access. Existing owner/customer roles and policies are unchanged.
CREATE TABLE public.platform_superadmins (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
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

-- Curated About Us is public content, completely separate from private farm records/photos.
CREATE TABLE public.farm_about_content (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 document jsonb NOT NULL DEFAULT '{"farmName":"Star Goats Farm","tagline":"","description":"","location":"","phone":"","email":"","heroPath":"","owners":[],"journey":[]}'::jsonb,
 revision integer NOT NULL DEFAULT 0,
 updated_at timestamptz NOT NULL DEFAULT now(),updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
ALTER TABLE public.farm_about_content ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_about_content FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.farm_about_content TO service_role;
INSERT INTO public.farm_about_content(id) VALUES(true);

CREATE OR REPLACE FUNCTION public.read_farm_about() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT jsonb_build_object('document',document,'revision',revision,'updated_at',updated_at) FROM public.farm_about_content WHERE id
$$;
REVOKE ALL ON FUNCTION public.read_farm_about() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.read_farm_about() TO anon,authenticated;

CREATE OR REPLACE FUNCTION public.save_farm_about(_document jsonb,_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE item jsonb; field text; val text; current_revision integer; BEGIN
 IF NOT public.is_platform_superadmin() THEN RAISE EXCEPTION 'Superadmin access required' USING ERRCODE='42501'; END IF;
 IF _document IS NULL OR jsonb_typeof(_document)<>'object' OR octet_length(_document::text)>64000 THEN RAISE EXCEPTION 'Invalid About Us content'; END IF;
 IF NOT (_document ?& ARRAY['farmName','tagline','description','location','phone','email','heroPath','owners','journey']) OR
  EXISTS(SELECT 1 FROM jsonb_object_keys(_document) k WHERE k NOT IN ('farmName','tagline','description','location','phone','email','heroPath','owners','journey')) THEN RAISE EXCEPTION 'Invalid About Us fields'; END IF;
 FOREACH field IN ARRAY ARRAY['farmName','tagline','description','location','phone','email','heroPath'] LOOP
  IF jsonb_typeof(_document->field)<>'string' OR length(_document->>field)>(CASE WHEN field='description' THEN 10000 ELSE 300 END) THEN RAISE EXCEPTION 'Invalid About Us text'; END IF;
 END LOOP;
 IF length(trim(_document->>'farmName')) NOT BETWEEN 1 AND 120 OR length(_document->>'phone')>30 THEN RAISE EXCEPTION 'Invalid farm name or phone'; END IF;
 IF _document->>'email'<>'' AND (_document->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR length(_document->>'email')>254) THEN RAISE EXCEPTION 'Invalid public email'; END IF;
 IF jsonb_typeof(_document->'owners')<>'array' OR jsonb_typeof(_document->'journey')<>'array' OR jsonb_array_length(_document->'owners')>12 OR jsonb_array_length(_document->'journey')>30 THEN RAISE EXCEPTION 'Too many owners or journey entries'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(_document->'owners') LOOP
  IF jsonb_typeof(item)<>'object' OR NOT(item ?& ARRAY['id','name','role','bio','photoPath']) OR EXISTS(SELECT 1 FROM jsonb_object_keys(item) k WHERE k NOT IN ('id','name','role','bio','photoPath')) THEN RAISE EXCEPTION 'Invalid owner'; END IF;
  FOREACH field IN ARRAY ARRAY['id','name','role','bio','photoPath'] LOOP
   IF jsonb_typeof(item->field)<>'string' OR length(item->>field)>(CASE WHEN field='bio' THEN 5000 ELSE 300 END) THEN RAISE EXCEPTION 'Invalid owner details'; END IF;
  END LOOP;
  IF length(trim(item->>'name')) NOT BETWEEN 1 AND 120 OR item->>'id' !~ '^[0-9a-f-]{36}$' THEN RAISE EXCEPTION 'Invalid owner name or identity'; END IF;
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(_document->'journey') LOOP
  IF jsonb_typeof(item)<>'object' OR NOT(item ?& ARRAY['id','year','title','story']) OR EXISTS(SELECT 1 FROM jsonb_object_keys(item) k WHERE k NOT IN ('id','year','title','story')) THEN RAISE EXCEPTION 'Invalid journey entry'; END IF;
  FOREACH field IN ARRAY ARRAY['id','year','title','story'] LOOP
   IF jsonb_typeof(item->field)<>'string' OR length(item->>field)>(CASE WHEN field='story' THEN 5000 ELSE 160 END) THEN RAISE EXCEPTION 'Invalid journey text'; END IF;
  END LOOP;
  IF length(trim(item->>'title'))<1 OR length(item->>'year')>40 OR item->>'id' !~ '^[0-9a-f-]{36}$' THEN RAISE EXCEPTION 'Invalid journey title'; END IF;
 END LOOP;
 IF (SELECT count(*)<>count(DISTINCT value->>'id') FROM jsonb_array_elements(_document->'owners')) OR
    (SELECT count(*)<>count(DISTINCT value->>'id') FROM jsonb_array_elements(_document->'journey')) THEN RAISE EXCEPTION 'Duplicate entry IDs'; END IF;
 FOR val IN SELECT _document->>'heroPath' UNION ALL SELECT value->>'photoPath' FROM jsonb_array_elements(_document->'owners') LOOP
  IF val<>'' AND (val !~ '^about/[0-9a-f-]{36}\.(jpg|png|webp)$' OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='farm-about' AND name=val)) THEN RAISE EXCEPTION 'Upload a valid About Us photo before publishing'; END IF;
 END LOOP;
 SELECT revision INTO current_revision FROM public.farm_about_content WHERE id FOR UPDATE;
 IF _revision IS NULL OR current_revision<>_revision THEN RAISE EXCEPTION 'About Us changed elsewhere. Reload before publishing.' USING ERRCODE='40001'; END IF;
 UPDATE public.farm_about_content SET document=_document,revision=revision+1,updated_at=now(),updated_by=auth.uid() WHERE id;
 RETURN public.read_farm_about();
END $$;
REVOKE ALL ON FUNCTION public.save_farm_about(jsonb,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_farm_about(jsonb,integer) TO authenticated;

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('farm-about','farm-about',true,3145728,ARRAY['image/jpeg','image/png','image/webp']);
CREATE POLICY "superadmin about photo insert" ON storage.objects FOR INSERT TO authenticated
 WITH CHECK(bucket_id='farm-about' AND public.is_platform_superadmin() AND name ~ '^about/[0-9a-f-]{36}\.(jpg|png|webp)$');
-- Append-only public marketing photos: no overwrite/delete that could break published content.

COMMIT;
