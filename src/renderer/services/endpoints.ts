/**
 * 集中管理所有业务 API 端点。
 * 后续新增的业务接口也应在此文件中配置。
 */

import { configService } from './config';

const DEFAULT_PORTAL_BASE_URL = 'http://localhost:5173';

export const isTestModeEnabled = () => {
  return configService.getConfig().app?.testMode === true;
};

const getPortalBase = () => {
  const configured = import.meta.env.VITE_LOBSTERAI_PORTAL_BASE_URL?.trim();
  return configured || DEFAULT_PORTAL_BASE_URL;
};

// 自动更新（fallback：本阶段不依赖 Overmind，保留占位 URL）
export const getUpdateCheckUrl = () => isTestModeEnabled()
  ? 'https://api-overmind.youdao.com/openapi/get/luna/hardware/lobsterai/test/update'
  : 'https://api-overmind.youdao.com/openapi/get/luna/hardware/lobsterai/prod/update';

// 手动检查更新
export const getManualUpdateCheckUrl = () => isTestModeEnabled()
  ? 'https://api-overmind.youdao.com/openapi/get/luna/hardware/lobsterai/test/update-manual'
  : 'https://api-overmind.youdao.com/openapi/get/luna/hardware/lobsterai/prod/update-manual';

export const getFallbackDownloadUrl = () => isTestModeEnabled()
  ? 'https://lobsterai.inner.youdao.com/#/download-list'
  : 'https://lobsterai.youdao.com/#/download-list';

// Skill 商店
export const getSkillStoreUrl = () => isTestModeEnabled()
  ? 'https://api-overmind.youdao.com/openapi/get/luna/hardware/lobsterai/test/skill-store'
  : 'https://api-overmind.youdao.com/openapi/get/luna/hardware/lobsterai/prod/skill-store';

// Kit 商店
export const getKitStoreUrl = () => isTestModeEnabled()
  ? 'https://api-overmind.youdao.com/openapi/get/luna/hardware/lobsterai/test/kit-store'
  : 'https://api-overmind.youdao.com/openapi/get/luna/hardware/lobsterai/prod/kit-store';

// 登录地址（自建后台：直接返回 Portal 登录页，不再请求 Overmind）
export const getLoginOvermindUrl = () => getPortalLoginUrl();

// Portal 页面（自建 ChenqiAdmin 前端）
export const getPortalLoginUrl = () => `${getPortalBase()}/login`;
export const getPortalPricingUrl = () => `${getPortalBase()}/app/recharge`;
export const getPortalProfileUrl = () => `${getPortalBase()}/app/profile`;
export const getPortalRechargeUrl = () => `${getPortalBase()}/app/recharge`;
export const getPortalInvitationUrl = () => `${getPortalBase()}/app/profile`;

/** Append one-time portal SSO code (LobsterAI → ChenqiAdmin web). */
export const appendPortalAuthCode = (baseUrl: string, authCode: string): string => {
  const url = new URL(baseUrl);
  url.searchParams.set('code', authCode);
  return url.toString();
};
