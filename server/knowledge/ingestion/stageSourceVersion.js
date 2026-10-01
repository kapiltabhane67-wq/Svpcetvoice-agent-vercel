const rowsFrom = (result) => Array.isArray(result) ? result : (result?.rows || []);

export async function stageReplacementSourceVersion(database, previousRecord, acquisition) {
  await database.query(
    `INSERT INTO knowledge.content_objects (content_hash_sha256, mime_type, byte_length, metadata)
     VALUES ($1,$2,$3,$4::jsonb)
     ON CONFLICT (content_hash_sha256) DO UPDATE SET
       mime_type = COALESCE(knowledge.content_objects.mime_type, EXCLUDED.mime_type),
       byte_length = COALESCE(knowledge.content_objects.byte_length, EXCLUDED.byte_length)`,
    [
      acquisition.contentHash,
      acquisition.contentType,
      acquisition.byteLength,
      JSON.stringify({ ingestionStage: 5, replacementOfVersionId: previousRecord.version_id })
    ]
  );

  const existing = rowsFrom(await database.query(
    `SELECT version_id FROM knowledge.source_versions
     WHERE source_id = $1 AND content_hash_sha256 = $2`,
    [previousRecord.source_id, acquisition.contentHash]
  ))[0];
  const versionId = existing?.version_id
    || `${previousRecord.source_id}:${acquisition.contentHash.slice(0, 24)}`;

  await database.query(
    `INSERT INTO knowledge.source_versions (
       version_id, source_id, version_key, content_hash_sha256, academic_year,
       source_date, status, original_url, final_url, file_name, mime_type,
       is_active, metadata
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,FALSE,$12::jsonb)
     ON CONFLICT (source_id, content_hash_sha256) DO UPDATE SET
       original_url = COALESCE(knowledge.source_versions.original_url, EXCLUDED.original_url),
       final_url = EXCLUDED.final_url,
       mime_type = EXCLUDED.mime_type,
       metadata = knowledge.source_versions.metadata || EXCLUDED.metadata`,
    [
      versionId,
      previousRecord.source_id,
      acquisition.contentHash.slice(0, 16),
      acquisition.contentHash,
      previousRecord.academic_year,
      previousRecord.source_date,
      previousRecord.version_status,
      previousRecord.original_url || acquisition.requestedUrl,
      acquisition.finalUrl,
      previousRecord.file_name,
      acquisition.contentType,
      JSON.stringify({
        stagedBy: 'stage5-ingestion',
        replacementOfVersionId: previousRecord.version_id,
        previousContentHash: previousRecord.content_hash_sha256,
        awaitingSuccessfulExtraction: true
      })
    ]
  );

  return versionId;
}
