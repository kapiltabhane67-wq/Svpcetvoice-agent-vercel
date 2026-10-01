import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';
import { phdDepartments, sourceCandidates } from '../knowledge/sourceRegistry/candidateManifest.js';
import { trustedSourceHosts } from '../knowledge/sourceRegistry/trustedSources.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(scriptDirectory, '..', '.env') });

const rowsFrom = (result) => Array.isArray(result) ? result : (result?.rows || []);

async function main() {
  const database = getKnowledgeDatabase();
  const sourceIds = sourceCandidates.map(({ id }) => id);
  const [
    sourceRows,
    activeVersionRows,
    allVersionSummaryRows,
    discoveryRows,
    relationshipRows,
    conflictRows,
    restrictedViolationRows,
    staleAttemptRows,
    forbiddenTableRows
  ] = await Promise.all([
    database.query(
      `SELECT source_id, canonical_uri, classification, access_class, public_retrieval,
              trusted_domain, source_type
       FROM knowledge.sources
       WHERE source_id = ANY($1::TEXT[])
       ORDER BY source_id`,
      [sourceIds]
    ),
    database.query(
      `SELECT sv.source_id, sv.content_hash_sha256, sv.status, sv.original_url, sv.final_url, sv.mime_type
       FROM knowledge.source_versions sv
       WHERE sv.source_id = ANY($1::TEXT[]) AND sv.is_active
       ORDER BY sv.source_id`,
      [sourceIds]
    ),
    database.query(
      `SELECT COUNT(*)::INT AS versions,
              COUNT(DISTINCT content_hash_sha256)::INT AS unique_hashes
       FROM knowledge.source_versions
       WHERE source_id = ANY($1::TEXT[])`,
      [sourceIds]
    ),
    database.query(
      `SELECT sd.source_id, sd.original_url, sd.discovered_from_url, sd.website_section,
              sd.metadata->'appliesTo' AS applies_to
       FROM knowledge.source_discoveries sd
       WHERE sd.source_id = ANY($1::TEXT[])
       ORDER BY sd.source_id, sd.website_section`,
      [sourceIds]
    ),
    database.query(
      `SELECT relationship_type, COUNT(*)::INT AS count
       FROM knowledge.source_relationships
       WHERE from_source_id = ANY($1::TEXT[]) OR to_source_id = ANY($1::TEXT[])
       GROUP BY relationship_type
       ORDER BY relationship_type`,
      [sourceIds]
    ),
    database.query(
      `SELECT COUNT(*)::INT AS count
       FROM knowledge.source_conflicts
       WHERE conflict_id LIKE 'conflict-%'`
    ),
    database.query(
      `SELECT source_id
       FROM knowledge.sources
       WHERE source_id = ANY($1::TEXT[])
         AND access_class <> 'public'
         AND public_retrieval`,
      [sourceIds]
    ),
    database.query(
      `SELECT source_id, requested_url, final_url, status, error_code
       FROM knowledge.source_acquisition_attempts
       WHERE source_id = ANY($1::TEXT[]) AND status <> 'succeeded'
       ORDER BY attempted_at, source_id`,
      [sourceIds]
    ),
    database.query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'knowledge'
         AND table_name IN ('structured_facts', 'knowledge_chunks', 'embeddings', 'canonical_answers')`
    )
  ]);

  const sources = rowsFrom(sourceRows);
  const activeVersions = rowsFrom(activeVersionRows);
  const discoveries = rowsFrom(discoveryRows);
  const relationshipCounts = Object.fromEntries(rowsFrom(relationshipRows).map(({ relationship_type, count }) => [relationship_type, Number(count)]));
  const classifications = sources.reduce((counts, source) => {
    counts[source.classification] = (counts[source.classification] || 0) + 1;
    return counts;
  }, {});
  const contentKinds = activeVersions.reduce((counts, version) => {
    const kind = version.mime_type?.includes('pdf') ? 'pdf' : 'html';
    counts[kind] += 1;
    return counts;
  }, { pdf: 0, html: 0 });
  const repeatedPhdDiscoveries = discoveries.filter(({ website_section }) => phdDepartments.includes(website_section));
  const untrustedSources = sources.filter(({ trusted_domain }) => !trustedSourceHosts.includes(trusted_domain));
  const restricted = sources.filter(({ access_class }) => access_class === 'restricted_pii');
  const uniqueActiveHashes = new Set(activeVersions.map(({ content_hash_sha256 }) => content_hash_sha256));

  const bca = activeVersions.find(({ source_id }) => source_id === 'svpcet-bca-academic');
  const mca = activeVersions.find(({ source_id }) => source_id === 'svpcet-mca-academic');
  const staleUrlCorrections = [bca, mca].filter(Boolean).map(({ source_id, original_url, final_url }) => ({
    sourceId: source_id,
    bootstrapOriginalUrl: original_url,
    currentCanonicalUrl: final_url,
    preserved: original_url !== final_url
  }));

  const report = {
    ok: sources.length === 44
      && activeVersions.length === 44
      && uniqueActiveHashes.size === 44
      && discoveries.length >= 86
      && repeatedPhdDiscoveries.length === 56
      && relationshipCounts.links_to === 14
      && Number(rowsFrom(conflictRows)[0]?.count) === 10
      && restricted.length === 3
      && rowsFrom(restrictedViolationRows).length === 0
      && untrustedSources.length === 0
      && rowsFrom(forbiddenTableRows).length === 0
      && staleUrlCorrections.every(({ preserved }) => preserved),
    candidateSources: sourceCandidates.length,
    sourceRecords: sources.length,
    activeVersions: activeVersions.length,
    uniqueActiveContentHashes: uniqueActiveHashes.size,
    versionHistory: {
      versions: Number(rowsFrom(allVersionSummaryRows)[0]?.versions || 0),
      uniqueHashes: Number(rowsFrom(allVersionSummaryRows)[0]?.unique_hashes || 0)
    },
    classifications: {
      current: classifications.current || 0,
      historical: classifications.historical || 0,
      reference: classifications.reference || 0,
      candidateUnverified: classifications.candidate_unverified || 0,
      restrictedPii: restricted.length
    },
    contentKinds,
    discoveries: {
      total: discoveries.length,
      repeatedPhdDepartmentRecords: repeatedPhdDiscoveries.length
    },
    relationships: relationshipCounts,
    conflicts: Number(rowsFrom(conflictRows)[0]?.count || 0),
    whitelist: {
      untrustedSources: untrustedSources.map(({ source_id, trusted_domain }) => ({ sourceId: source_id, host: trusted_domain }))
    },
    privacy: {
      restrictedSources: restricted.map(({ source_id }) => source_id),
      restrictedMarkedPublic: rowsFrom(restrictedViolationRows).length
    },
    unresolvedAcquisitionAttempts: rowsFrom(staleAttemptRows),
    staleUrlCorrections,
    forbiddenStage3Tables: rowsFrom(forbiddenTableRows).map(({ table_name }) => table_name)
  };

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Source registry validation failed: ${error.message}`);
  process.exitCode = 1;
});
