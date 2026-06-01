import crypto from 'crypto';
import { BrowserWindow, ipcMain, net } from 'electron';

export type SelfHostedLoginResponse = {
  success: boolean;
  user?: Record<string, unknown>;
  quota?: Record<string, unknown>;
  accessToken?: string;
  refreshToken?: string;
  error?: string;
};

const AUTH_CODE_PATTERN = /^[a-f0-9]{32,}$/i;

export const isSelfHostedAuthCode = (code: string): boolean => AUTH_CODE_PATTERN.test(code.trim());

export const formatSelfHostedLoginError = (error: unknown, fallback = 'Login failed'): string => {
  if (error instanceof Error) {
    const message = error.message;
    if (/ECONNREFUSED|fetch failed|ENOTFOUND|ETIMEDOUT|ECONNRESET/i.test(message)) {
      return '无法连接自建后台，请确认服务已启动（默认 http://localhost:3000）';
    }
    return message || fallback;
  }
  return fallback;
};

const parseApiErrorMessage = async (resp: Response, fallback: string): Promise<string> => {
  try {
    const body = (await resp.json()) as { message?: string; code?: number };
    if (typeof body.message === 'string' && body.message.trim()) {
      return body.message.trim();
    }
  } catch {
    // ignore JSON parse errors
  }
  if (resp.status === 401) {
    return '用户名或密码错误';
  }
  if (resp.status === 403) {
    return '账号不可用或已被禁用';
  }
  if (resp.status >= 500) {
    return '自建后台服务异常，请稍后重试';
  }
  return `${fallback} (HTTP ${resp.status})`;
};

export async function postSelfHostedLogin(
  loginUrl: string,
  username: string,
  password: string,
  bodyExtras: Record<string, unknown>,
): Promise<SelfHostedLoginResponse> {
  try {
    const resp = await net.fetch(loginUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, ...bodyExtras }),
    });

    if (!resp.ok) {
      return {
        success: false,
        error: await parseApiErrorMessage(resp, '登录失败'),
      };
    }

    const body = (await resp.json()) as {
      code: number;
      message?: string;
      data?: {
        accessToken: string;
        refreshToken: string;
        user: Record<string, unknown>;
        quota: Record<string, unknown>;
      };
    };

    if (body.code !== 0 || !body.data) {
      return { success: false, error: body.message?.trim() || '登录失败' };
    }

    return {
      success: true,
      accessToken: body.data.accessToken,
      refreshToken: body.data.refreshToken,
      user: body.data.user,
      quota: body.data.quota,
    };
  } catch (error) {
    console.error('[Auth] self-hosted login request failed:', error);
    return {
      success: false,
      error: formatSelfHostedLoginError(error, '登录失败'),
    };
  }
}

export async function postSelfHostedExchange(
  exchangeUrl: string,
  authCode: string,
  bodyExtras: Record<string, unknown>,
): Promise<SelfHostedLoginResponse> {
  try {
    const resp = await net.fetch(exchangeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authCode, ...bodyExtras }),
    });

    if (!resp.ok) {
      return {
        success: false,
        error: await parseApiErrorMessage(resp, '授权码兑换失败'),
      };
    }

    const body = (await resp.json()) as {
      code: number;
      message?: string;
      data?: {
        accessToken: string;
        refreshToken: string;
        user: Record<string, unknown>;
        quota: Record<string, unknown>;
      };
    };

    if (body.code !== 0 || !body.data) {
      return { success: false, error: body.message?.trim() || '授权码兑换失败' };
    }

    return {
      success: true,
      accessToken: body.data.accessToken,
      refreshToken: body.data.refreshToken,
      user: body.data.user,
      quota: body.data.quota,
    };
  } catch (error) {
    console.error('[Auth] self-hosted exchange request failed:', error);
    return {
      success: false,
      error: formatSelfHostedLoginError(error, '授权码兑换失败'),
    };
  }
}

export async function runSelfHostedLoginDialog(
  parent: BrowserWindow | null,
  loginUrl: string,
  bodyExtras: Record<string, unknown>,
): Promise<SelfHostedLoginResponse> {
  const envUser = process.env.LOBSTERAI_AUTH_USERNAME?.trim();
  const envPass = process.env.LOBSTERAI_AUTH_PASSWORD;
  if (envUser && envPass) {
    return postSelfHostedLogin(loginUrl, envUser, envPass, bodyExtras);
  }

  return new Promise((resolve) => {
    let settled = false;
    const settle = (value: SelfHostedLoginResponse) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(value);
    };

    const attemptChannel = `self-hosted-login-attempt-${crypto.randomUUID()}`;
    const loginWindow = new BrowserWindow({
      width: 400,
      height: 380,
      resizable: false,
      minimizable: false,
      maximizable: false,
      parent: parent ?? undefined,
      modal: Boolean(parent),
      show: false,
      autoHideMenuBar: true,
      title: 'LobsterAI Login',
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false,
      },
    });

    const cleanup = () => {
      ipcMain.removeHandler(attemptChannel);
      if (!loginWindow.isDestroyed()) {
        loginWindow.close();
      }
    };

    ipcMain.handle(attemptChannel, async (_event, creds: { username?: string; password?: string }) => {
      const username = creds.username?.trim() ?? '';
      const password = creds.password ?? '';
      if (!username || !password) {
        return { success: false, error: '请输入用户名和密码' };
      }

      const result = await postSelfHostedLogin(loginUrl, username, password, bodyExtras);
      if (result.success) {
        cleanup();
        settle(result);
        return { success: true };
      }

      return {
        success: false,
        error: result.error || '登录失败',
      };
    });

    loginWindow.on('closed', () => {
      ipcMain.removeHandler(attemptChannel);
      if (!settled) {
        settle({ success: false, error: 'Login cancelled' });
      }
    });

    const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Login</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #f5f5f5;
      color: #1a1a1a;
      padding: 24px;
    }
    h1 { margin: 0 0 8px; font-size: 18px; font-weight: 600; }
    p { margin: 0 0 20px; font-size: 13px; color: #666; }
    label { display: block; font-size: 12px; margin-bottom: 4px; color: #444; }
    input {
      width: 100%;
      padding: 8px 10px;
      margin-bottom: 14px;
      border: 1px solid #ccc;
      border-radius: 6px;
      font-size: 14px;
    }
    button {
      width: 100%;
      padding: 10px;
      border: none;
      border-radius: 6px;
      background: #e85d04;
      color: #fff;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    button:disabled { opacity: 0.6; cursor: default; }
    #error {
      color: #c0392b;
      font-size: 12px;
      line-height: 1.4;
      min-height: 18px;
      margin-top: 10px;
      white-space: pre-wrap;
      word-break: break-word;
    }
  </style>
</head>
<body>
  <h1>登录 LobsterAI</h1>
  <p>使用自建后台账号登录</p>
  <form id="form">
    <label for="username">用户名</label>
    <input id="username" name="username" type="text" autocomplete="username" required />
    <label for="password">密码</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required />
    <button type="submit" id="submit">登录</button>
  </form>
  <div id="error" role="alert"></div>
  <script>
    const { ipcRenderer } = require('electron');
    const attemptChannel = ${JSON.stringify(attemptChannel)};
    const form = document.getElementById('form');
    const errorEl = document.getElementById('error');
    const submitBtn = document.getElementById('submit');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorEl.textContent = '';
      submitBtn.disabled = true;
      try {
        const result = await ipcRenderer.invoke(attemptChannel, {
          username: document.getElementById('username').value,
          password: document.getElementById('password').value,
        });
        if (!result || !result.success) {
          errorEl.textContent = (result && result.error) ? result.error : '登录失败';
          submitBtn.disabled = false;
        }
      } catch (error) {
        errorEl.textContent = (error && error.message) ? error.message : '登录失败';
        submitBtn.disabled = false;
      }
    });
  </script>
</body>
</html>`;

    void loginWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    loginWindow.once('ready-to-show', () => loginWindow.show());
  });
}
