import type http from 'node:http';
import { createApp } from '../server-dist/index.mjs';

// Single source of truth: reuses the exact Express app defined in server.ts
// with zero duplicate route handlers, zero extra listeners, and untouched
// local/Render startup behavior.
export const app = createApp();

const REWRITE_PATH_PARAM = '__fs_api_path';
const SAFE_SEGMENT_RE = /^[^\0\\]+$/;

function sanitizeSubpath(raw: string): string {
  const trimmed = raw.replace(/^\/+/, '');
  if (!trimmed) return '';

  const segments = trimmed.split('/');
  const cleanSegments: string[] = [];

  for (const seg of segments) {
    if (!seg) continue;
    let decoded = seg;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      return '';
    }
    // Reject traversal, backslashes, null bytes, and ASCII control characters
    if (
      decoded === '.' ||
      decoded === '..' ||
      !SAFE_SEGMENT_RE.test(decoded) ||
      [...decoded].some((ch) => {
        const code = ch.charCodeAt(0);
        return code < 32 || code === 127;
      }) ||
      decoded.includes('/')
    ) {
      return '';
    }
    cleanSegments.push(seg);
  }

  return cleanSegments.join('/');
}

/**
 * Restores the original `/api/...` pathname when Vercel rewrites `/api/:path*`
 * to `/api/index?__fs_api_path=:path*` and passes `/api/index` as `req.url`,
 * while also staying a no-op (only stripping the internal param) when `req.url`
 * already contains the original `/api/...` pathname.
 */
export function normalizeVercelApiRequestUrl(rawUrl: string | undefined): string {
  const input = typeof rawUrl === 'string' && rawUrl.length > 0 ? rawUrl : '/';
  const parsed = new URL(input, 'http://localhost');
  const rewrittenPath = parsed.searchParams.get(REWRITE_PATH_PARAM);
  parsed.searchParams.delete(REWRITE_PATH_PARAM);

  const search = parsed.searchParams.toString();
  const suffix = search ? `?${search}` : '';

  const isRewriteTarget = parsed.pathname === '/api/index' || parsed.pathname === '/api/index/';
  if (isRewriteTarget && rewrittenPath !== null) {
    const cleanSubpath = sanitizeSubpath(rewrittenPath);
    if (!cleanSubpath && rewrittenPath.replace(/^\/+/, '').length > 0) {
      // Invalid/traversal rewrite parameter — keep unroutable path so Express returns 404.
      return `/api/index${suffix}`;
    }
    return cleanSubpath ? `/api/${cleanSubpath}${suffix}` : `/api${suffix}`;
  }

  return `${parsed.pathname}${suffix}`;
}

export default function handler(req: http.IncomingMessage, res: http.ServerResponse): void {
  const normalizedUrl = normalizeVercelApiRequestUrl(req.url);
  if (normalizedUrl !== req.url) {
    req.url = normalizedUrl;
  }
  app(req, res);
}
