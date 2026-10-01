CREATE OR REPLACE FUNCTION knowledge.activate_extracted_document(
  target_extracted_document_id TEXT,
  activation_metadata JSONB DEFAULT '{}'::JSONB
)
RETURNS TABLE (
  previous_extracted_document_id TEXT,
  activated_extracted_document_id TEXT
)
LANGUAGE plpgsql
AS $$
DECLARE
  target_source_id TEXT;
  target_version_id TEXT;
  previous_id TEXT;
  previous_version_id TEXT;
  target_status TEXT;
  target_failed_pages INTEGER;
BEGIN
  SELECT source_id, version_id, extraction_status, failed_pages
    INTO target_source_id, target_version_id, target_status, target_failed_pages
  FROM knowledge.extracted_documents
  WHERE extracted_document_id = target_extracted_document_id
  FOR UPDATE;

  IF target_source_id IS NULL THEN
    RAISE EXCEPTION 'extracted document not found';
  END IF;
  IF target_status <> 'succeeded' OR target_failed_pages <> 0 THEN
    RAISE EXCEPTION 'only fully successful extracted documents can become active';
  END IF;

  PERFORM 1 FROM knowledge.source_versions
  WHERE version_id = target_version_id AND source_id = target_source_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'registered source version not found';
  END IF;

  SELECT extracted_document_id INTO previous_id
  FROM knowledge.extracted_documents
  WHERE source_id = target_source_id AND is_active
  FOR UPDATE;

  SELECT version_id INTO previous_version_id
  FROM knowledge.source_versions
  WHERE source_id = target_source_id AND is_active
  FOR UPDATE;

  UPDATE knowledge.extracted_documents
  SET is_active = FALSE, deactivated_at = NOW()
  WHERE source_id = target_source_id
    AND is_active
    AND extracted_document_id <> target_extracted_document_id;

  UPDATE knowledge.source_versions
  SET is_active = FALSE,
      superseded_at = COALESCE(superseded_at, NOW()),
      status = CASE WHEN status = 'current' THEN 'historical' ELSE status END
  WHERE source_id = target_source_id
    AND is_active
    AND version_id <> target_version_id;

  UPDATE knowledge.source_versions
  SET is_active = TRUE,
      activated_at = COALESCE(activated_at, NOW()),
      superseded_at = NULL,
      metadata = metadata - 'awaitingSuccessfulExtraction'
  WHERE version_id = target_version_id;

  UPDATE knowledge.extracted_documents
  SET is_active = TRUE, activated_at = COALESCE(activated_at, NOW()), deactivated_at = NULL
  WHERE extracted_document_id = target_extracted_document_id;

  INSERT INTO knowledge.extraction_activation_history (
    activation_id,
    source_id,
    previous_extracted_document_id,
    activated_extracted_document_id,
    metadata
  ) VALUES (
    'activation_' || MD5(target_extracted_document_id || '|' || CLOCK_TIMESTAMP()::TEXT),
    target_source_id,
    CASE WHEN previous_id = target_extracted_document_id THEN NULL ELSE previous_id END,
    target_extracted_document_id,
    activation_metadata || JSONB_BUILD_OBJECT(
      'previousVersionId', previous_version_id,
      'activatedVersionId', target_version_id
    )
  );

  RETURN QUERY SELECT previous_id, target_extracted_document_id;
END
$$;
