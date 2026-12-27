import test from 'node:test';
import assert from 'node:assert/strict';
import { AUTH_REDIRECT_URL, parseAuthCallbackUrl } from './auth-callback.mjs';

test('uses the registered Smart Farm callback URL', () => {
  assert.equal(AUTH_REDIRECT_URL, 'smart-farm://auth/callback');
});

test('parses the implicit-flow session returned in the URL fragment', () => {
  const result = parseAuthCallbackUrl(
    'smart-farm://auth/callback#access_token=access-value&refresh_token=refresh-value&type=signup&expires_in=3600'
  );

  assert.deepEqual(result, {
    accessToken: 'access-value',
    refreshToken: 'refresh-value',
    tokenHash: null,
    code: null,
    type: 'signup',
    error: null,
    errorDescription: null,
  });
});

test('parses token-hash and PKCE callback parameters from the query string', () => {
  const tokenHash = parseAuthCallbackUrl(
    'smart-farm://auth/callback?token_hash=one-time-hash&type=recovery'
  );
  assert.equal(tokenHash.tokenHash, 'one-time-hash');
  assert.equal(tokenHash.type, 'recovery');

  const pkce = parseAuthCallbackUrl('smart-farm://auth/callback?code=one-time-code');
  assert.equal(pkce.code, 'one-time-code');
});

test('prefers query parameters when a key is also present in the fragment', () => {
  const result = parseAuthCallbackUrl(
    'smart-farm://auth/callback?type=recovery#type=signup&access_token=a&refresh_token=r'
  );
  assert.equal(result.type, 'recovery');
  assert.equal(result.accessToken, 'a');
});

test('surfaces provider errors without treating unrelated URLs as callbacks', () => {
  const result = parseAuthCallbackUrl(
    'smart-farm://auth/callback#error=access_denied&error_description=Link%20expired'
  );
  assert.equal(result.error, 'access_denied');
  assert.equal(result.errorDescription, 'Link expired');
  assert.equal(parseAuthCallbackUrl('https://localhost:3000/#access_token=x'), null);
  assert.equal(parseAuthCallbackUrl('smart-farm://other/callback#access_token=x'), null);
  assert.equal(parseAuthCallbackUrl('not a url'), null);
});
