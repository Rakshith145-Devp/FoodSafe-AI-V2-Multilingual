import express from 'express';
import type http from 'node:http';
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
  isOffL2CacheConfigured,
  lookupOpenFoodFactsProduct,
} from './server/openfoodfacts.ts';
import {
  ProfileServiceError,
  fetchProfileFromSupabase,
  upsertProfileToSupabase,
  validateProfilePayload,
} from './server/profile.ts';
import {
  createRateLimitMiddleware,
  parseRateLimitEnv,
} from './server/rateLimit.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOST = '0.0.0.0';
const DEFAULT_PORT = 3000;
const SHUTDOWN_TIMEOUT_MS = 10_000;
const DEFAULT_VISION_RATE_LIMIT_PER_MIN = 10;
const DEFAULT_EXPLAIN_RATE_LIMIT_PER_MIN = 20;
const API_RATE_LIMIT_WINDOW_MS = 60 * 1000;

export function resolveServerPort(rawPort?: string, argv: string[] = []): number {
  const portFlagIdx = argv.indexOf('--port');
  if (portFlagIdx !== -1 && argv[portFlagIdx + 1]) {
    const cliPort = Number(argv[portFlagIdx + 1]);
    if (Number.isInteger(cliPort) && cliPort > 0 && cliPort <= 65535) {
      return cliPort;
    }
  }
  const port = Number(rawPort) || DEFAULT_PORT;
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : DEFAULT_PORT;
}

export function createGracefulShutdown(
  server: http.Server,
  opts?: {
    timeoutMs?: number;
    exit?: (code: number) => void;
    log?: Pick<Console, 'info' | 'warn' | 'error'>;
  }
): (signal: NodeJS.Signals | string) => Promise<void> {
  const timeoutMs = opts?.timeoutMs ?? SHUTDOWN_TIMEOUT_MS;
  const exit = opts?.exit ?? ((code: number) => process.exit(code));
  const log = opts?.log ?? console;
  let shuttingDown = false;
  let shutdownPromise: Promise<void> | null = null;

  return (signal: NodeJS.Signals | string): Promise<void> => {
    if (shuttingDown && shutdownPromise) {
      return shutdownPromise;
    }
    shuttingDown = true;
    log.info(`[FoodSafe AI server] Received ${signal}. Shutting down gracefully...`);

    shutdownPromise = new Promise<void>((resolve) => {
      let finished = false;
      const finish = (code: number) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (idleSweep) clearInterval(idleSweep);
        exit(code);
        resolve();
      };

      const timer = setTimeout(() => {
        log.warn(
          `[FoodSafe AI server] Graceful shutdown timed out after ${timeoutMs}ms; closing remaining connections.`
        );
        server.closeAllConnections?.();
        finish(1);
      }, timeoutMs);
      timer.unref?.();

      // Sweep newly-idle keep-alive sockets as active in-flight responses finish.
      const idleSweep = server.closeIdleConnections
        ? setInterval(() => {
            server.closeIdleConnections?.();
          }, 50)
        : null;
      idleSweep?.unref?.();

      server.close((err) => {
        if (err) {
          log.error('[FoodSafe AI server] Error while closing HTTP server:', err);
          finish(1);
          return;
        }
        log.info('[FoodSafe AI server] HTTP server closed cleanly.');
        finish(0);
      });

      server.closeIdleConnections?.();
    });

    return shutdownPromise;
  };
}

export interface CreateAppOptions {
  visionRateLimitPerMin?: number;
  explainRateLimitPerMin?: number;
  rateLimitWindowMs?: number;
  rateLimitMaxTrackedIps?: number;
  rateLimitNow?: () => number;
}

export function createApp(opts?: CreateAppOptions) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const windowMs = opts?.rateLimitWindowMs ?? API_RATE_LIMIT_WINDOW_MS;
  const visionLimit =
    opts?.visionRateLimitPerMin ??
    parseRateLimitEnv(process.env.VISION_RATE_LIMIT_PER_MIN, DEFAULT_VISION_RATE_LIMIT_PER_MIN);
  const explainLimit =
    opts?.explainRateLimitPerMin ??
    parseRateLimitEnv(process.env.EXPLAIN_RATE_LIMIT_PER_MIN, DEFAULT_EXPLAIN_RATE_LIMIT_PER_MIN);

  const visionRateLimiter = createRateLimitMiddleware({
    maxRequests: visionLimit,
    windowMs,
    maxTrackedIps: opts?.rateLimitMaxTrackedIps,
    now: opts?.rateLimitNow,
    message: 'Too many label scan requests in one minute. Please wait a moment and try again.',
  });
  const explainRateLimiter = createRateLimitMiddleware({
    maxRequests: explainLimit,
    windowMs,
    maxTrackedIps: opts?.rateLimitMaxTrackedIps,
    now: opts?.rateLimitNow,
    message: 'Too many explanation requests in one minute. Please wait a moment and try again.',
  });

  // Rate-limit Vision POST before parsing JSON. Express allows up to 25 MB for local/Render hosts,
  // while Vercel Functions enforce a 4.5 MB platform request-body limit before Express runs.
  // All other API routes are capped at 1 MB.
  app.use(
    '/api/scan/vision',
    (req, res, next) => (req.method === 'POST' ? visionRateLimiter(req, res, next) : next()),
    express.json({ limit: '25mb' })
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    const status = getAiProviderStatus();
    res.json({
      ok: true,
      geminiConfigured: status.geminiConfigured,
      aiAvailable: status.aiAvailable,
      provider: status.provider,
      fallbackProvider: status.fallbackProvider,
      supabaseConfigured: isSupabaseServerConfigured(),
      openFoodFactsL2CacheConfigured: isOffL2CacheConfigured(),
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

  app.post('/api/scan/explain', explainRateLimiter, async (req, res) => {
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
        const isVision =
          req.path === '/api/scan/vision' || req.originalUrl.startsWith('/api/scan/vision');
        res.status(413).json({
          ok: false,
          code: 'PAYLOAD_TOO_LARGE',
          error: isVision
            ? 'Uploaded photographs exceed the maximum request size. Try fewer or smaller photos.'
            : 'Request payload exceeds the maximum allowed size (1 MB).',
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

  const port = resolveServerPort(process.env.PORT, process.argv.slice(2));
  const server = app.listen(port, HOST, () => {
    console.log(`FoodSafe AI server listening on http://${HOST}:${port}`);
  });

  const shutdown = createGracefulShutdown(server);
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
