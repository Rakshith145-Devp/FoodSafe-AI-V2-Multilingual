import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const outDir = path.resolve('server-dist');
fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: ['server.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  packages: 'external',
  outfile: path.join(outDir, 'index.mjs'),
});

const outDts = `import type express from 'express';
import type http from 'node:http';

export interface CreateAppOptions {
  visionRateLimitPerMin?: number;
  explainRateLimitPerMin?: number;
  rateLimitWindowMs?: number;
  rateLimitMaxTrackedIps?: number;
  rateLimitNow?: () => number;
}

export function createApp(opts?: CreateAppOptions): express.Express;
export function resolveServerPort(rawPort?: string, argv?: string[]): number;
export function createGracefulShutdown(
  server: http.Server,
  opts?: {
    timeoutMs?: number;
    exit?: (code: number) => void;
    log?: Pick<Console, 'info' | 'warn' | 'error'>;
  }
): (signal: NodeJS.Signals | string) => Promise<void>;
`;

fs.writeFileSync(path.join(outDir, 'index.d.mts'), outDts, 'utf8');
console.log('[build:api] Bundled server.ts -> server-dist/index.mjs');
