export interface AiProviderStatus {
  aiAvailable: boolean;
  geminiConfigured: boolean;
  provider: 'gemini' | 'local';
  fallbackProvider?: 'local';
}

export function getAiProviderStatus(env: NodeJS.ProcessEnv = process.env): AiProviderStatus {
  const geminiConfigured = Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0);

  if (geminiConfigured) {
    return {
      aiAvailable: true,
      geminiConfigured: true,
      provider: 'gemini',
      fallbackProvider: 'local',
    };
  }

  return {
    aiAvailable: false,
    geminiConfigured: false,
    provider: 'local',
  };
}
