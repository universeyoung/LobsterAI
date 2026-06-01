import { afterEach, expect, test, vi } from 'vitest';

import { configService } from './config';
import {
  appendPortalAuthCode,
  getPortalInvitationUrl,
  getPortalProfileUrl,
  getPortalRechargeUrl,
} from './endpoints';

const mockTestMode = (testMode: boolean) => {
  vi.spyOn(configService, 'getConfig').mockReturnValue({
    app: { testMode },
  } as ReturnType<typeof configService.getConfig>);
};

afterEach(() => {
  vi.restoreAllMocks();
});

test('portal account urls point to self-hosted frontend regardless of test mode', () => {
  mockTestMode(false);

  expect(getPortalProfileUrl()).toBe('http://localhost:5173/app/profile');
  expect(getPortalRechargeUrl()).toBe('http://localhost:5173/app/recharge');
  expect(getPortalInvitationUrl()).toBe('http://localhost:5173/app/profile');
});

test('portal account urls use same self-hosted base when test mode is enabled', () => {
  mockTestMode(true);

  expect(getPortalProfileUrl()).toBe('http://localhost:5173/app/profile');
  expect(getPortalRechargeUrl()).toBe('http://localhost:5173/app/recharge');
  expect(getPortalInvitationUrl()).toBe('http://localhost:5173/app/profile');
});

test('appendPortalAuthCode adds code query for portal SSO', () => {
  expect(appendPortalAuthCode('http://localhost:5173/app/recharge', 'abc123def45678901234567890123456'))
    .toBe('http://localhost:5173/app/recharge?code=abc123def45678901234567890123456');
});
