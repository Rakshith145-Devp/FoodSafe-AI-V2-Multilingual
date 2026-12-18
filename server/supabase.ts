import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export class SupabaseAuthError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface VerifiedSupabaseUser {
  userId: string;
  email: string;
  accessToken: string;
}

export interface SupabaseServerConfig {
  url: string;
  publishableKey: string;
  secretKey: string;
}

function normalizeSupabaseUrl(value: string): string {
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const cleanedPath = parsed.pathname
      .replace(/\/+(?:rest|auth|storage|realtime)\/v1.*$/i, '')
      .replace(/\/+$/, '');
    return `${parsed.origin}${cleanedPath}`;
  } catch {
    return '';
  }
}

export function getSupabaseServerConfig(env: NodeJS.ProcessEnv = process.env): SupabaseServerConfig {
  const url = (env.SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? '').trim();
  const publishableKey = (
    env.SUPABASE_PUBLISHABLE_KEY ??
    env.VITE_SUPABASE_PUBLISHABLE_KEY ??
    env.SUPABASE_ANON_KEY ??
    env.VITE_SUPABASE_ANON_KEY ??
    ''
  ).trim();
  const secretKey = (env.SUPABASE_SECRET_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();

  return {
    url: normalizeSupabaseUrl(url),
    publishableKey,
    secretKey,
  };
}

export function isSupabaseServerConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const cfg = getSupabaseServerConfig(env);
  return Boolean(cfg.url && (cfg.publishableKey || cfg.secretKey));
}

export function getSupabasePublicConfig(env: NodeJS.ProcessEnv = process.env): {
  configured: boolean;
  url: string;
  publishableKey: string;
} {
  const cfg = getSupabaseServerConfig(env);
  const configured = Boolean(cfg.url && cfg.publishableKey);
  return {
    configured,
    url: configured ? cfg.url : '',
    publishableKey: configured ? cfg.publishableKey : '',
  };
}

export function createServerSupabaseClient(env: NodeJS.ProcessEnv = process.env): SupabaseClient {
  const cfg = getSupabaseServerConfig(env);
  const key = cfg.secretKey || cfg.publishableKey;
  if (!cfg.url || !key) {
    throw new SupabaseAuthError(
      503,
      'SUPABASE_NOT_CONFIGURED',
      'Supabase cloud database is not configured on the server.'
    );
  }
  return createClient(cfg.url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Creates a request-scoped Supabase client bound to the caller's JWT when a publishable key
 * is configured (so PostgreSQL RLS enforces auth.uid() = user_id natively).
 * Falls back to the server client only after JWT verification, and callers must still
 * explicitly filter by verified `userId`.
 */
export function createUserScopedSupabaseClient(
  accessToken: string,
  env: NodeJS.ProcessEnv = process.env
): SupabaseClient {
  const cfg = getSupabaseServerConfig(env);
  if (!cfg.url || (!cfg.publishableKey && !cfg.secretKey)) {
    throw new SupabaseAuthError(
      503,
      'SUPABASE_NOT_CONFIGURED',
      'Supabase cloud database is not configured on the server.'
    );
  }

  if (cfg.publishableKey) {
    return createClient(cfg.url, cfg.publishableKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
    });
  }

  return createClient(cfg.url, cfg.secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export function extractBearerToken(authorizationHeader: unknown): string | null {
  if (typeof authorizationHeader !== 'string') return null;
  const match = authorizationHeader.trim().match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export async function verifySupabaseBearerToken(
  authorizationHeader: unknown,
  env: NodeJS.ProcessEnv = process.env
): Promise<VerifiedSupabaseUser> {
  if (!isSupabaseServerConfigured(env)) {
    throw new SupabaseAuthError(
      503,
      'SUPABASE_NOT_CONFIGURED',
      'Supabase cloud database is not configured on the server. Local mode remains active.'
    );
  }

  const token = extractBearerToken(authorizationHeader);
  if (!token) {
    throw new SupabaseAuthError(
      401,
      'AUTH_REQUIRED',
      'Sign in to access cloud synchronization.'
    );
  }

  const client = createServerSupabaseClient(env);
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) {
    throw new SupabaseAuthError(
      401,
      'INVALID_SESSION',
      'Your cloud session has expired or is invalid. Please sign in again.'
    );
  }

  return {
    userId: data.user.id,
    email: data.user.email ?? '',
    accessToken: token,
  };
}
