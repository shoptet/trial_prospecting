import { isApiError, readableReason } from '@keboola/api-client';
import express from 'express';
import path from 'node:path';
import { kbc } from './kbcQuery.ts';
import { HttpError, postPoznamka, postStav, whoIs } from './clicks.ts';
import { getPlatform } from './platform.ts';
import { getTrials } from './trials.ts';

const app = express();
const port = Number(process.env.PORT ?? 3000);
const mode = process.env.KBC_APP_MODE === 'dev' ? 'development' : 'production';
const clientDir = path.join(import.meta.dirname, '..', 'dist', 'client');

app.use(kbc.server.expressMiddleware()); // first: keeps each request's signed-in user for runQuery
app.use(express.json());

// Express 5 passes a rejected async handler to the error handler below.
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, mode });
});

app.get('/api/trials', async (req, res) => {
  const snapshot = await getTrials(req.query.refresh === '1');
  res.json(snapshot);
});

// The original artifact's items and states (source of truth for the landing counts).
app.get('/api/platform', async (req, res) => {
  res.json(await getPlatform(req.query.refresh === '1'));
});

// Who is signed in (Okta e-mail); null when the app runs without Okta login.
app.get('/api/me', (req, res) => {
  res.json({ email: whoIs(req) });
});

// Rep clicks and notes, written to in.c-trial-prospecting.udalosti / poznamky.
app.post('/api/prospekt/stav', postStav);
app.post('/api/prospekt/poznamka', postPoznamka);

app.use('/api', (req, res) => {
  res.status(404).json({ error: `no route ${req.method} ${req.originalUrl}` });
});

// Prod only: the built client. Vite hashes asset names, so they are cached for good.
app.use('/assets', express.static(path.join(clientDir, 'assets'), { immutable: true, maxAge: '1y' }));
app.use(express.static(clientDir));
app.get('/{*path}', (_req, res) => {
  res.sendFile(path.join(clientDir, 'index.html'));
});

// Errors answer as JSON, so the client shows the message instead of retrying. A row-level security refusal is 403.
app.use(kbc.server.expressErrorHandler());
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error(isApiError(err) ? `ApiError ${err.response.status} ${err.request.method} ${err.request.url}` : err);
  res.status(500).json({ error: readableReason(err) ?? String(err) });
});

app.listen(port, '127.0.0.1', () => {
  console.log(`server listening on 127.0.0.1:${port} (${mode}, node ${process.version})`);
});
