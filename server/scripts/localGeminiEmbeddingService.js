import http from 'node:http';
import dotenv from 'dotenv';
import { getKnowledgeConfig } from '../config/knowledge.js';

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });
const config = getKnowledgeConfig();
const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) throw new Error('GEMINI_API_KEY is required to run the local Gemini embedding adapter.');
if (!/^gemini-embedding-2(?:-preview)?$/.test(config.embeddingModel)) {
  throw new Error(`This adapter supports the configured Gemini Embedding 2 model; found ${config.embeddingModel}.`);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200).end(JSON.stringify({ ok: true, model: config.embeddingModel, dimension: config.embeddingDimension, provider: 'gemini' }));
    return;
  }
  if (req.method !== 'POST' || req.url !== '/v1/embeddings') {
    res.writeHead(404).end(JSON.stringify({ error: { message: 'Not found.' } }));
    return;
  }
  let raw = '';
  try {
    for await (const part of req) {
      raw += part;
      if (raw.length > 1_000_000) throw Object.assign(new Error('Request too large.'), { status: 413 });
    }
    const body = JSON.parse(raw);
    if (body.model !== config.embeddingModel || typeof body.input !== 'string' || !body.input.trim()) {
      res.writeHead(400).end(JSON.stringify({ error: { message: 'Model must match configured model and input must be nonempty text.' } }));
      return;
    }
    const upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.embeddingModel)}:embedContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ content: { parts: [{ text: body.input }] }, output_dimensionality: config.embeddingDimension })
    });
    const payload = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      res.writeHead(upstream.status).end(JSON.stringify({ error: { message: payload.error?.message || `Gemini embedding request failed with HTTP ${upstream.status}.` } }));
      return;
    }
    const embedding = payload.embeddings?.[0]?.values || payload.embedding?.values;
    if (!Array.isArray(embedding) || embedding.length !== config.embeddingDimension || embedding.some(v => !Number.isFinite(v))) {
      res.writeHead(502).end(JSON.stringify({ error: { message: `Gemini returned an invalid embedding dimension; expected ${config.embeddingDimension}, received ${Array.isArray(embedding) ? embedding.length : 'no vector'}.` } }));
      return;
    }
    res.writeHead(200).end(JSON.stringify({ data: [{ object: 'embedding', index: 0, embedding }], model: config.embeddingModel }));
  } catch (error) {
    res.writeHead(error.status || 500).end(JSON.stringify({ error: { message: error.status ? error.message : 'Embedding adapter request failed.' } }));
  }
});

server.listen(8003, '127.0.0.1', () => console.log(`Local embedding adapter ready on 127.0.0.1:8003 (${config.embeddingModel}, ${config.embeddingDimension} dimensions).`));
