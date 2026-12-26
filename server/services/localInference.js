import { isIP } from 'node:net';

const DEFAULT_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', 'embedding', 'embeddings', 'llm', 'asr', 'tts', 'voice', 'knowledge', 'app']);
const configuredLocalHosts = new Set([
  ...DEFAULT_LOCAL_HOSTS,
  ...(process.env.LOCAL_SERVICE_HOSTS || '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean)
]);

function isPrivateAddress(host) {
  const version = isIP(host);
  if (version === 4) {
    const octets = host.split('.').map(Number);
    return octets[0] === 10 || octets[0] === 127 || (octets[0] === 192 && octets[1] === 168)
      || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
      || (octets[0] === 169 && octets[1] === 254);
  }
  if (version === 6) {
    const normalized = host.toLowerCase();
    return normalized === '::1' || normalized.startsWith('fc') || normalized.startsWith('fd')
      || normalized.startsWith('fe8') || normalized.startsWith('fe9')
      || normalized.startsWith('fea') || normalized.startsWith('feb');
  }
  return false;
}

export function assertLocalModelUrl(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { throw new Error('Local model endpoint URL is invalid.'); }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (url.protocol !== 'http:' || url.username || url.password || !host) {
    throw new Error('Model inference endpoints must be plain HTTP on a private network.');
  }
  if (!configuredLocalHosts.has(host) && !isPrivateAddress(host)) {
    throw new Error('External inference endpoints are disabled. Configure a loopback/private address or an explicit internal service hostname.');
  }
  return url;
}

export async function postLocalJson(rawUrl, body, {
  fetchImpl = fetch,
  timeoutMs = 20_000,
  signal
} = {}) {
  const url = assertLocalModelUrl(rawUrl);
  const timeout = AbortSignal.timeout(timeoutMs);
  const combinedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await fetchImpl(url, {
    method: 'POST',
    signal: combinedSignal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error('Local inference service returned HTTP ' + response.status + '.');
    error.code = 'LOCAL_INFERENCE_HTTP_' + response.status;
    error.retryable = response.status === 429 || response.status >= 500;
    throw error;
  }
  return payload;
}
