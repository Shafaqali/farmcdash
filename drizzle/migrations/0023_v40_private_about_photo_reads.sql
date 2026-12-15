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
CREATE POLICY "curated about photo read" ON storage.objects FOR SELECT TO anon,authenticated
 USING(bucket_id='farm-about' AND public.can_read_about_photo(name));
NOTIFY pgrst, 'reload schema';