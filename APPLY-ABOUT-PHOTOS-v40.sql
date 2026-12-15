-- Apply after v39. Safe to rerun; preserves content and uploaded objects.
BEGIN;
-- Private About Us photos. Preserve published content, membership and existing objects.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('farm-about','farm-about',false,3145728,ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT(id) DO UPDATE SET public=false,file_size_limit=3145728,allowed_mime_types=excluded.allowed_mime_types;

CREATE OR REPLACE FUNCTION public.can_read_about_photo(_path text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT _path ~ '^about/[0-9a-f-]{36}\.(jpg|png|webp)$' AND (
  public.is_platform_superadmin() OR EXISTS (
   SELECT 1 FROM public.farm_about_content c WHERE c.id AND (
    c.document->>'heroPath'=_path OR EXISTS (
     SELECT 1 FROM jsonb_array_elements(c.document->'owners') owner WHERE owner->>'photoPath'=_path
    )
   )
  )
 )
$$;
REVOKE ALL ON FUNCTION public.can_read_about_photo(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.can_read_about_photo(text) TO anon,authenticated;
DROP POLICY IF EXISTS "curated about photo read" ON storage.objects;
CREATE POLICY "curated about photo read" ON storage.objects FOR SELECT TO anon,authenticated
 USING(bucket_id='farm-about' AND public.can_read_about_photo(name));
DROP POLICY IF EXISTS "superadmin about photo insert" ON storage.objects;
CREATE POLICY "superadmin about photo insert" ON storage.objects FOR INSERT TO authenticated
 WITH CHECK(bucket_id='farm-about' AND public.is_platform_superadmin() AND name ~ '^about/[0-9a-f-]{36}\.(jpg|png|webp)$');
-- Append-only uploads: no overwrite/delete policy is added.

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

NOTIFY pgrst, 'reload schema';

COMMIT;
