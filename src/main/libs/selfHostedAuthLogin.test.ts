import { expect, test } from 'vitest';

import { formatSelfHostedLoginError, isSelfHostedAuthCode } from './selfHostedAuthLogin';

test('isSelfHostedAuthCode accepts hex auth codes from self-hosted backend', () => {
  expect(isSelfHostedAuthCode('1731a57b3a8cff6ac46bfccdfa643e475f48e6e8e38b7cf5')).toBe(true);
});

test('isSelfHostedAuthCode rejects non-auth-code strings', () => {
  expect(isSelfHostedAuthCode('not-a-code')).toBe(false);
  expect(isSelfHostedAuthCode('')).toBe(false);
});

test('formatSelfHostedLoginError maps connection failures to a clear message', () => {
  const message = formatSelfHostedLoginError(new Error('fetch failed'));
  expect(message).toContain('无法连接自建后台');
});

test('formatSelfHostedLoginError preserves server error messages', () => {
  expect(formatSelfHostedLoginError(new Error('Invalid credentials'))).toBe('Invalid credentials');
});
