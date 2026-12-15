-- Separate drafts from published legal content; preserve all farm data and existing roles.
CREATE TABLE IF NOT EXISTS public.platform_legal_documents (
 kind text PRIMARY KEY CHECK(kind IN ('privacy','terms')),
 draft jsonb NOT NULL,
 draft_revision integer NOT NULL DEFAULT 0 CHECK(draft_revision>=0),
 published jsonb,
 published_revision integer,
 published_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);
ALTER TABLE public.platform_legal_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_legal_documents FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.platform_legal_documents TO service_role;
INSERT INTO public.platform_legal_documents(kind,draft) VALUES
 ('privacy','{"title":"Privacy Policy","effectiveDate":"","introduction":"","sections":[]}'::jsonb),
 ('terms','{"title":"Terms & Conditions","effectiveDate":"","introduction":"","sections":[]}'::jsonb)
ON CONFLICT(kind) DO NOTHING;

CREATE OR REPLACE FUNCTION public.read_legal_page(_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF _kind IS NULL OR _kind NOT IN ('privacy','terms') THEN RAISE EXCEPTION 'Invalid legal page'; END IF;
 RETURN (SELECT jsonb_build_object('document',published,'revision',published_revision,'published_at',published_at)
  FROM public.platform_legal_documents WHERE kind=_kind);
END $$;
REVOKE ALL ON FUNCTION public.read_legal_page(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_legal_page(text) TO anon,authenticated;

CREATE OR REPLACE FUNCTION public.admin_read_legal_page(_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NOT public.is_platform_superadmin() THEN RAISE EXCEPTION 'Superadmin access required' USING ERRCODE='42501'; END IF;
 IF _kind IS NULL OR _kind NOT IN ('privacy','terms') THEN RAISE EXCEPTION 'Invalid legal page'; END IF;
 RETURN (SELECT jsonb_build_object('draft',draft,'revision',draft_revision,'published',published,
  'published_revision',published_revision,'published_at',published_at,'updated_at',updated_at)
  FROM public.platform_legal_documents WHERE kind=_kind);
END $$;
REVOKE ALL ON FUNCTION public.admin_read_legal_page(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_read_legal_page(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.save_legal_page(_kind text,_document jsonb,_revision integer,_action text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE section jsonb; field text; current_revision integer; effective date;
BEGIN
 IF NOT public.is_platform_superadmin() THEN RAISE EXCEPTION 'Superadmin access required' USING ERRCODE='42501'; END IF;
 IF _kind IS NULL OR _kind NOT IN ('privacy','terms') OR _action IS NULL OR _action NOT IN ('draft','publish') THEN RAISE EXCEPTION 'Invalid legal action'; END IF;
 IF _document IS NULL OR jsonb_typeof(_document) IS DISTINCT FROM 'object' OR octet_length(_document::text)>200000 THEN RAISE EXCEPTION 'Legal content is invalid or too large'; END IF;
 IF NOT(_document ?& ARRAY['title','effectiveDate','introduction','sections']) OR
  EXISTS(SELECT 1 FROM jsonb_object_keys(_document) k WHERE k NOT IN ('title','effectiveDate','introduction','sections')) THEN RAISE EXCEPTION 'Invalid legal content fields'; END IF;
 FOREACH field IN ARRAY ARRAY['title','effectiveDate','introduction'] LOOP
  IF jsonb_typeof(_document->field) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Invalid legal text'; END IF;
 END LOOP;
 IF length(trim(_document->>'title')) NOT BETWEEN 1 AND 120 OR length(_document->>'introduction')>5000 THEN RAISE EXCEPTION 'Check the page title or introduction length'; END IF;
 IF _document->>'effectiveDate'<>'' THEN
  IF _document->>'effectiveDate' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'Enter a valid effective date'; END IF;
  effective := (_document->>'effectiveDate')::date;
 END IF;
 IF jsonb_typeof(_document->'sections') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid legal sections'; END IF;
 IF jsonb_array_length(_document->'sections')>40 THEN RAISE EXCEPTION 'Use at most 40 sections'; END IF;
 FOR section IN SELECT value FROM jsonb_array_elements(_document->'sections') LOOP
  IF jsonb_typeof(section) IS DISTINCT FROM 'object' OR NOT(section ?& ARRAY['id','heading','body']) OR
   EXISTS(SELECT 1 FROM jsonb_object_keys(section) k WHERE k NOT IN ('id','heading','body')) THEN RAISE EXCEPTION 'Invalid legal section'; END IF;
  FOREACH field IN ARRAY ARRAY['id','heading','body'] LOOP
   IF jsonb_typeof(section->field) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Invalid legal section text'; END IF;
  END LOOP;
  IF section->>'id' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' OR length(section->>'heading')>160 OR length(section->>'body')>10000 THEN RAISE EXCEPTION 'Check section identity or length'; END IF;
  IF _action='publish' AND (trim(section->>'heading')='' OR trim(section->>'body')='') THEN RAISE EXCEPTION 'Complete every section before publishing'; END IF;
 END LOOP;
 IF (SELECT count(*)<>count(DISTINCT value->>'id') FROM jsonb_array_elements(_document->'sections')) THEN RAISE EXCEPTION 'Duplicate legal section IDs'; END IF;
 IF _action='publish' AND (effective IS NULL OR (trim(_document->>'introduction')='' AND jsonb_array_length(_document->'sections')=0)) THEN RAISE EXCEPTION 'Add an effective date and policy text before publishing'; END IF;
 SELECT draft_revision INTO current_revision FROM public.platform_legal_documents WHERE kind=_kind FOR UPDATE;
 IF current_revision IS NULL THEN RAISE EXCEPTION 'Legal page is not configured'; END IF;
 IF _revision IS NULL OR current_revision<>_revision THEN RAISE EXCEPTION 'This page changed elsewhere. Reload before saving.' USING ERRCODE='40001'; END IF;
 UPDATE public.platform_legal_documents SET draft=_document,draft_revision=draft_revision+1,
  published=CASE WHEN _action='publish' THEN _document ELSE published END,
  published_revision=CASE WHEN _action='publish' THEN draft_revision+1 ELSE published_revision END,
  published_at=CASE WHEN _action='publish' THEN now() ELSE published_at END,
  updated_at=now(),updated_by=auth.uid() WHERE kind=_kind;
 RETURN public.admin_read_legal_page(_kind);
END $$;
REVOKE ALL ON FUNCTION public.save_legal_page(text,jsonb,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_legal_page(text,jsonb,integer,text) TO authenticated;
NOTIFY pgrst, 'reload schema';
