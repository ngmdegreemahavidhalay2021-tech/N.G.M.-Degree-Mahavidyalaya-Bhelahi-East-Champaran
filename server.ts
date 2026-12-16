import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { apiRouter } from './server/apiRouter.ts';

export function createProductionApp(options?: { distDir?: string }) {
  const app = express();
  const distDir = options?.distDir || path.resolve(process.cwd(), 'dist');

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10mb' }));

  // Mount API routes under /api
  app.use('/api', apiRouter);

  // Explicit JSON 404 for unknown /api/* endpoints
  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: 'Not Found',
      message: 'API endpoint not found.',
    });
  });

  // Serve built static assets
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false }));
  }

  // SPA fallback for all client routes
  app.get('*', (_req, res) => {
    const indexPath = path.join(distDir, 'index.html');
    if (fs.existsSync(indexPath)) {
      return res.sendFile(indexPath);
    }
    return res.status(503).json({
      error: 'Build missing',
      message: 'Production client bundle not found. Run npm run build first.',
    });
  });

  return app;
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntry) {
  const port = Number(process.env.PORT) || 3000;
  const app = createProductionApp();
  app.listen(port, '0.0.0.0', () => {
    console.log(`[NGM ERP Server] Production server listening on http://0.0.0.0:${port}`);
  });
}
