const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function valuesFromResponse(body) {
  return body?.embedding?.values || body?.embeddings?.[0]?.values || [];
}

export async function generateGeminiEmbedding({
  text,
  model,
  dimension,
  apiKey = process.env.GEMINI_API_KEY,
  fetchImpl = fetch,
  task = 'document',
  maxAttempts = 4,
  timeoutMs = 20_000,
  signal
}) {
  if (!apiKey?.trim()) throw Object.assign(new Error('GEMINI_API_KEY is not configured.'), { code: 'EMBEDDING_API_KEY_MISSING' });
  if (!Number.isInteger(dimension) || dimension < 128 || dimension > 3072) {
    throw Object.assign(new Error('Embedding dimension is outside the supported configured range.'), { code: 'EMBEDDING_DIMENSION_INVALID' });
  }
  const prefix = task === 'query'
    ? 'Retrieval query for verified SVPCET knowledge: '
    : 'Verified SVPCET source passage for retrieval: ';
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetchImpl(`${API_BASE}/${encodeURIComponent(model)}:embedContent`, {
        method: 'POST',
        signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey.trim() },
        body: JSON.stringify({
          content: { parts: [{ text: `${prefix}${text}` }] },
          output_dimensionality: dimension
        })
      });
      const body = await response.json();
      if (!response.ok) {
        const error = new Error(`Embedding API returned HTTP ${response.status}.`);
        error.code = `EMBEDDING_HTTP_${response.status}`;
        error.retryable = response.status === 429 || response.status >= 500;
        throw error;
      }
      const values = valuesFromResponse(body).map(Number);
      if (values.length !== dimension || values.some((value) => !Number.isFinite(value)) || !values.some((value)=>value!==0)) {
        const error = new Error(`Embedding API returned ${values.length} values; expected ${dimension}.`);
        error.code = 'EMBEDDING_DIMENSION_MISMATCH';
        error.retryable = false;
        throw error;
      }
      return { values, dimension, model, attempt };
    } catch (error) {
      error.attempt = attempt;
      lastError = error;
      if (signal?.aborted || error.retryable === false || attempt === maxAttempts) break;
      await wait(Math.min(4000, 250 * (2 ** (attempt - 1))) + Math.floor(Math.random() * 100));
    }
  }
  throw lastError;
}

export function toPgVector(values) {
  return `[${values.map(Number).join(',')}]`;
}
