-- Curated About Us is public content, completely separate from private farm records/photos.
CREATE TABLE public.farm_about_content (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 document jsonb NOT NULL DEFAULT '{"farmName":"Star Goats Farm","tagline":"","description":"","location":"","phone":"","email":"","heroPath":"","owners":[],"journey":[]}'::jsonb,
 revision integer NOT NULL DEFAULT 0,
 updated_at timestamptz NOT NULL DEFAULT now(),updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);
CREATE INDEX farm_about_content_updated_by_idx ON public.farm_about_content(updated_by);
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

-- The workspace blocks public buckets. Text-only publishing remains available;
-- photo publishing is explicitly blocked until farm-about can be public.
CREATE OR REPLACE FUNCTION public.validate_farm_about_photo_availability() RETURNS trigger
LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF (NEW.document->>'heroPath'<>'' OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.document->'owners') o WHERE o->>'photoPath'<>''))
 AND NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='farm-about' AND public) THEN
 RAISE EXCEPTION 'Public About Us photos are blocked by workspace privacy settings. Publish without photos or enable public buckets first.';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER farm_about_photo_availability BEFORE INSERT OR UPDATE OF document ON public.farm_about_content FOR EACH ROW EXECUTE FUNCTION public.validate_farm_about_photo_availability();
CREATE POLICY "superadmin about photo insert" ON storage.objects FOR INSERT TO authenticated
 WITH CHECK(bucket_id='farm-about' AND (select public.is_platform_superadmin()) AND name ~ '^about/[0-9a-f-]{36}\.(jpg|png|webp)$');
NOTIFY pgrst, 'reload schema';
