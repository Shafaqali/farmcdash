DROP TRIGGER IF EXISTS farm_about_photo_availability ON public.farm_about_content;
COMMENT ON FUNCTION public.validate_farm_about_photo_availability() IS 'DEPRECATED: public-bucket requirement retired; save_farm_about validates uploaded photo paths and can_read_about_photo restricts signed reads.';
NOTIFY pgrst, 'reload schema';