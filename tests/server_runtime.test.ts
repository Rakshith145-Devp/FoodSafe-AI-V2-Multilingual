import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp, createGracefulShutdown, resolveServerPort } from '../server.ts';

async function startTestServer(extraSetup?: (app: ReturnType<typeof createApp>) => void) {
  const app = createApp();
  extraSetup?.(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral port');
  }
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe('P0 server runtime safety (PORT, JSON body limits, graceful shutdown)', () => {
  it('resolves Render-provided PORT and falls back safely to 3000', () => {
    assert.equal(resolveServerPort(undefined), 3000);
    assert.equal(resolveServerPort(''), 3000);
    assert.equal(resolveServerPort('not-a-port'), 3000);
    assert.equal(resolveServerPort('0'), 3000);
    assert.equal(resolveServerPort('-1'), 3000);
    assert.equal(resolveServerPort('70000'), 3000);
    assert.equal(resolveServerPort('3000.5'), 3000);
    assert.equal(resolveServerPort('10000'), 10000);
    assert.equal(resolveServerPort('8080'), 8080);
    assert.equal(resolveServerPort('8080', ['--port', '3000', '--host', '0.0.0.0']), 3000);
  });

  it('scopes 25 MB JSON limit to /api/scan/vision and enforces 1 MB limit on other API routes', async () => {
    const srv = await startTestServer();
    try {
      // 1. Valid >1 MB JSON payload on /api/scan/vision reaches route validation (not rejected as 413)
      const largeVisionImage = Buffer.alloc(1.6 * 1024 * 1024, 'a').toString('ascii');
      const largeVisionRes = await fetch(`${srv.baseUrl}/api/scan/vision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: [{ mimeType: 'image/gif', data: largeVisionImage }],
        }),
      });
      // Reached validateVisionImages() instead of being blocked by the 1 MB parser
      assert.equal(largeVisionRes.status, 400);
      const largeVisionJson = (await largeVisionRes.json()) as { code: string };
      assert.equal(largeVisionJson.code, 'UNSUPPORTED_MIME');

      // 2. Oversized >25 MB payload on /api/scan/vision returns 413 PAYLOAD_TOO_LARGE
      const hugeVisionRes = await fetch(`${srv.baseUrl}/api/scan/vision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pad: 'x'.repeat(25 * 1024 * 1024 + 1024) }),
      });
      assert.equal(hugeVisionRes.status, 413);
      const hugeVisionJson = (await hugeVisionRes.json()) as { code: string; error: string };
      assert.equal(hugeVisionJson.code, 'PAYLOAD_TOO_LARGE');
      assert.match(hugeVisionJson.error, /photographs/i);

      // 3. Oversized >1 MB payload on non-vision API route returns 413 PAYLOAD_TOO_LARGE
      const oversizedExplainRes = await fetch(`${srv.baseUrl}/api/scan/explain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verdict: 'safe', productName: 'x'.repeat(1024 * 1024 + 1024) }),
      });
      assert.equal(oversizedExplainRes.status, 413);
      const oversizedExplainJson = (await oversizedExplainRes.json()) as { code: string; error: string };
      assert.equal(oversizedExplainJson.code, 'PAYLOAD_TOO_LARGE');
      assert.match(oversizedExplainJson.error, /1 MB/i);

      // 4. Normal small invalid JSON still returns 400 INVALID_JSON
      const badJsonRes = await fetch(`${srv.baseUrl}/api/scan/explain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"broken":',
      });
      assert.equal(badJsonRes.status, 400);
      const badJsonBody = (await badJsonRes.json()) as { code: string };
      assert.equal(badJsonBody.code, 'INVALID_JSON');

      // 5. Normal valid payload on /api/scan/explain reaches route validation as before
      const smallExplainRes = await fetch(`${srv.baseUrl}/api/scan/explain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'summary', productName: 'Biscuit' }),
      });
      assert.equal(smallExplainRes.status, 400);
      const smallExplainJson = (await smallExplainRes.json()) as { code: string };
      assert.equal(smallExplainJson.code, 'INVALID_VERDICT');
    } finally {
      await srv.close();
    }
  });

  it('performs graceful shutdown once, waits for in-flight requests, and force-closes on timeout', async () => {
    // Case A: In-flight request completes cleanly before server exits with code 0
    const srv = await startTestServer((app) => {
      app.get('/__test_slow', (_req, res) => {
        setTimeout(() => res.json({ ok: true }), 80);
      });
    });

    const exitCodes: number[] = [];
    const logs: string[] = [];
    const shutdown = createGracefulShutdown(srv.server, {
      timeoutMs: 2000,
      exit: (code) => exitCodes.push(code),
      log: {
        info: (msg: unknown) => logs.push(String(msg)),
        warn: (msg: unknown) => logs.push(String(msg)),
        error: (msg: unknown) => logs.push(String(msg)),
      },
    });

    const inFlight = fetch(`${srv.baseUrl}/__test_slow`);
    await new Promise((r) => setTimeout(r, 15));

    // Trigger duplicate shutdown signals; only one shutdown sequence should run
    const p1 = shutdown('SIGTERM');
    const p2 = shutdown('SIGINT');
    assert.strictEqual(p1, p2);

    const slowRes = await inFlight;
    assert.equal(slowRes.status, 200);
    assert.deepEqual(await slowRes.json(), { ok: true });

    await Promise.all([p1, p2]);
    assert.deepEqual(exitCodes, [0]);
    assert.equal(logs.filter((l) => l.includes('Received')).length, 1);

    // Case B: Stuck request exceeding shutdown timeout triggers force-close and exit code 1
    let releaseStuck: (() => void) | null = null;
    const stuckSrv = await startTestServer((app) => {
      app.get('/__test_stuck', (_req, res) => {
        releaseStuck = () => {
          if (!res.writableEnded) res.end('done');
        };
      });
    });

    const stuckExitCodes: number[] = [];
    const stuckShutdown = createGracefulShutdown(stuckSrv.server, {
      timeoutMs: 60,
      exit: (code) => stuckExitCodes.push(code),
      log: {
        info: () => {},
        warn: () => {},
        error: () => {},
      },
    });

    const stuckReq = fetch(`${stuckSrv.baseUrl}/__test_stuck`).catch(() => null);
    await new Promise((r) => setTimeout(r, 15));
    await stuckShutdown('SIGTERM');
    releaseStuck?.();
    await stuckReq;
    assert.deepEqual(stuckExitCodes, [1]);
  });
});
