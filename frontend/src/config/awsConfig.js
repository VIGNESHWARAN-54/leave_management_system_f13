// Production AWS Configuration (build-time .env + optional localStorage overrides)

const STORAGE_KEY = 'leaveflow_aws_runtime_config';

export function getAwsConfig() {
  const envConfig = {
    apiBaseUrl: (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, ''),
    cognitoRegion: import.meta.env.VITE_COGNITO_REGION || 'us-east-1',
    userPoolId: import.meta.env.VITE_COGNITO_USER_POOL_ID || '',
    clientId: import.meta.env.VITE_COGNITO_CLIENT_ID || '',
    cognitoDomain: (import.meta.env.VITE_COGNITO_DOMAIN || '').replace(/\/+$/, ''),
    redirectUri: import.meta.env.VITE_COGNITO_REDIRECT_URI || window.location.origin + '/'
  };

  const envSig = `${envConfig.apiBaseUrl}|${envConfig.clientId}`;

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      // Auto-clear stale runtime overrides whenever the deployed .env build changes
      if (parsed._envSig && parsed._envSig !== envSig) {
        localStorage.removeItem(STORAGE_KEY);
        return envConfig;
      }
      return {
        ...envConfig,
        ...parsed,
        apiBaseUrl: (parsed.apiBaseUrl ?? envConfig.apiBaseUrl).replace(/\/+$/, ''),
        cognitoDomain: (parsed.cognitoDomain ?? envConfig.cognitoDomain).replace(/\/+$/, '')
      };
    }
  } catch {
    // Ignore storage read errors
  }

  return envConfig;
}

export function saveRuntimeAwsConfig(partial) {
  const current = getAwsConfig();
  const envSig = `${(import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '')}|${import.meta.env.VITE_COGNITO_CLIENT_ID || ''}`;
  const next = { ...current, ...partial, _envSig: envSig };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function clearRuntimeAwsConfig() {
  localStorage.removeItem(STORAGE_KEY);
}
