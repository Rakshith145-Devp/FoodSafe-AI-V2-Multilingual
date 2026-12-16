import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAiProviderStatus } from './server/aiProvider.ts';
import {
  VisionServiceError,
  analyzeLabelWithGeminiMeta,
  validateVisionImages,
} from './server/vision.ts';
import {
  ExplainServiceError,
  generateLanguageAwareExplanation,
  validateExplainRequest,
} from './server/explain.ts';
import {
  SyncServiceError,
  listSyncedScans,
  upsertSyncedScans,
  validateSyncPushRequest,
} from './server/sync.ts';
import {
  OpenFoodFactsError,
  lookupOpenFoodFactsProduct,
} from './server/openfoodfacts.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;
const HOST = '0.0.0.0';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    const status = getAiProviderStatus();
    res.json({
      ok: true,
      geminiConfigured: status.geminiConfigured,
      aiAvailable: status.aiAvailable,
      provider: status.provider,
      fallbackProvider: status.fallbackProvider,
    });
  });

  app.post('/api/scan/vision', async (req, res) => {
    const requestAbort = new AbortController();
    const onResClose = () => {
      if (!res.writableEnded) {
        requestAbort.abort();
      }
    };
    res.on('close', onResClose);

    try {
      const images = validateVisionImages(req.body);
      const { extraction, model } = await analyzeLabelWithGeminiMeta(
        images,
        process.env.GEMINI_API_KEY,
        requestAbort.signal
      );
      if (res.writableEnded || requestAbort.signal.aborted) return;
      res.json({ ok: true, model, extraction });
    } catch (err) {
      if (res.writableEnded || requestAbort.signal.aborted) return;
      if (err instanceof VisionServiceError) {
        res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
        });
        return;
      }
      res.status(500).json({
        ok: false,
        code: 'INTERNAL_ERROR',
        error: 'Unexpected error while analyzing label images.',
      });
    } finally {
      res.off('close', onResClose);
    }
  });

  app.post('/api/scan/explain', async (req, res) => {
    try {
      const payload = validateExplainRequest(req.body);
      const result = await generateLanguageAwareExplanation(payload);
      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof ExplainServiceError) {
        res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
        });
        return;
      }
      res.status(500).json({
        ok: false,
        code: 'INTERNAL_ERROR',
        error: 'Unexpected error while generating explanation.',
      });
    }
  });

  app.get('/api/sync/scans', (req, res) => {
    try {
      const records = listSyncedScans(req.query.ownerId);
      res.json({ ok: true, records });
    } catch (err) {
      if (err instanceof SyncServiceError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: 'Could not read synced scans.' });
    }
  });

  app.post('/api/sync/scans', (req, res) => {
    try {
      const { ownerId, records } = validateSyncPushRequest(req.body);
      const result = upsertSyncedScans(ownerId, records);
      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof SyncServiceError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: 'Could not synchronize scan records.' });
    }
  });

  app.get('/api/openfoodfacts/product/:barcode', async (req, res) => {
    const abort = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abort.abort();
    };
    res.on('close', onClose);
    try {
      const product = await lookupOpenFoodFactsProduct(req.params.barcode, fetch, abort.signal);
      if (res.writableEnded || abort.signal.aborted) return;
      res.json({ ok: true, product });
    } catch (err) {
      if (res.writableEnded || abort.signal.aborted) return;
      if (err instanceof OpenFoodFactsError) {
        res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
        });
        return;
      }
      res.status(500).json({
        ok: false,
        code: 'INTERNAL_ERROR',
        error: 'Unexpected error while fetching Open Food Facts product data.',
      });
    } finally {
      res.off('close', onClose);
    }
  });

  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api/') && err && typeof err === 'object') {
      const status = typeof (err as { status?: unknown }).status === 'number' ? (err as { status: number }).status : 400;
      const type = (err as { type?: unknown }).type;
      if (type === 'entity.too.large' || status === 413) {
        res.status(413).json({
          ok: false,
          code: 'PAYLOAD_TOO_LARGE',
          error: 'Uploaded photographs exceed the maximum request size. Try fewer or smaller photos.',
        });
        return;
      }
      if (err instanceof SyntaxError || status === 400) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_JSON',
          error: 'Request body must be valid JSON.',
        });
        return;
      }
    }
    next(err);
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`FoodSafe AI server listening on http://${HOST}:${PORT}`);
  });
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
