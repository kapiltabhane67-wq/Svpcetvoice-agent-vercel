import crypto from 'node:crypto';
import { validateTrustedSourceUrl } from '../sourceRegistry/trustedSources.js';
import { FETCH_TIMEOUT_MS, MAX_REDIRECTS, MAX_SOURCE_BYTES } from './config.js';

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const rowsFrom = (result) => Array.isArray(result) ? result : (result?.rows || []);

function sourceKind(contentType, body) {
  if (body.subarray(0, 5).toString('ascii').startsWith('%PDF')) return 'pdf';
  const type = String(contentType || '').toLowerCase();
  if (type.split(';', 1)[0].trim() === 'application/pdf') return 'pdf';
  if (type.split(';', 1)[0].trim() === 'text/html') return 'html';
  return null;
}

export async function loadRegisteredSourceVersion(database, versionId) {
  const rows = rowsFrom(await database.query(
    `SELECT
       sv.version_id,
       sv.source_id,
       sv.content_hash_sha256,
       sv.academic_year,
       sv.source_date,
       sv.status AS version_status,
       sv.original_url,
       sv.final_url,
       sv.file_name,
       sv.mime_type,
       sv.is_active AS version_is_active,
       s.canonical_uri,
       s.title,
       s.source_type,
       s.authority_group,
       s.trusted_domain,
       s.access_class,
       s.public_retrieval,
       s.active AS source_is_active,
       s.classification
     FROM knowledge.source_versions sv
     JOIN knowledge.sources s ON s.source_id = sv.source_id
     WHERE sv.version_id = $1`,
    [versionId]
  ));
  if (!rows[0]) throw new Error('Registered source version was not found.');
  return rows[0];
}

export async function acquireRegisteredSourceVersion(record, {
  fetchImpl = fetch,
  timeoutMs = FETCH_TIMEOUT_MS,
  maxBytes = MAX_SOURCE_BYTES,
  allowContentChange = false
} = {}) {
  const requestedUrl = record.final_url || record.original_url || record.canonical_uri;
  const allowGoogleForm = record.authority_group === 'official_linked_google_form';
  let currentUrl = requestedUrl;
  const redirectChain = [];

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const whitelist = validateTrustedSourceUrl(currentUrl, { allowGoogleForm });
    if (!whitelist.approved) {
      return { ok: false, requestedUrl, finalUrl: currentUrl, redirectChain, errorCode: whitelist.reason, whitelistResult: 'rejected' };
    }
    let response;
    try {
      response = await fetchImpl(currentUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'user-agent': 'SVPCET-Knowledge-Ingestion/1.0',
          accept: 'application/pdf,text/html;q=0.9,*/*;q=0.1'
        }
      });
    } catch (error) {
      return {
        ok: false,
        requestedUrl,
        finalUrl: currentUrl,
        redirectChain,
        whitelistResult: 'approved',
        errorCode: error.name === 'TimeoutError' ? 'fetch_timeout' : 'fetch_failed'
      };
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return { ok: false, requestedUrl, finalUrl: currentUrl, redirectChain, whitelistResult: 'approved', errorCode: 'redirect_without_location' };
      const nextUrl = new URL(location, currentUrl).toString();
      const nextWhitelist = validateTrustedSourceUrl(nextUrl, { allowGoogleForm });
      redirectChain.push({ from: currentUrl, to: nextUrl, status: response.status, approved: nextWhitelist.approved });
      if (!nextWhitelist.approved) return { ok: false, requestedUrl, finalUrl: nextUrl, redirectChain, whitelistResult: 'rejected', errorCode: nextWhitelist.reason };
      currentUrl = nextUrl;
      continue;
    }
    if (!response.ok) {
      return { ok: false, requestedUrl, finalUrl: currentUrl, redirectChain, whitelistResult: 'approved', httpStatus: response.status, errorCode: `http_${response.status}` };
    }
    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (declaredLength > maxBytes) return { ok: false, requestedUrl, finalUrl: currentUrl, redirectChain, whitelistResult: 'approved', errorCode: 'response_too_large' };
    const body = Buffer.from(await response.arrayBuffer());
    if (body.length > maxBytes) return { ok: false, requestedUrl, finalUrl: currentUrl, redirectChain, whitelistResult: 'approved', errorCode: 'response_too_large' };
    const observedHash = sha256(body);
    const kind = sourceKind(response.headers.get('content-type'), body);
    if (!kind) return { ok: false, requestedUrl, finalUrl: currentUrl, redirectChain, whitelistResult: 'approved', errorCode: 'unsupported_content_type' };
    if (observedHash !== record.content_hash_sha256) {
      if (allowContentChange) {
        return {
          ok: true,
          replacementDetected: true,
          requestedUrl,
          finalUrl: currentUrl,
          redirectChain,
          whitelistResult: 'approved',
          httpStatus: response.status,
          contentType: response.headers.get('content-type')?.split(';', 1)[0] || record.mime_type,
          byteLength: body.length,
          contentHash: observedHash,
          previousContentHash: record.content_hash_sha256,
          kind,
          body
        };
      }
      return {
        ok: false,
        requestedUrl,
        finalUrl: currentUrl,
        redirectChain,
        whitelistResult: 'approved',
        httpStatus: response.status,
        contentType: response.headers.get('content-type'),
        byteLength: body.length,
        observedHash,
        errorCode: 'registered_content_hash_mismatch'
      };
    }
    return {
      ok: true,
      requestedUrl,
      finalUrl: currentUrl,
      redirectChain,
      whitelistResult: 'approved',
      httpStatus: response.status,
      contentType: response.headers.get('content-type')?.split(';', 1)[0] || record.mime_type,
      byteLength: body.length,
      contentHash: observedHash,
      kind,
      body
    };
  }
  return { ok: false, requestedUrl, finalUrl: currentUrl, redirectChain, whitelistResult: 'approved', errorCode: 'too_many_redirects' };
}
