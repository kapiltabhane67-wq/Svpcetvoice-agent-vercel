import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getKnowledgeDatabase } from '../db/knowledge.js';
import { knownSourceConflicts, phdDepartments, sourceCandidates } from '../knowledge/sourceRegistry/candidateManifest.js';
import { validateTrustedSourceUrl } from '../knowledge/sourceRegistry/trustedSources.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(scriptDirectory, '..', '.env') });

const MAX_REDIRECTS = 8;
const MAX_BYTES = 50 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 30_000;

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const stableId = (prefix, value) => `${prefix}_${sha256(value).slice(0, 32)}`;
const rowsFrom = (result) => Array.isArray(result) ? result : (result?.rows || []);

function canonicalUrl(value) {
  const url = new URL(value);
  url.hash = '';
  return url.toString();
}

function classifyBody(headers, body) {
  const contentType = (headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
  const magic = body.subarray(0, 5).toString('ascii');
  if (magic.startsWith('%PDF')) return { kind: 'pdf', contentType: contentType || 'application/pdf' };
  if (contentType.includes('pdf')) return { kind: 'pdf', contentType };
  if (contentType.includes('html')) return { kind: 'html', contentType };
  return { kind: 'other', contentType: contentType || 'application/octet-stream' };
}

async function fetchWithTrustedRedirects(candidate) {
  const requestedUrl = candidate.reacquireUrl || candidate.url;
  let currentUrl = requestedUrl;
  const redirectChain = [];

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    const whitelist = validateTrustedSourceUrl(currentUrl, { allowGoogleForm: candidate.allowGoogleForm });
    if (!whitelist.approved) {
      return {
        ok: false,
        requestedUrl,
        finalUrl: currentUrl,
        redirectChain,
        whitelistResult: 'rejected',
        errorCode: whitelist.reason,
        errorSummary: `Source URL rejected by whitelist: ${whitelist.reason}.`
      };
    }

    let response;
    try {
      response = await fetch(currentUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          'user-agent': 'SVPCET-Knowledge-Registry/1.0 (+official-source-validation)',
          accept: 'application/pdf,text/html;q=0.9,*/*;q=0.5'
        }
      });
    } catch (error) {
      return {
        ok: false,
        requestedUrl,
        finalUrl: currentUrl,
        redirectChain,
        whitelistResult: 'approved',
        errorCode: error.name === 'TimeoutError' ? 'fetch_timeout' : 'fetch_failed',
        errorSummary: 'The approved source could not be fetched.'
      };
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return {
          ok: false,
          requestedUrl,
          finalUrl: currentUrl,
          redirectChain,
          whitelistResult: 'approved',
          httpStatus: response.status,
          errorCode: 'redirect_without_location',
          errorSummary: 'The source returned a redirect without a Location header.'
        };
      }
      const nextUrl = new URL(location, currentUrl).toString();
      const nextWhitelist = validateTrustedSourceUrl(nextUrl, { allowGoogleForm: candidate.allowGoogleForm });
      redirectChain.push({ from: currentUrl, to: nextUrl, status: response.status, approved: nextWhitelist.approved });
      if (!nextWhitelist.approved) {
        return {
          ok: false,
          requestedUrl,
          finalUrl: nextUrl,
          redirectChain,
          whitelistResult: 'rejected',
          httpStatus: response.status,
          errorCode: `redirect_${nextWhitelist.reason}`,
          errorSummary: `Redirect target rejected by whitelist: ${nextWhitelist.reason}.`
        };
      }
      currentUrl = nextUrl;
      continue;
    }

    if (!response.ok) {
      return {
        ok: false,
        requestedUrl,
        finalUrl: currentUrl,
        redirectChain,
        whitelistResult: 'approved',
        httpStatus: response.status,
        errorCode: `http_${response.status}`,
        errorSummary: `The source returned HTTP ${response.status}.`
      };
    }

    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (declaredLength > MAX_BYTES) {
      return {
        ok: false,
        requestedUrl,
        finalUrl: currentUrl,
        redirectChain,
        whitelistResult: 'approved',
        httpStatus: response.status,
        errorCode: 'response_too_large',
        errorSummary: 'The source exceeds the Stage-2 acquisition size limit.'
      };
    }

    const body = Buffer.from(await response.arrayBuffer());
    if (body.length > MAX_BYTES) {
      return {
        ok: false,
        requestedUrl,
        finalUrl: currentUrl,
        redirectChain,
        whitelistResult: 'approved',
        httpStatus: response.status,
        errorCode: 'response_too_large',
        errorSummary: 'The downloaded source exceeds the Stage-2 acquisition size limit.'
      };
    }

    const detected = classifyBody(response.headers, body);
    return {
      ok: true,
      requestedUrl,
      finalUrl: canonicalUrl(currentUrl),
      finalHost: new URL(currentUrl).hostname.toLowerCase(),
      redirectChain,
      whitelistResult: 'approved',
      httpStatus: response.status,
      contentType: detected.contentType,
      kind: detected.kind,
      byteLength: body.length,
      contentHash: sha256(body),
      lastModified: response.headers.get('last-modified'),
      body
    };
  }

  return {
    ok: false,
    requestedUrl,
    finalUrl: currentUrl,
    redirectChain,
    whitelistResult: 'approved',
    errorCode: 'too_many_redirects',
    errorSummary: `The source exceeded ${MAX_REDIRECTS} redirects.`
  };
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run));
  return results;
}

function extractLinks(html, baseUrl) {
  const links = new Set();
  const expression = /href\s*=\s*["']([^"']+)["']/gi;
  let match;
  while ((match = expression.exec(html))) {
    try {
      links.add(canonicalUrl(new URL(match[1].replaceAll('&amp;', '&'), baseUrl).toString()));
    } catch (_error) {
      // Ignore malformed, non-HTTP and template href values.
    }
  }
  return links;
}

function isOfficiallyLinked(candidate, acquisition, acquisitionsByCandidateId, discoveryAcquisitionsByUrl) {
  if (!acquisition.ok) return false;
  if (canonicalUrl(candidate.discoveryPage) === canonicalUrl(candidate.reacquireUrl || candidate.url)) return true;
  const discoveryCandidate = sourceCandidates.find(({ url }) => canonicalUrl(url) === canonicalUrl(candidate.discoveryPage));
  const discoveryAcquisition = discoveryCandidate
    ? acquisitionsByCandidateId.get(discoveryCandidate.id)
    : discoveryAcquisitionsByUrl.get(canonicalUrl(candidate.discoveryPage));
  if (!discoveryAcquisition?.ok || discoveryAcquisition.kind !== 'html') return false;
  const links = extractLinks(discoveryAcquisition.body.toString('utf8'), discoveryAcquisition.finalUrl);
  const requested = canonicalUrl(candidate.reacquireUrl || candidate.url);
  const final = canonicalUrl(acquisition.finalUrl);
  if (links.has(requested) || links.has(final)) return true;
  const requestedPath = new URL(requested).pathname;
  const finalPath = new URL(final).pathname;
  return [...links].some((link) => {
    const pathName = new URL(link).pathname;
    return pathName === requestedPath || pathName === finalPath;
  });
}

function versionStatus(classification) {
  if (classification === 'historical') return 'historical';
  if (classification === 'candidate_unverified') return 'candidate_unverified';
  return 'current';
}

async function upsertSource(database, candidate, acquisition, classification, sourceId) {
  const finalUrl = acquisition.ok ? acquisition.finalUrl : candidate.url;
  const finalHost = acquisition.ok ? acquisition.finalHost : new URL(candidate.url).hostname.toLowerCase();
  const sourceType = candidate.allowGoogleForm
    ? 'official_linked_form'
    : `official_${acquisition.ok ? acquisition.kind : candidate.expectedKind}`;

  await database.query(
    `INSERT INTO knowledge.sources
      (source_id, canonical_uri, title, source_type, authority_group, trusted_domain,
       access_class, public_retrieval, active, classification, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE, TRUE, $8, NOW())
     ON CONFLICT (source_id) DO UPDATE SET
       canonical_uri = EXCLUDED.canonical_uri,
       title = EXCLUDED.title,
       source_type = EXCLUDED.source_type,
       authority_group = EXCLUDED.authority_group,
       trusted_domain = EXCLUDED.trusted_domain,
       access_class = EXCLUDED.access_class,
       public_retrieval = FALSE,
       active = TRUE,
       classification = EXCLUDED.classification,
       updated_at = NOW()`,
    [sourceId, finalUrl, candidate.title, sourceType, candidate.authorityGroup, finalHost, candidate.accessClass, classification]
  );
}

async function persistCandidate(database, candidate, acquisition, context) {
  const sourceId = context.sourceIdByCandidate.get(candidate.id);
  const officialLinkVerified = isOfficiallyLinked(
    candidate,
    acquisition,
    context.acquisitionsByCandidateId,
    context.discoveryAcquisitionsByUrl
  );
  const kindMatches = acquisition.ok && acquisition.kind === candidate.expectedKind;
  const needsManualReview = acquisition.ok && (!officialLinkVerified || !kindMatches);
  const classification = acquisition.ok && !needsManualReview ? candidate.classification : 'candidate_unverified';
  await upsertSource(database, candidate, acquisition, classification, sourceId);

  let versionId = null;
  if (acquisition.ok) {
    await database.query(
      `INSERT INTO knowledge.content_objects
        (content_hash_sha256, mime_type, byte_length, metadata)
       VALUES ($1, $2, $3, $4::JSONB)
       ON CONFLICT (content_hash_sha256) DO UPDATE SET
         mime_type = COALESCE(knowledge.content_objects.mime_type, EXCLUDED.mime_type),
         byte_length = COALESCE(knowledge.content_objects.byte_length, EXCLUDED.byte_length)`,
      [acquisition.contentHash, acquisition.contentType, acquisition.byteLength, JSON.stringify({ registryStage: 2 })]
    );

    versionId = `${sourceId}:${acquisition.contentHash.slice(0, 24)}`;
    const existingRows = rowsFrom(await database.query(
      `SELECT version_id
       FROM knowledge.source_versions
       WHERE source_id = $1 AND content_hash_sha256 = $2`,
      [sourceId, acquisition.contentHash]
    ));
    if (existingRows[0]?.version_id) versionId = existingRows[0].version_id;

    await database.query(
      `UPDATE knowledge.source_versions
       SET is_active = FALSE,
           superseded_at = COALESCE(superseded_at, NOW()),
           status = CASE WHEN status = 'current' THEN 'historical' ELSE status END
       WHERE source_id = $1 AND is_active AND content_hash_sha256 <> $2`,
      [sourceId, acquisition.contentHash]
    );
    await database.query(
      `INSERT INTO knowledge.source_versions
        (version_id, source_id, version_key, content_hash_sha256, academic_year, source_date,
         status, original_url, final_url, file_name, mime_type, is_active, metadata, activated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, TRUE, $12::JSONB, NOW())
       ON CONFLICT (source_id, content_hash_sha256) DO UPDATE SET
         academic_year = EXCLUDED.academic_year,
         source_date = EXCLUDED.source_date,
         status = EXCLUDED.status,
         original_url = EXCLUDED.original_url,
         final_url = EXCLUDED.final_url,
         file_name = EXCLUDED.file_name,
         mime_type = EXCLUDED.mime_type,
         is_active = TRUE,
         metadata = EXCLUDED.metadata,
         activated_at = COALESCE(knowledge.source_versions.activated_at, NOW()),
         superseded_at = NULL`,
      [
        versionId,
        sourceId,
        acquisition.contentHash.slice(0, 16),
        acquisition.contentHash,
        candidate.academicYear,
        candidate.publicationDate,
        versionStatus(classification),
        candidate.url,
        acquisition.finalUrl,
        new URL(acquisition.finalUrl).pathname.split('/').filter(Boolean).at(-1) || null,
        acquisition.contentType,
        JSON.stringify({
          bootstrapPages: candidate.bootstrapPages,
          bootstrapArtifactRole: candidate.bootstrapArtifactRole,
          officialLinkVerified,
          kindMatches,
          httpLastModified: acquisition.lastModified,
          purpose: candidate.purpose
        })
      ]
    );
  }

  const discoveryScopes = candidate.discoverySection.startsWith('Repeated under each PhD')
    ? candidate.appliesTo
    : [candidate.discoverySection];
  for (const section of discoveryScopes) {
    const discoveryId = stableId('discovery', `${sourceId}|${candidate.url}|${candidate.discoveryPage}|${section}`);
    await database.query(
      `INSERT INTO knowledge.source_discoveries
        (discovery_id, source_id, version_id, original_url, discovered_from_url,
         website_section, discovery_method, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, 'bootstrap_manifest_then_official_reacquisition', $7::JSONB)
       ON CONFLICT (discovery_id) DO UPDATE SET
         version_id = EXCLUDED.version_id,
         original_url = EXCLUDED.original_url,
         discovered_from_url = EXCLUDED.discovered_from_url,
         website_section = EXCLUDED.website_section,
         metadata = EXCLUDED.metadata`,
      [discoveryId, sourceId, versionId, candidate.url, candidate.discoveryPage, section, JSON.stringify({
        candidateId: candidate.id,
        bootstrapPages: candidate.bootstrapPages,
        officialLinkVerified,
        appliesTo: candidate.appliesTo
      })]
    );
  }

  for (const scope of candidate.appliesTo) {
    const scopeType = phdDepartments.includes(scope) ? 'department' : 'programme';
    const applicabilityId = stableId('applicability', `${sourceId}|${versionId || 'none'}|${scopeType}|${scope}`);
    await database.query(
      `INSERT INTO knowledge.source_applicability
        (applicability_id, source_id, version_id, scope_type, scope_key, rationale, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::JSONB)
       ON CONFLICT (applicability_id) DO UPDATE SET
         version_id = EXCLUDED.version_id,
         rationale = EXCLUDED.rationale,
         metadata = EXCLUDED.metadata`,
      [applicabilityId, sourceId, versionId, scopeType, scope, candidate.purpose, JSON.stringify({ candidateId: candidate.id })]
    );
  }

  const attemptStatus = acquisition.ok ? (needsManualReview ? 'manual_review' : 'succeeded') : 'failed';
  const attemptId = stableId('acquisition', `${sourceId}|${acquisition.requestedUrl || candidate.url}|${acquisition.finalUrl || ''}|${acquisition.contentHash || acquisition.errorCode || 'unknown'}`);
  await database.query(
    `INSERT INTO knowledge.source_acquisition_attempts
      (acquisition_attempt_id, source_id, requested_url, final_url, status, http_status,
       content_type, byte_length, content_hash_sha256, redirect_chain, whitelist_result,
       error_code, error_summary, attempted_at, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::JSONB, $11, $12, $13, NOW(), $14::JSONB)
     ON CONFLICT (acquisition_attempt_id) DO UPDATE SET
       status = EXCLUDED.status,
       http_status = EXCLUDED.http_status,
       final_url = EXCLUDED.final_url,
       redirect_chain = EXCLUDED.redirect_chain,
       whitelist_result = EXCLUDED.whitelist_result,
       error_code = EXCLUDED.error_code,
       error_summary = EXCLUDED.error_summary,
       attempted_at = NOW(),
       metadata = EXCLUDED.metadata`,
    [
      attemptId, sourceId, acquisition.requestedUrl || candidate.url, acquisition.finalUrl || null, attemptStatus,
      acquisition.httpStatus || null, acquisition.contentType || null, acquisition.byteLength || null,
      acquisition.contentHash || null, JSON.stringify(acquisition.redirectChain || []), acquisition.whitelistResult,
      acquisition.errorCode || (needsManualReview ? (!kindMatches ? 'content_kind_mismatch' : 'official_link_not_observed') : null),
      acquisition.errorSummary || (needsManualReview ? (!kindMatches ? `Expected ${candidate.expectedKind}, received ${acquisition.kind}.` : 'The source was fetched from an approved host but its link was not observed on the configured official discovery page.') : null),
      JSON.stringify({ officialLinkVerified, expectedKind: candidate.expectedKind, actualKind: acquisition.kind || null })
    ]
  );

  return { sourceId, versionId, classification, officialLinkVerified, kindMatches, needsManualReview };
}

async function persistRelationships(database, successful, sourceIdByCandidate) {
  const relationships = [];
  const byHash = new Map();
  for (const item of successful) {
    const sourceId = sourceIdByCandidate.get(item.candidate.id);
    if (!byHash.has(item.acquisition.contentHash)) byHash.set(item.acquisition.contentHash, new Set());
    byHash.get(item.acquisition.contentHash).add(sourceId);
  }

  for (const [contentHash, sourceIdsSet] of byHash) {
    const sourceIds = [...sourceIdsSet].sort();
    for (let left = 0; left < sourceIds.length; left += 1) {
      for (let right = left + 1; right < sourceIds.length; right += 1) {
        relationships.push({ from: sourceIds[left], to: sourceIds[right], type: 'identical_content', metadata: { contentHash } });
      }
    }
  }

  const phdCenterId = sourceIdByCandidate.get('svpcet-phd-research-center');
  for (const candidate of sourceCandidates.filter(({ discoveryPage }) => discoveryPage === 'https://stvincentngp.edu.in/pages/phd-research-center')) {
    const childId = sourceIdByCandidate.get(candidate.id);
    if (phdCenterId && childId && phdCenterId !== childId) {
      relationships.push({ from: phdCenterId, to: childId, type: 'links_to', metadata: { repeatedUnderDepartments: phdDepartments } });
    }
  }

  for (const relationship of relationships) {
    const relationshipId = stableId('relationship', `${relationship.from}|${relationship.to}|${relationship.type}`);
    await database.query(
      `INSERT INTO knowledge.source_relationships
        (relationship_id, from_source_id, to_source_id, relationship_type, metadata)
       VALUES ($1, $2, $3, $4, $5::JSONB)
       ON CONFLICT (relationship_id) DO UPDATE SET metadata = EXCLUDED.metadata`,
      [relationshipId, relationship.from, relationship.to, relationship.type, JSON.stringify(relationship.metadata)]
    );
  }
  return relationships;
}

async function persistConflicts(database, sourceIdByCandidate) {
  for (const conflict of knownSourceConflicts) {
    await database.query(
      `INSERT INTO knowledge.source_conflicts
        (conflict_id, topic_key, title, description, resolution_status, metadata, updated_at)
       VALUES ($1, $2, $3, $4, 'requires_live_verification', $5::JSONB, NOW())
       ON CONFLICT (conflict_id) DO UPDATE SET
         topic_key = EXCLUDED.topic_key,
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         resolution_status = EXCLUDED.resolution_status,
         metadata = EXCLUDED.metadata,
         updated_at = NOW()`,
      [conflict.id, conflict.topic, conflict.title, conflict.description, JSON.stringify({ sourceCandidateIds: conflict.sourceIds })]
    );
    for (const candidateId of conflict.sourceIds) {
      const sourceId = sourceIdByCandidate.get(candidateId);
      if (!sourceId) continue;
      await database.query(
        `INSERT INTO knowledge.source_conflict_sources (conflict_id, source_id, relationship_role)
         VALUES ($1, $2, 'evidence_or_context')
         ON CONFLICT DO NOTHING`,
        [conflict.id, sourceId]
      );
    }
  }
}

async function main() {
  const database = getKnowledgeDatabase();
  const concurrency = Math.max(1, Math.min(8, Number(process.env.SOURCE_REGISTRY_FETCH_CONCURRENCY || 4)));
  const acquisitions = await mapWithConcurrency(sourceCandidates, concurrency, fetchWithTrustedRedirects);
  const acquisitionsByCandidateId = new Map(sourceCandidates.map((candidate, index) => [candidate.id, acquisitions[index]]));
  const candidateUrls = new Set(sourceCandidates.map(({ url }) => canonicalUrl(url)));
  const auxiliaryDiscoveryUrls = [...new Set(sourceCandidates.map(({ discoveryPage }) => canonicalUrl(discoveryPage)))]
    .filter((url) => !candidateUrls.has(url));
  const auxiliaryDiscoveryAcquisitions = await mapWithConcurrency(
    auxiliaryDiscoveryUrls,
    concurrency,
    (url) => fetchWithTrustedRedirects({ url, expectedKind: 'html', allowGoogleForm: false })
  );
  const discoveryAcquisitionsByUrl = new Map(
    auxiliaryDiscoveryUrls.map((url, index) => [url, auxiliaryDiscoveryAcquisitions[index]])
  );

  const sourceIdByCandidate = new Map();
  const sourceIdByCanonicalUrl = new Map();
  sourceCandidates.forEach((candidate, index) => {
    const acquisition = acquisitions[index];
    const canonical = canonicalUrl(acquisition.ok ? acquisition.finalUrl : candidate.url);
    const existingSourceId = sourceIdByCanonicalUrl.get(canonical);
    const sourceId = existingSourceId || candidate.id;
    sourceIdByCanonicalUrl.set(canonical, sourceId);
    sourceIdByCandidate.set(candidate.id, sourceId);
  });

  const persisted = [];
  for (let index = 0; index < sourceCandidates.length; index += 1) {
    const candidate = sourceCandidates[index];
    const acquisition = acquisitions[index];
    try {
      const registry = await persistCandidate(database, candidate, acquisition, {
        sourceIdByCandidate,
        acquisitionsByCandidateId,
        discoveryAcquisitionsByUrl
      });
      persisted.push({ candidate, acquisition, registry, databaseWrite: 'succeeded' });
    } catch (error) {
      persisted.push({
        candidate,
        acquisition,
        databaseWrite: 'failed',
        databaseError: error.message
      });
    }
  }

  const successful = persisted.filter(({ acquisition, databaseWrite }) => acquisition.ok && databaseWrite === 'succeeded');
  const relationships = await persistRelationships(database, successful, sourceIdByCandidate);
  await persistConflicts(database, sourceIdByCandidate);

  const uniqueHashes = new Set(successful.map(({ acquisition }) => acquisition.contentHash));
  const classificationCounts = persisted.reduce((counts, item) => {
    const key = item.registry?.classification || 'candidate_unverified';
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
  const failedOrReview = persisted.filter(({ acquisition, registry, databaseWrite }) => (
    !acquisition.ok || registry?.needsManualReview || databaseWrite === 'failed'
  ));

  const report = {
    ok: persisted.every(({ databaseWrite }) => databaseWrite === 'succeeded'),
    stage: 2,
    scope: 'source_registry_bootstrap_only',
    candidates: sourceCandidates.length,
    successfullyReacquired: successful.length,
    registrySourceRecords: new Set(persisted.filter(({ databaseWrite }) => databaseWrite === 'succeeded').map(({ registry }) => registry.sourceId)).size,
    uniquePhysicalContentHashes: uniqueHashes.size,
    duplicateContentRelationships: relationships.filter(({ type }) => type === 'identical_content').length,
    sourceLinkRelationships: relationships.filter(({ type }) => type === 'links_to').length,
    repeatedPhdDiscoveryRecords: sourceCandidates
      .filter(({ discoverySection }) => discoverySection.startsWith('Repeated under each PhD'))
      .reduce((count, candidate) => count + candidate.appliesTo.length, 0),
    classifications: {
      current: classificationCounts.current || 0,
      historical: classificationCounts.historical || 0,
      reference: classificationCounts.reference || 0,
      candidateUnverified: classificationCounts.candidate_unverified || 0,
      restrictedPii: persisted.filter(({ candidate }) => candidate.accessClass === 'restricted_pii').length
    },
    contentKinds: {
      pdf: successful.filter(({ acquisition }) => acquisition.kind === 'pdf').length,
      html: successful.filter(({ acquisition }) => acquisition.kind === 'html').length,
      other: successful.filter(({ acquisition }) => !['pdf', 'html'].includes(acquisition.kind)).length
    },
    redirects: persisted.filter(({ acquisition }) => acquisition.redirectChain?.length).map(({ candidate, acquisition }) => ({
      id: candidate.id,
      bootstrapCandidateUrl: candidate.url,
      requestedUrl: acquisition.requestedUrl || candidate.url,
      finalUrl: acquisition.finalUrl,
      hops: acquisition.redirectChain.length,
      allTargetsApproved: acquisition.redirectChain.every(({ approved }) => approved)
    })),
    failedOrManualReview: failedOrReview.map(({ candidate, acquisition, registry, databaseWrite, databaseError }) => ({
      id: candidate.id,
      title: candidate.title,
      bootstrapCandidateUrl: candidate.url,
      requestedUrl: acquisition.requestedUrl || candidate.url,
      finalUrl: acquisition.finalUrl || null,
      errorCode: acquisition.errorCode || (registry?.needsManualReview ? (!registry.kindMatches ? 'content_kind_mismatch' : 'official_link_not_observed') : 'database_write_failed'),
      whitelistResult: acquisition.whitelistResult,
      databaseWrite,
      databaseError: databaseError || null
    })),
    restrictedSources: persisted.filter(({ candidate }) => candidate.accessClass === 'restricted_pii').map(({ candidate, acquisition }) => ({
      id: candidate.id,
      title: candidate.title,
      url: acquisition.finalUrl || candidate.url,
      accessClass: candidate.accessClass,
      publicRetrieval: false
    })),
    conflictsRegistered: knownSourceConflicts.map(({ id, title }) => ({ id, title })),
    whitelist: {
      approved: persisted.filter(({ acquisition }) => acquisition.whitelistResult === 'approved').length,
      rejected: persisted.filter(({ acquisition }) => acquisition.whitelistResult === 'rejected').length,
      manualReview: persisted.filter(({ acquisition }) => acquisition.whitelistResult === 'manual_review').length
    },
    rawSourceContentPersisted: false,
    typedFactsCreated: false,
    chunksCreated: false,
    embeddingsCreated: false
  };

  // Raw response bodies are deliberately excluded from persistence and output.
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Source registry bootstrap failed: ${error.message}`);
  process.exitCode = 1;
});
