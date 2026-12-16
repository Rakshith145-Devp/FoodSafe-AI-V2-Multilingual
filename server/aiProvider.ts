export interface AiProviderStatus {
  aiAvailable: boolean;
  geminiConfigured: boolean;
  openAiCompatibleConfigured: boolean;
  provider: 'gemini' | 'openai-compatible' | 'local';
  fallbackProvider?: 'openai-compatible' | 'local';
}

export function getAiProviderStatus(env: NodeJS.ProcessEnv = process.env): AiProviderStatus {
  const geminiConfigured = Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0);
  const endpoint = env.AI_COMPATIBLE_ENDPOINT?.trim() ?? '';
  const openAiCompatibleConfigured = /^https?:\/\//i.test(endpoint);

  if (geminiConfigured) {
    return {
      aiAvailable: true,
      geminiConfigured: true,
      openAiCompatibleConfigured,
      provider: 'gemini',
      fallbackProvider: openAiCompatibleConfigured ? 'openai-compatible' : 'local',
    };
  }

  if (openAiCompatibleConfigured) {
    return {
      aiAvailable: true,
      geminiConfigured: false,
      openAiCompatibleConfigured: true,
      provider: 'openai-compatible',
      fallbackProvider: 'local',
    };
  }

  return {
    aiAvailable: false,
    geminiConfigured: false,
    openAiCompatibleConfigured: false,
    provider: 'local',
  };
}

export function isValidHttpEndpoint(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Optional provider-agnostic fallback for OpenAI-compatible endpoints
 * (for example self-hosted Ollama, vLLM, or alternative LLM gateways).
 */
export async function callOpenAiCompatibleJson(opts: {
  prompt: string;
  endpoint?: string;
  model?: string;
  apiKey?: string;
  timeoutMs?: number;
}): Promise<Record<string, unknown>> {
  const endpoint = (opts.endpoint ?? process.env.AI_COMPATIBLE_ENDPOINT ?? '').trim();
  if (!endpoint || !isValidHttpEndpoint(endpoint)) {
    throw new Error('AI_COMPATIBLE_ENDPOINT is not configured.');
  }

  const model = (opts.model ?? process.env.AI_COMPATIBLE_MODEL ?? 'gpt-4o-mini').trim();
  const apiKey = (opts.apiKey ?? process.env.AI_COMPATIBLE_API_KEY ?? '').trim();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 14000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'Return only valid JSON matching the requested schema.',
          },
          {
            role: 'user',
            content: opts.prompt,
          },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`Compatible AI provider returned HTTP ${res.status}`);
    }

    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = payload.choices?.[0]?.message?.content?.trim() ?? '';
    return JSON.parse(text) as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
  }
}
