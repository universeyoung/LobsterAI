import { afterEach, expect, test, vi } from 'vitest';

import { getServerApiBaseUrl } from './endpoints';

afterEach(() => {
  vi.unstubAllEnvs();
});

test('getServerApiBaseUrl defaults to local self-hosted backend', () => {
  expect(getServerApiBaseUrl()).toBe('http://localhost:3000');
});

test('getServerApiBaseUrl respects LOBSTERAI_SERVER_API_BASE_URL', () => {
  vi.stubEnv('LOBSTERAI_SERVER_API_BASE_URL', 'https://api.example.com');
  expect(getServerApiBaseUrl()).toBe('https://api.example.com');
});
