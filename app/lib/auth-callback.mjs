export const AUTH_REDIRECT_URL = 'smart-farm://auth/callback';

export function parseAuthCallbackUrl(rawUrl) {
  let url;

  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  if (
    url.protocol !== 'smart-farm:' ||
    url.hostname !== 'auth' ||
    url.pathname !== '/callback'
  ) {
    return null;
  }

  const params = new URLSearchParams(url.search);
  const fragment = new URLSearchParams(url.hash.startsWith('#') ? url.hash.slice(1) : url.hash);

  fragment.forEach((value, key) => {
    if (!params.has(key)) params.set(key, value);
  });

  return {
    accessToken: params.get('access_token'),
    refreshToken: params.get('refresh_token'),
    tokenHash: params.get('token_hash'),
    code: params.get('code'),
    type: params.get('type'),
    error: params.get('error') || params.get('error_code'),
    errorDescription: params.get('error_description'),
  };
}
