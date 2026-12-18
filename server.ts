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
  SupabaseAuthError,
  createUserScopedSupabaseClient,
  getSupabasePublicConfig,
  isSupabaseServerConfigured,
  verifySupabaseBearerToken,
} from './server/supabase.ts';
import {
  SyncServiceError,
  deleteSyncedScanFromSupabase,
  listSyncedScansFromSupabase,
  upsertSyncedScansToSupabase,
  validateSyncPushRequest,
} from './server/sync.ts';
import {
  OpenFoodFactsError,
  lookupOpenFoodFactsProduct,
} from './server/openfoodfacts.ts';
import {
  ProfileServiceError,
  fetchProfileFromSupabase,
  upsertProfileToSupabase,
  validateProfilePayload,
} from './server/profile.ts';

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
      supabaseConfigured: isSupabaseServerConfigured(),
    });
  });

  app.get('/api/auth/config', (_req, res) => {
    res.json({
      ok: true,
      ...getSupabasePublicConfig(),
    });
  });

  app.get('/api/auth/session', async (req, res) => {
    try {
      const auth = await verifySupabaseBearerToken(req.headers.authorization);
      res.json({
        ok: true,
        user: {
          id: auth.userId,
          email: auth.email,
        },
      });
    } catch (err) {
      if (err instanceof SupabaseAuthError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: 'Could not verify user session.' });
    }
  });

  app.get('/api/profile', async (req, res) => {
    try {
      const auth = await verifySupabaseBearerToken(req.headers.authorization);
      const supabase = createUserScopedSupabaseClient(auth.accessToken);
      const profile = await fetchProfileFromSupabase(supabase, auth.userId);
      res.json({ ok: true, profile });
    } catch (err) {
      if (err instanceof SupabaseAuthError || err instanceof ProfileServiceError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: 'Could not load user profile.' });
    }
  });

  app.put('/api/profile', async (req, res) => {
    try {
      const auth = await verifySupabaseBearerToken(req.headers.authorization);
      const validated = validateProfilePayload(req.body);
      const supabase = createUserScopedSupabaseClient(auth.accessToken);
      const saved = await upsertProfileToSupabase(supabase, auth.userId, validated);
      res.json({ ok: true, profile: saved });
    } catch (err) {
      if (err instanceof SupabaseAuthError || err instanceof ProfileServiceError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: 'Could not save user profile.' });
    }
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

  app.get('/api/sync/scans', async (req, res) => {
    try {
      const auth = await verifySupabaseBearerToken(req.headers.authorization);
      const requestedOwner = typeof req.query.ownerId === 'string' ? req.query.ownerId.trim() : '';
      if (requestedOwner && requestedOwner !== auth.userId) {
        res.status(403).json({
          ok: false,
          code: 'FORBIDDEN_OWNER',
          error: 'You can only read your own synchronized scan history.',
        });
        return;
      }
      const supabase = createUserScopedSupabaseClient(auth.accessToken);
      const records = await listSyncedScansFromSupabase(supabase, auth.userId);
      res.json({ ok: true, records });
    } catch (err) {
      if (err instanceof SupabaseAuthError || err instanceof SyncServiceError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: 'Could not read synced scans.' });
    }
  });

  app.post('/api/sync/scans', async (req, res) => {
    try {
      const auth = await verifySupabaseBearerToken(req.headers.authorization);
      const { ownerId, records } = validateSyncPushRequest(req.body);
      if (ownerId !== auth.userId) {
        res.status(403).json({
          ok: false,
          code: 'FORBIDDEN_OWNER',
          error: 'You can only synchronize scans for your own account.',
        });
        return;
      }
      const supabase = createUserScopedSupabaseClient(auth.accessToken);
      const result = await upsertSyncedScansToSupabase(supabase, auth.userId, records);
      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof SupabaseAuthError || err instanceof SyncServiceError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: 'Could not synchronize scan records.' });
    }
  });

  app.delete('/api/sync/scans/:id', async (req, res) => {
    try {
      const auth = await verifySupabaseBearerToken(req.headers.authorization);
      const supabase = createUserScopedSupabaseClient(auth.accessToken);
      await deleteSyncedScanFromSupabase(supabase, auth.userId, req.params.id);
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof SupabaseAuthError || err instanceof SyncServiceError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: 'Could not delete cloud scan record.' });
    }
  });

  app.delete('/api/sync/scans', async (req, res) => {
    try {
      const auth = await verifySupabaseBearerToken(req.headers.authorization);
      const supabase = createUserScopedSupabaseClient(auth.accessToken);
      await deleteSyncedScanFromSupabase(supabase, auth.userId);
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof SupabaseAuthError || err instanceof SyncServiceError) {
        res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        return;
      }
      res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', error: 'Could not clear cloud scan records.' });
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
