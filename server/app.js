import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import sessionRouter from './routes/session.js';
import leadsRouter from './routes/leads.js';
import callsRouter from './routes/calls.js';
import applicationsRouter from './routes/applications.js';
import { databaseHealth } from './routes/store.js';
import { knowledgeDatabaseHealth } from './db/knowledge.js';
import knowledgeRouter from './routes/knowledge.js';
import managedKnowledgeRouter from './routes/managedKnowledge.js';
import authRouter from './routes/auth.js';
import { isSameOrigin } from './auth/security.js';

const isProduction = process.env.NODE_ENV === 'production';
const configuredOrigins = (process.env.CLIENT_ORIGIN || '').split(',').map((origin) => origin.trim()).filter(Boolean);
const deploymentOrigins = [process.env.PUBLIC_BASE_URL, process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : ''].filter(Boolean);
const localOrigins = [3001, 3199, 3200, 5173, 5174, 5180]
  .flatMap((port) => [`http://localhost:${port}`, `http://127.0.0.1:${port}`]);
const allowedOrigins = new Set([...(isProduction ? [] : localOrigins), ...configuredOrigins, ...deploymentOrigins]);

if (isProduction && !process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is required when NODE_ENV=production.');
if (isProduction && process.env.PUBLIC_BASE_URL && !/^https:\/\//.test(process.env.PUBLIC_BASE_URL)) {
  throw new Error('PUBLIC_BASE_URL must use HTTPS in production.');
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use((req, res, next) => cors({
  credentials: true,
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin) || isSameOrigin(req, origin)) return callback(null, true);
    return callback(Object.assign(new Error('Origin is not allowed by CORS.'), { status: 403 }));
  }
})(req, res, next));
// Must precede the legacy global parser so the knowledge API's 8 KB limit applies.
app.use('/api/knowledge', managedKnowledgeRouter);
app.use('/api/knowledge', knowledgeRouter);
app.use('/api/auth', authRouter);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));
app.get('/api/health', async (_req, res) => {
  const [database, knowledge] = await Promise.all([
    databaseHealth(),
    knowledgeDatabaseHealth()
  ]);
  res.status(database.connected ? 200 : 503).json({
    ok: database.connected,
    degraded: !knowledge.ready,
    realtimeConfigured: Boolean(process.env.GEMINI_API_KEY),
    provider: 'gemini',
    database,
    knowledge
  });
});
app.use('/api/session', sessionRouter);
app.use('/api/leads', leadsRouter);
app.use('/api', leadsRouter);
app.use('/api/calls', callsRouter);
app.use('/api/applications', applicationsRouter);
// Retired factual endpoints must never fall through to the SPA or old agents.
app.use(['/api/website', '/api/telephony'], (_req, res) => res.status(410).json({ error: 'This endpoint is retired.' }));
app.use((err, _req, res, _next) => {
  if (err.status === 403) return res.status(403).json({ error: err.message });
  console.error('[Unhandled route error]', err.message);
  res.status(500).json({ error: 'Unexpected server error.' });
});

const clientDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'client', 'dist');
if (!process.env.VERCEL && fs.existsSync(clientDirectory)) {
  app.use(express.static(clientDirectory, { index: false, maxAge: isProduction ? '1h' : 0 }));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'API endpoint not found.' }));
  app.get('*', (_req, res) => res.sendFile(path.join(clientDirectory, 'index.html')));
}

export default app;
