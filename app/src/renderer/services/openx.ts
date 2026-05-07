import openx,{ getCookie, setCookie} from 'openx-js-sdk';

import type { UserProfile, UserQuota } from '../store/slices/authSlice';
import type { OpenxMcpCallPayload, OpenxMcpBridgeRequest, } from '../types/openx-mcp-bridge';
import { resolveOpenxMcpCallPayload } from './openxMcpRegistry';
type OpenxRuntimeEnv = 'test' | 'development' | 'production';

export const OPENX_AUTH_REQUIRED_EVENT = 'openx:auth-required';

export type OpenxAuthRequiredDetail = {
  reason: 'missing-session' | 'session-expired';
  source: string;
  code?: number;
  message?: string;
};

type OpenxUserInfoResponse = {
  code?: number;
  message?: string;
  content?: {
    userId?: string;
    userName?: string;
    nickName?: string;
    realName?: string;
    openId?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

const OPENX_APP_ID_FALLBACK = '1734077478476';
const OPENX_AUTH_EXPIRED_CODE = 5014;

const desensitizedPhone = (value?: string): string => {
  if (!value) {
    return '';
  }

  if (/^1\d{10}$/.test(value)) {
    return `${value.slice(0, 3)}****${value.slice(-4)}`;
  }

  return value;
};

const getRuntimeEnv = (): OpenxRuntimeEnv => {
  const rawEnv = import.meta.env.VITE_APP_ENV?.trim().toLowerCase();
  if (rawEnv === 'xtest' || rawEnv === 'test') {
    return 'test';
  }
  if (rawEnv === 'production' || rawEnv === 'prod') {
    return 'production';
  }
  return 'development';
};

const getAvatarBase = (env: OpenxRuntimeEnv): string => {
  return env === 'test'
    ? 'https://xtest.cnki.net/coreapi'
    : 'https://gateway.cnki.net/coreapi';
};

const createDefaultQuota = (): UserQuota => ({
  planName: '免费',
  subscriptionStatus: 'free',
  creditsLimit: 0,
  creditsUsed: 0,
  creditsRemaining: 0,
});

const isOpenxMcpBridgeRequest = (
  value: unknown
): value is OpenxMcpBridgeRequest => {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const request = value as Partial<OpenxMcpBridgeRequest>;

  return (
    typeof request.id === 'string' &&
    !!request.payload &&
    typeof request.payload === 'object' &&
    typeof request.payload.tool === 'string'
  );
};

const getObjectMessage = (value: unknown): string | undefined => {
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const message = record.message ?? record.msg ?? record.error;
  return typeof message === 'string' ? message : undefined;
};

const hasAuthExpiredCode = (value: unknown, seen = new WeakSet<object>()): boolean => {
  if (value === OPENX_AUTH_EXPIRED_CODE || value === String(OPENX_AUTH_EXPIRED_CODE)) {
    return true;
  }

  if (value instanceof Error) {
    return value.message.includes(String(OPENX_AUTH_EXPIRED_CODE));
  }

  if (!value || typeof value !== 'object') {
    return false;
  }

  if (seen.has(value)) {
    return false;
  }
  seen.add(value);

  const record = value as Record<string, unknown>;
  if (record.code === OPENX_AUTH_EXPIRED_CODE || record.code === String(OPENX_AUTH_EXPIRED_CODE)) {
    return true;
  }
  if (record.status === OPENX_AUTH_EXPIRED_CODE || record.status === String(OPENX_AUTH_EXPIRED_CODE)) {
    return true;
  }

  return Object.values(record).some((entry) => hasAuthExpiredCode(entry, seen));
};

class OpenxService {
  private initialized = false;
  private mcpBridgeRegistered = false;
  private authRequiredDispatched = false;

  init() {
    if (this.initialized) {
      return;
    }

    const env = getRuntimeEnv();
    openx.config({
      appId: import.meta.env.VITE_APP_ID?.trim() || OPENX_APP_ID_FALLBACK,
      timeout: 10000,
      env,
      tracker: false,
      verifyRealName: false,
      withAccessToken: true,
      interceptorsResult: (res: any) => {
        this.requireLoginIfAuthExpired(res.data, 'interceptorsResult');
        return res.data;
      },
      proxy: {
        '/proxy-sdk-jwt': {
          target: 'https://xtest.cnki.net/coreapi/api',
        },
        '/proxy-sdk-ip': {
          target: 'https://xtest.cnki.net/ip',
        },
        '/proxy-ix': {
          target: 'https://xfat.cnki.net',
        },
        '/proxy-yxkey': {
          target: 'https://xtest.cnki.net/yxrouter/airouter',
        },
      },
    });

    console.log('[OpenX]:',openx);

    this.registerMcpBridge();

    this.initialized = true;
  }
  private registerMcpBridge() {
    if (this.mcpBridgeRegistered) {
      return;
    }

    const bridge = window.electronAPI;

    if (!bridge?.onOpenxMcpCall || !bridge.replyOpenxMcpCall) {
      console.warn('[OpenX] MCP bridge is not available');
      return;
    }

    bridge.onOpenxMcpCall(async (request:any) => {
      console.log('[OpenX] invalid MCP bridge request::',request);
      if (!isOpenxMcpBridgeRequest(request)) {
        console.warn('[OpenX] invalid MCP bridge request:', request);
        return;
      }

      const { id, payload } = request;

      try {
        await this.ready();

        const mcp = (openx as typeof openx & {
          mcp?: {
            call: (payload: OpenxMcpCallPayload) => Promise<unknown>;
          };
        }).mcp;

        if (typeof mcp?.call !== 'function') {
          throw new Error('openx.mcp.call is not available');
        }

        const resolvedPayload = resolveOpenxMcpCallPayload(payload);
        const result = await mcp.call(resolvedPayload);
        console.log('[OpenX] MCP bridge result:',result);
        bridge.replyOpenxMcpCall?.({
          id,
          ok: true,
          result,
        });
      } catch (error) {
        if (this.requireLoginIfAuthExpired(error, 'mcp.call:error')) {
          bridge.replyOpenxMcpCall?.({
            id,
            ok: false,
            error: 'OpenX session expired. Please log in again.',
          });
          return;
        }
        console.log('[OpenX] 信息接收异常:',error);
        bridge.replyOpenxMcpCall?.({
          id,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });

    this.mcpBridgeRegistered = true;
  }


  async ready() {
    this.init();
    try {
      return await openx.ready();
    } catch (error) {
      // this.requireLoginIfAuthExpired(error, 'ready:error');
      console.warn('[OpenX] ready failed:', error);
      return null;
    }
  }

  hasSession(): boolean {
    this.init();
    return Boolean(openx.getCookie('LID'));
  }

  getLid(): string | null {
    this.init();
    const value = openx.getCookie('LID');
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  }

  getJwt(): string | null {
    this.init();
    return openx.getJwt();
  }

  async getAction<T = unknown>(
    url: string,
    data?: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<T> {
    this.init();
    await this.ready();
    try {
      return await openx.getAction<T>(url, data, config as never);;
    } catch (error) {
      throw error;
    }
  }

  async postAction<T = unknown>(
    url: string,
    data?: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<T> {
    this.init();
    await this.ready();
    try {
      return await openx.postAction<T>(url, data, config as never);;
    } catch (error) {
      throw error;
    }
  }

  async getUserProfile(): Promise<{ user: UserProfile; quota: UserQuota } | null> {
    this.init();

    if (!this.hasSession()) {
      return null;
    }

    await this.ready();

    const response = await this.getAction<OpenxUserInfoResponse>('/proxy-ix/psmc/user/getUserInfo',
      {},
      {
        headers: {
          AccessToken: getCookie('LID')
        }
      });

    if (response.code !== 200 || !response.content) {
      return null;
    }

    const content = response.content;
    const env = getRuntimeEnv();
    const rawDisplay = content.nickName || content.realName || content.userName || '';

    return {
      user: {
        userId: content.userId || content.openId || '',
        phone: typeof content.nickName === 'string' ? content.nickName : '',
        nickname: desensitizedPhone(rawDisplay),
        avatarUrl: `${getAvatarBase(env)}/api/image/avatar/${content.userId || ''}`,
      },
      quota: createDefaultQuota(),
    };
  }
  login(value:string){
    setCookie('LID', value,86400);
    setCookie('source', 'claw');
    this.authRequiredDispatched = false;
  }

  logout() {
    this.init();
    openx.logOut();
  }

  requestLogin(reason: OpenxAuthRequiredDetail['reason'], source: string, message?: string) {
    const detail: OpenxAuthRequiredDetail = {
      reason,
      source,
      code: reason === 'session-expired' ? OPENX_AUTH_EXPIRED_CODE : undefined,
      message,
    };

    window.dispatchEvent(new CustomEvent<OpenxAuthRequiredDetail>(OPENX_AUTH_REQUIRED_EVENT, { detail }));
  }

  private requireLoginIfAuthExpired(value: unknown, source: string): boolean {
    if (!hasAuthExpiredCode(value)) {
      return false;
    }
    try {
      openx.logOut();
    } catch (error) {
      console.warn('[OpenX] logout after auth expiry failed:', error);
    }


    if (!this.authRequiredDispatched) {
      this.authRequiredDispatched = true;
      this.requestLogin('session-expired', source, getObjectMessage(value));
    }

    return true;
  }
}

export const openxService = new OpenxService();
