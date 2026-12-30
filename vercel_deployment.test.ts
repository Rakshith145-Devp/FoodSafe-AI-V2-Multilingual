import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vercelHandler, { app as vercelApp, normalizeVercelApiRequestUrl } from '../api/index.ts';
import { MAX_VISION_IMAGES } from '../server/vision.ts';
import {
  VERCEL_SAFE_VISION_JSON_BYTES,
  getVisionUploadBudget,
  measureVisionPayloadBytes,
} from '../src/lib/imaging.ts';
import { VisionApiError, extractWithGeminiVision } from '../src/lib/vision.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

async function listenEphem(handler: http.RequestListener) {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test server');
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe('Vercel deployment configuration and serverless compatibility', () => {
  it('configures non-conflicting API-first catch-all rewrite and SPA fallback with PWA headers in vercel.json', () => {
    const raw = fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8');
    const cfg = JSON.parse(raw) as {
      framework?: string;
      buildCommand?: string;
      outputDirectory?: string;
      functions?: Record<string, { maxDuration?: number; excludeFiles?: string }>;
      rewrites?: Array<{ source: string; destination: string }>;
      headers?: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
    };

    assert.equal(cfg.framework, 'vite');
    assert.equal(cfg.buildCommand, 'npm run build:api && npm run build');
    assert.equal(cfg.outputDirectory, 'dist');

    const fn = cfg.functions?.['api/index.ts'];
    assert.ok(fn, 'Expected vercel.json functions entry for api/index.ts');
    assert.equal(fn.maxDuration, 120);
    assert.match(fn.includeFiles ?? '', /server-dist\/index\.mjs/);
    assert.match(fn.excludeFiles ?? '', /eng\.traineddata/);
    assert.match(fn.excludeFiles ?? '', /datasets/);

    const apiEntry = fs.readFileSync(path.join(ROOT, 'api/index.ts'), 'utf8');
    assert.ok(!/from\s+['"][^'"]+\.ts['"]/.test(apiEntry), 'api/index.ts must not import raw .ts files at runtime');
    assert.match(apiEntry, /from\s+['"]\.\.\/server-dist\/index\.mjs['"]/);
    assert.ok(fs.existsSync(path.join(ROOT, 'server-dist/index.mjs')), 'Expected bundled server-dist/index.mjs');
    const bundledServer = fs.readFileSync(path.join(ROOT, 'server-dist/index.mjs'), 'utf8');
    assert.ok(!/from\s+['"]\.{1,2}\/[^'"]+\.ts['"]/.test(bundledServer), 'Bundle must not retain relative .ts imports');

    const rewrites = cfg.rewrites ?? [];
    assert.ok(rewrites.length >= 2);
    const apiIdx = rewrites.findIndex(
      (r) => r.source === '/api/:path*' && r.destination === '/api/index?__fs_api_path=:path*'
    );
    const spaIdx = rewrites.findIndex((r) => r.destination === '/index.html');
    assert.equal(apiIdx, 0, 'API catch-all rewrite must run before SPA fallback');
    assert.ok(spaIdx > apiIdx, 'SPA fallback must come after API rewrite');

    const spaRegex = new RegExp(`^${rewrites[spaIdx].source}$`);
    assert.equal(spaRegex.test('/scan'), true);
    assert.equal(spaRegex.test('/history'), true);
    assert.equal(spaRegex.test('/results/abc-123'), true);
    assert.equal(spaRegex.test('/api'), false);
    assert.equal(spaRegex.test('/api/health'), false);
    assert.equal(spaRegex.test('/assets/index.js'), false);
    assert.equal(spaRegex.test('/tesseract/worker.min.js'), false);
    assert.equal(spaRegex.test('/sw.js'), false);
    assert.equal(spaRegex.test('/manifest.webmanifest'), false);
    assert.equal(spaRegex.test('/offline.html'), false);

    const swHeader = cfg.headers?.find((h) => h.source === '/sw.js');
    assert.ok(swHeader?.headers.some((h) => h.key.toLowerCase() === 'cache-control' && h.value.includes('max-age=0')));
  });

  it('pins Node 22.x in package.json while preserving local/Render scripts and gitignore hygiene', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      type?: string;
      engines?: { node?: string };
      scripts?: Record<string, string>;
    };
    assert.equal(pkg.type, 'module');
    assert.equal(pkg.engines?.node, '22.x');
    assert.equal(pkg.scripts?.dev, 'tsx server.ts');
    assert.equal(pkg.scripts?.start, 'NODE_ENV=production node server.ts');
    assert.equal(pkg.scripts?.build, 'vite build');

    const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
    assert.match(gitignore, /^\.vercel$/m);
    assert.match(gitignore, /^\.env$/m);
    assert.match(gitignore, /^!\.env\.example$/m);
  });

  it('restores original /api/* paths and query strings safely across both rewrite behaviors', async () => {
    // When Vercel rewrites req.url to /api/index?__fs_api_path=...
    assert.equal(normalizeVercelApiRequestUrl('/api/index?__fs_api_path=health'), '/api/health');
    assert.equal(normalizeVercelApiRequestUrl('/api/index?__fs_api_path=auth/config'), '/api/auth/config');
    assert.equal(normalizeVercelApiRequestUrl('/api/index?__fs_api_path=profile'), '/api/profile');
    assert.equal(normalizeVercelApiRequestUrl('/api/index?__fs_api_path=scan/vision'), '/api/scan/vision');
    assert.equal(normalizeVercelApiRequestUrl('/api/index?__fs_api_path=scan/explain'), '/api/scan/explain');
    assert.equal(
      normalizeVercelApiRequestUrl('/api/index?__fs_api_path=sync/scans&ownerId=user-123&tag=a&tag=b'),
      '/api/sync/scans?ownerId=user-123&tag=a&tag=b'
    );
    assert.equal(
      normalizeVercelApiRequestUrl('/api/index?__fs_api_path=openfoodfacts/product/8901491101837'),
      '/api/openfoodfacts/product/8901491101837'
    );
    assert.equal(normalizeVercelApiRequestUrl('/api/index?__fs_api_path='), '/api');

    // When Vercel already preserves the original pathname (only strips internal param)
    assert.equal(normalizeVercelApiRequestUrl('/api/health?__fs_api_path=health'), '/api/health');
    assert.equal(
      normalizeVercelApiRequestUrl('/api/sync/scans?ownerId=user-123&__fs_api_path=sync/scans'),
      '/api/sync/scans?ownerId=user-123'
    );
    assert.equal(normalizeVercelApiRequestUrl('/api/health'), '/api/health');

    // Reject path traversal / backslashes
    assert.equal(normalizeVercelApiRequestUrl('/api/index?__fs_api_path=../secret'), '/api/index');
    assert.equal(normalizeVercelApiRequestUrl('/api/index?__fs_api_path=a%2F..%2Fb'), '/api/index');
    assert.equal(normalizeVercelApiRequestUrl('/api/index?__fs_api_path=foo%5Cbar'), '/api/index');

    // End-to-end through the real default Vercel handler with simulated rewritten URLs
    const srv = await listenEphem(vercelHandler);
    try {
      const healthRes = await fetch(`${srv.baseUrl}/api/index?__fs_api_path=health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as { ok: boolean };
      assert.equal(health.ok, true);

      const authCfgRes = await fetch(`${srv.baseUrl}/api/index?__fs_api_path=auth/config`);
      assert.equal(authCfgRes.status, 200);
      const authCfg = (await authCfgRes.json()) as { ok: boolean };
      assert.equal(authCfg.ok, true);

      // Auth-protected routes preserve method, body, query, and return 401/503 (never 404)
      const profileRes = await fetch(`${srv.baseUrl}/api/index?__fs_api_path=profile`);
      assert.ok([401, 503].includes(profileRes.status), `Expected 401/503 for /api/profile, got ${profileRes.status}`);

      const putProfileRes = await fetch(`${srv.baseUrl}/api/index?__fs_api_path=profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.ok([401, 503].includes(putProfileRes.status));

      const syncGetRes = await fetch(`${srv.baseUrl}/api/index?__fs_api_path=sync/scans&ownerId=abc`);
      assert.ok([401, 503].includes(syncGetRes.status));

      const visionPostRes = await fetch(`${srv.baseUrl}/api/index?__fs_api_path=scan/vision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ images: [] }),
      });
      assert.equal(visionPostRes.status, 400);
      assert.equal(((await visionPostRes.json()) as { code: string }).code, 'NO_IMAGES');

      const explainPostRes = await fetch(`${srv.baseUrl}/api/index?__fs_api_path=scan/explain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'summary' }),
      });
      assert.equal(explainPostRes.status, 400);

      const offRes = await fetch(`${srv.baseUrl}/api/index?__fs_api_path=openfoodfacts/product/123`);
      assert.equal(offRes.status, 400);
      assert.equal(((await offRes.json()) as { code: string }).code, 'INVALID_BARCODE');

      const traversalRes = await fetch(`${srv.baseUrl}/api/index?__fs_api_path=../secret`);
      assert.equal(traversalRes.status, 404);
    } finally {
      await srv.close();
    }
  });

  it('exports the single Express app from api/index.ts with accurate /api/health and secret-safe /api/auth/config', async () => {
    const srv = await listenEphem(vercelApp);
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevSecret = process.env.SUPABASE_SECRET_KEY;
    const prevUrl = process.env.SUPABASE_URL;
    const prevPub = process.env.SUPABASE_PUBLISHABLE_KEY;

    try {
      process.env.GEMINI_API_KEY = 'test-fake-gemini-key-never-leak';
      process.env.SUPABASE_SECRET_KEY = 'test-fake-supabase-secret-never-leak';
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_key';

      const healthRes = await fetch(`${srv.baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
      const healthText = await healthRes.text();
      assert.ok(!healthText.includes('test-fake-gemini-key-never-leak'));
      assert.ok(!healthText.includes('test-fake-supabase-secret-never-leak'));
      const health = JSON.parse(healthText) as { ok: boolean; geminiConfigured: boolean; provider: string };
      assert.equal(health.ok, true);
      assert.equal(health.geminiConfigured, true);
      assert.equal(health.provider, 'gemini');

      delete process.env.GEMINI_API_KEY;
      const healthNoAiRes = await fetch(`${srv.baseUrl}/api/health`);
      const healthNoAi = (await healthNoAiRes.json()) as { geminiConfigured: boolean; provider: string };
      assert.equal(healthNoAi.geminiConfigured, false);
      assert.equal(healthNoAi.provider, 'local');

      const authCfgRes = await fetch(`${srv.baseUrl}/api/auth/config`);
      assert.equal(authCfgRes.status, 200);
      const authCfgText = await authCfgRes.text();
      assert.ok(!authCfgText.includes('test-fake-supabase-secret-never-leak'));
      assert.ok(!authCfgText.includes('GEMINI_API_KEY'));
      const authCfg = JSON.parse(authCfgText) as { ok: boolean; configured: boolean; url: string; publishableKey: string };
      assert.equal(authCfg.ok, true);
      assert.equal(authCfg.configured, true);
      assert.equal(authCfg.url, 'https://example.supabase.co');
      assert.equal(authCfg.publishableKey, 'sb_publishable_test_key');

      const badBarcodeRes = await fetch(`${srv.baseUrl}/api/openfoodfacts/product/123`);
      assert.equal(badBarcodeRes.status, 400);
    } finally {
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
      else process.env.SUPABASE_SECRET_KEY = prevSecret;
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevPub === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
      else process.env.SUPABASE_PUBLISHABLE_KEY = prevPub;
      await srv.close();
    }
  });

  it('keeps multi-photo upload budgets safely below Vercel 4.5 MB limit and handles non-JSON 413 cleanly', async () => {
    assert.ok(VERCEL_SAFE_VISION_JSON_BYTES < 4_500_000);

    const twoPhotoBudget = getVisionUploadBudget(2);
    const twoPhotoSample = Array.from({ length: 2 }, () => ({
      mimeType: 'image/jpeg',
      data: 'A'.repeat(twoPhotoBudget.maxBase64Chars),
    }));
    assert.ok(measureVisionPayloadBytes(twoPhotoSample) < VERCEL_SAFE_VISION_JSON_BYTES);

    const maxPhotoBudget = getVisionUploadBudget(MAX_VISION_IMAGES);
    const maxPhotoSample = Array.from({ length: MAX_VISION_IMAGES }, () => ({
      mimeType: 'image/jpeg',
      data: 'A'.repeat(maxPhotoBudget.maxBase64Chars),
    }));
    assert.ok(measureVisionPayloadBytes(maxPhotoSample) < VERCEL_SAFE_VISION_JSON_BYTES);

    const origFetch = globalThis.fetch;
    let fetchCalled = false;
    globalThis.fetch = async () => {
      fetchCalled = true;
      return new Response('FUNCTION_PAYLOAD_TOO_LARGE', { status: 413, headers: { 'Content-Type': 'text/plain' } });
    };
    try {
      await assert.rejects(
        () =>
          extractWithGeminiVision([
            { mimeType: 'image/jpeg', data: 'A'.repeat(VERCEL_SAFE_VISION_JSON_BYTES + 100) },
          ]),
        (err: unknown) => err instanceof VisionApiError && err.status === 413 && err.code === 'PAYLOAD_TOO_LARGE'
      );
      assert.equal(fetchCalled, false);

      await assert.rejects(
        () => extractWithGeminiVision([{ mimeType: 'image/jpeg', data: 'AAAA' }]),
        (err: unknown) => err instanceof VisionApiError && err.status === 413 && err.code === 'PAYLOAD_TOO_LARGE'
      );
      assert.equal(fetchCalled, true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
