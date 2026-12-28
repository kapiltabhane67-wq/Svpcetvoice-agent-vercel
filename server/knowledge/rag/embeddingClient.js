import { postLocalJson } from '../../services/localInference.js';

function embeddingFromResponse(payload) {
  return payload?.data?.[0]?.embedding || payload?.embedding?.values || payload?.embeddings?.[0]?.values || [];
}

export async function generateLocalEmbedding({
  text,
  model = process.env.KNOWLEDGE_EMBEDDING_MODEL || 'Qwen/Qwen3-Embedding-0.6B',
  dimension = Number(process.env.KNOWLEDGE_EMBEDDING_DIMENSION || 1024),
  apiKey,
  forceGemini = false,
  endpoint = process.env.LOCAL_EMBEDDING_URL || 'http://127.0.0.1:8003/v1/embeddings',
  fetchImpl = fetch,
  task = 'document',
  maxAttempts = 3,
  timeoutMs = 20_000,
  signal
}) {
  if (!Number.isInteger(dimension) || dimension < 128 || dimension > 3072) {
    throw Object.assign(new Error('Embedding dimension is outside the supported configured range.'), { code: 'EMBEDDING_DIMENSION_INVALID', retryable: false });
  }
  const input = task === 'query'
    ? "Instruct: Retrieve approved SVPCET passages relevant to the student's question.\nQuery: " + text
    : String(text);
  if (forceGemini || process.env.VERCEL) {
    const geminiApiKey = apiKey || process.env.GEMINI_API_KEY;
    if (!geminiApiKey) throw Object.assign(new Error('GEMINI_API_KEY is required for Gemini embeddings on Vercel.'), { code: 'GEMINI_API_KEY_MISSING', retryable: false });
    let lastError;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:embedContent`, {
          method: 'POST',
          signal: signal || AbortSignal.timeout(timeoutMs),
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiApiKey },
          body: JSON.stringify({ content: { parts: [{ text: input }] }, output_dimensionality: dimension })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          const error = Object.assign(new Error(payload.error?.message || `Gemini embeddings returned HTTP ${response.status}.`), {
            code: `GEMINI_EMBEDDING_HTTP_${response.status}`, retryable: response.status === 429 || response.status >= 500
          });
          throw error;
        }
        const values = (payload.embedding?.values || payload.embeddings?.[0]?.values || []).map(Number);
        if (values.length !== dimension || values.some(value => !Number.isFinite(value)) || !values.some(value => value !== 0)) {
          throw Object.assign(new Error(`Gemini embeddings returned ${values.length} values; expected ${dimension}.`), { code: 'EMBEDDING_DIMENSION_MISMATCH', retryable: false });
        }
        return { values, dimension, model, attempt };
      } catch (error) {
        error.attempt = attempt;
        lastError = error;
        if (signal?.aborted || error.retryable === false || attempt === maxAttempts) break;
        await new Promise(resolve => setTimeout(resolve, Math.min(3000, 200 * 2 ** (attempt - 1))));
      }
    }
    throw lastError;
  }
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const payload = await postLocalJson(endpoint, {
        model,
        input,
        encoding_format: 'float'
      }, { fetchImpl, timeoutMs, signal });
      const values = embeddingFromResponse(payload).map(Number);
      if (values.length !== dimension || values.some((value) => !Number.isFinite(value)) || !values.some((value) => value !== 0)) {
        const error = new Error('Local embedding service returned ' + values.length + ' values; expected ' + dimension + '.');
        error.code = 'EMBEDDING_DIMENSION_MISMATCH';
        error.retryable = false;
        throw error;
      }
      return { values, dimension, model, attempt };
    } catch (error) {
      error.attempt = attempt;
      lastError = error;
      if (signal?.aborted || error.retryable === false || attempt === maxAttempts) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(3000, 200 * 2 ** (attempt - 1))));
    }
  }
  throw lastError;
}

// Explicit Gemini entry point for ingestion and compatibility with callers
// that validate the configured remote provider outside Vercel.
export function generateGeminiEmbedding(options = {}) {
  return generateLocalEmbedding({ ...options, forceGemini: true });
}

export function toPgVector(values) {
  return '[' + values.map(Number).join(',') + ']';
}
