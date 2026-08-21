import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import { randomUUID } from 'crypto';
import path from 'path';
import fs from 'fs';
import apiRouter from './routes/api';
import { config } from './config';

const app = express();

app.set('trust proxy', 1);
app.use(helmet());
app.use(
  cors({
    origin: config.frontendUrl,
    credentials: true,
  })
);
app.use(compression());
app.use(express.json({ limit: '1mb' }));

// Request ID + structured request logging (no secrets)
app.use((req, res, next) => {
  const requestId = randomUUID();
  req.headers['x-request-id'] = requestId;
  res.setHeader('X-Request-Id', requestId);
  const start = Date.now();
  res.on('finish', () => {
    if (req.path !== '/api/health') {
      console.log(
        JSON.stringify({
          level: 'info',
          msg: 'request',
          requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - start,
        })
      );
    }
  });
  next();
});

// Global error handler
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.log(JSON.stringify({ level: 'error', msg: err.message, stack: process.env.NODE_ENV === 'development' ? err.stack : undefined }));
  res.status(500).json({ error: 'Internal server error' });
});

app.use('/api', apiRouter);

// Root-level health for platform probes
app.get('/health', (_req, res) => {
  res.json({ application: 'market-replay-backend', status: 'ok', version: '1.0.0' });
});

// Serve built frontend (single-origin production mode)
const distDir = path.join(__dirname, '..', '..', 'frontend', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get(/^\/(?!api|health).*/, (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

export default app;