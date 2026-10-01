-- Cached fact provenance also depends on page/document linkage. Page changes
-- must invalidate the public evidence cache, just like fact and access edits.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='knowledge.extracted_pages'::regclass
      AND tgname='service_revision_changed') THEN
    CREATE TRIGGER service_revision_changed AFTER INSERT OR UPDATE OR DELETE
      ON knowledge.extracted_pages FOR EACH ROW EXECUTE FUNCTION knowledge.bump_service_revision();
  END IF;
END $$;
