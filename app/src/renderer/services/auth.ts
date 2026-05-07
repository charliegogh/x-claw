import { store } from '../store';
import { setAuthLoading, setLoggedIn, setLoggedOut, updateQuota, setProfileSummary } from '../store/slices/authSlice';
import { clearServerModels, setServerModels } from '../store/slices/modelSlice';
import type { Model } from '../store/slices/modelSlice';
import { electronApi } from './gateway/electronApi';
import { openxService } from './openx';
import { isOpenClawGatewayMode } from './openclawGateway/mode';

type SyncSessionOptions = {
  silent?: boolean;
  includeProfile?: boolean;
};

class AuthService {
  private unsubCallback: (() => void) | null = null;
  private unsubQuotaChanged: (() => void) | null = null;
  private unsubWindowState: (() => void) | null = null;
  private lastRefreshTime = 0;

  async init() {
    this.destroy();
    await this.syncSession({ includeProfile: true });

    if (isOpenClawGatewayMode()) {
      return;
    }

    this.unsubCallback = electronApi.auth.onCallback(async ({ code }) => {
      await this.handleCallback(code);
    });

    this.unsubQuotaChanged = electronApi.auth.onQuotaChanged(() => {
      void this.refreshSession();
    });

    this.unsubWindowState = electronApi.window.onStateChanged((state) => {
      if (!state.isFocused || !store.getState().auth.isLoggedIn) {
        return;
      }

      const now = Date.now();
      if (now - this.lastRefreshTime <= 30_000) {
        return;
      }

      this.lastRefreshTime = now;
      void this.refreshSession();
    });
  }

  async syncSession(options: SyncSessionOptions = {}) {
    const { silent = false, includeProfile = false } = options;

    if (!silent) {
      store.dispatch(setAuthLoading(true));
    }

    if (isOpenClawGatewayMode()) {
      try {
        const profile = await openxService.getUserProfile();
        if (!profile) {
          this.clearSession();
          return false;
        }

        store.dispatch(setLoggedIn(profile));
        store.dispatch(setProfileSummary(null));
        // In web-cowork-direct mode, gateway-backed models are loaded via `models.list`
        // (see OpenClawGatewayCoworkService.refreshGatewayModels). Do not clear them here.
        return true;
      } catch (error) {
        console.warn('[Auth] OpenX session sync failed:', error);
        this.clearSession();
        return false;
      }
    }

    try {
      const result = await electronApi.auth.getUser();
      if (!result.success || !result.user || !result.quota) {
        this.clearSession();
        return false;
      }

      store.dispatch(setLoggedIn({ user: result.user, quota: result.quota }));
      await this.loadServerModels();

      if (includeProfile) {
        await this.fetchProfileSummary();
      }

      return true;
    } catch {
      this.clearSession();
      return false;
    }
  }

  async refreshSession() {
    const isLoggedIn = await this.syncSession({ silent: true, includeProfile: true });
    if (!isLoggedIn) {
      return;
    }

    if (isOpenClawGatewayMode()) {
      return;
    }

    await this.refreshQuota();
  }

  clearSession() {
    store.dispatch(setLoggedOut());
    store.dispatch(clearServerModels());
  }

  async login() {
    if (isOpenClawGatewayMode()) {
      return;
    }
    const loginUrl = await this.fetchLoginUrl();
    await electronApi.auth.login(loginUrl);
  }

  private async fetchLoginUrl(): Promise<string> {
    const { getLoginOvermindUrl } = await import('./endpoints');
    const url = getLoginOvermindUrl();

    try {
      const response = await electronApi.api.fetch({
        url,
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (response.ok && typeof response.data === 'object' && response.data !== null) {
        const value = (response.data as { data?: { value?: unknown } })?.data?.value;
        if (typeof value === 'string' && value.trim()) {
          return value.trim();
        }
      }
    } catch (error) {
      console.error('[Auth] Failed to fetch login URL from overmind:', error);
    }

    return '';
  }

  async handleCallback(code: string) {
    if (isOpenClawGatewayMode()) {
      return;
    }

    try {
      const result = await electronApi.auth.exchange(code);
      if (result.success) {
        await this.syncSession({ silent: true, includeProfile: true });
      }
    } catch (error) {
      console.error('Auth callback failed:', error);
    }
  }

  async logout() {
    if (isOpenClawGatewayMode()) {
      openxService.logout();
      this.clearSession();
      return;
    }

    await electronApi.auth.logout();
    this.clearSession();
  }

  async refreshQuota() {
    if (isOpenClawGatewayMode()) {
      return;
    }

    try {
      const result = await electronApi.auth.getQuota();
      if (result.success && result.quota) {
        store.dispatch(updateQuota(result.quota));
      }
    } catch {
      // ignore
    }
  }

  async fetchProfileSummary() {
    if (isOpenClawGatewayMode()) {
      store.dispatch(setProfileSummary(null));
      return;
    }

    try {
      const result = await electronApi.auth.getProfileSummary();
      if (result.success && result.data) {
        store.dispatch(setProfileSummary(result.data));
      }
    } catch {
      // ignore
    }
  }

  async getAccessToken(): Promise<string | null> {
    if (isOpenClawGatewayMode()) {
      console.log('[Auth] getAccessToken: openxService.getJwt()', openxService.getJwt());
      return openxService.getJwt();
    }

    try {
      return await electronApi.auth.getAccessToken();
    } catch {
      return null;
    }
  }

  destroy() {
    this.unsubCallback?.();
    this.unsubCallback = null;
    this.unsubQuotaChanged?.();
    this.unsubQuotaChanged = null;
    this.unsubWindowState?.();
    this.unsubWindowState = null;
  }

  private async loadServerModels() {
    if (isOpenClawGatewayMode()) {
      return;
    }

    try {
      const modelsResult = await electronApi.auth.getModels();
      if (modelsResult.success && modelsResult.models) {
        const serverModels: Model[] = modelsResult.models.map((model) => ({
          id: model.modelId,
          name: model.modelName,
          provider: model.provider,
          providerKey: model.provider || 'lobsterai-server',
          isServerModel: true,
          serverApiFormat: model.apiFormat,
          supportsImage: model.supportsImage ?? false,
        }));

        store.dispatch(setServerModels(serverModels));
        return;
      }
    } catch {
      // fall through and clear stale server models
    }

    store.dispatch(clearServerModels());
  }
}

export const authService = new AuthService();
