import type express from 'express';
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
