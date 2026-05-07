import { store } from '../store';
import {
  setSessions,
  setCurrentSession,
  addSession,
  updateSessionStatus,
  deleteSession as deleteSessionAction,
  deleteSessions as deleteSessionsAction,
  addMessage,
  updateMessageContent,
  setStreaming,
  setRemoteManaged,
  updateSessionPinned,
  updateSessionTitle,
  enqueuePendingPermission,
  dequeuePendingPermission,
  clearPendingPermissions,
  setConfig,
  clearCurrentSession,
} from '../store/slices/coworkSlice';
import { setSelectedModel, setServerModels, type Model } from '../store/slices/modelSlice';
import type {
  CoworkSession,
  CoworkSessionSummary,
  CoworkConfigUpdate,
  CoworkApiConfig,
  CoworkMessage,
  CoworkSessionStatus,
  CoworkUserMemoryEntry,
  CoworkMemoryStats,
  CoworkPermissionResult,
  OpenClawEnginePhase,
  OpenClawEngineStatus,
  CoworkStartOptions,
  CoworkContinueOptions,
} from '../types/cowork';
import { i18nService } from './i18n';
import { classifyErrorKey } from '../../common/coworkErrorClassify';
import { electronApi } from './gateway/electronApi';
import { isOpenClawGatewayMode } from './openclawGateway/mode';
import { loadGatewaySettings } from './gateway/gatewaySettings';
import { BrowserGatewayClient, type GatewayEventFrame } from './openclawGateway/browserGatewayClient';
import { CoworkGatewayBridge } from './openclawGateway/coworkGatewayBridge';
import { buildManagedSessionKey, parseManagedSessionKey } from './openclawGateway/sessionKey';
import { GATEWAY_CLIENT_CAPS, GATEWAY_CLIENT_MODES } from './openclawGateway/protocolConstants';
import { DEFAULT_COWORK_WORKSPACE, normalizeWorkingDirectory } from '../utils/coworkWorkspace';
import coworkMessageFormatter from './coworkMessageFormatter';
import { ProviderRegistry } from '@shared/providers/constants';
// import { sanitizeHistoryText } from './openclawGateway/visibleText';

const MAX_GATEWAY_RECONNECT_ATTEMPTS = 3;
const GATEWAY_READY_TIMEOUT_MS = 20_000;
const MODEL_STORAGE_KEY = 'web_cowork_selected_model';
const GATEWAY_LABEL_MAX_LENGTH = 50;
const GATEWAY_LABEL_UNIQUE_SEPARATOR = '\u200B';

const stripGatewayUniqueLabelSuffix = (label: string): string => {
  return label.split(GATEWAY_LABEL_UNIQUE_SEPARATOR)[0]?.trim() || label.trim();
};

const buildGatewayUniqueLabel = (label: string, uniqueId: string): string => {
  const suffixSource = uniqueId.trim() || `${Date.now()}`;
  const suffix = `${GATEWAY_LABEL_UNIQUE_SEPARATOR}${suffixSource.slice(-8)}`;
  const baseMaxLength = Math.max(1, GATEWAY_LABEL_MAX_LENGTH - suffix.length);
  const base = label.trim().slice(0, baseMaxLength) || 'New Session';
  return `${base}${suffix}`;
};

/** Build an OpenClaw model ref string (e.g. "yxai/model-id") from a Model object. */
function buildModelRef(model: Model): string | null {
  const id = (model.id ?? '').trim();
  if (!id) return null;
  if (model.isServerModel) {
    // Server models: use the original provider alias from the gateway (stored in model.provider).
    const provider = (model.provider ?? '').trim();
    if (!provider) return null;
    return `${provider}/${id}`;
  }
  const providerKey = (model.providerKey ?? '').trim();
  if (!providerKey) return null;
  return `${ProviderRegistry.getOpenClawProviderId(providerKey)}/${id}`;
}

const classifyError = (error: string): string => {
  const key = classifyErrorKey(error);
  return key ? i18nService.t(key) : error;
};

const buildGatewayPrompt = (systemPrompt: string | undefined, userPrompt: string): string => {
  const instructions = systemPrompt?.trim();
  if (!instructions) return userPrompt;

  return [
    '<system_instructions>',
    instructions,
    '</system_instructions>',
    '',
    '<user_request>',
    userPrompt,
    '</user_request>',
  ].join('\n');
};

const isGatewayOriginDeniedError = (reason: string): boolean => {
  return /origin\s+not\s+allowed|gateway\.controlUi\.allowedOrigins/i.test(reason);
};

const buildGatewayOriginDeniedMessage = (): string => {
  const origin = typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : '当前页面域名';

  return `当前云端页面来源未被本地 OpenClaw 网关允许。请在本地 OpenClaw 配置 gateway.controlUi.allowedOrigins 中加入 ${origin}，然后重启网关。`;
};

class ElectronCoworkService {
  private streamListenerCleanups: Array<() => void> = [];
  private initialized = false;
  private openClawStatus: OpenClawEngineStatus | null = null;
  private openClawStatusListeners = new Set<(status: OpenClawEngineStatus) => void>();
  private openClawEngineListenerAttached = false;
  private latestLoadSessionsRequestId = 0;
  private latestLoadSessionRequestId = 0;

  async init(): Promise<void> {
    if (this.initialized) return;

    // Load initial config
    await this.loadConfig();


    await this.loadSessions();

    // Set up stream listeners
    this.setupStreamListeners();
    this.setupOpenClawEngineListeners();

    // Load OpenClaw status
    await this.loadOpenClawEngineStatus();

    this.initialized = true;
  }

  // Web-cowork-direct only (Gateway). Electron mode does not support patching session model via WS.
  async patchSessionModel(_sessionKey: string, _modelRef: string): Promise<boolean> {
    return false;
  }

  async requestGateway<T = unknown>(_method: string, _params: unknown): Promise<T> {
    throw new Error('Gateway request is not available in Electron mode.');
  }

  private setupStreamListeners(): void {
    const cowork = electronApi.cowork;
    if (!cowork) return;

    // Clean up any existing listeners
    this.cleanupListeners();

    // Message listener - also check if session exists (for IM-created sessions)
    const messageCleanup = cowork.onStreamMessage(async ({ sessionId, message }) => {
      // Debug: log user messages to check if imageAttachments are preserved
      if (message.type === 'user') {
        const meta = message.metadata as Record<string, unknown> | undefined;
        console.log('[CoworkService] onStreamMessage received user message', {
          sessionId,
          messageId: message.id,
          hasMetadata: !!meta,
          metadataKeys: meta ? Object.keys(meta) : [],
          hasImageAttachments: !!(meta?.imageAttachments),
          imageAttachmentsCount: Array.isArray(meta?.imageAttachments) ? (meta.imageAttachments as unknown[]).length : 0,
        });
      }
      // Check if session exists in current list
      const state = store.getState().cowork;
      const sessionExists = state.sessions.some(s => s.id === sessionId);

      console.log('[CoworkService] onStreamMessage: sessionId=', sessionId, 'type=', message.type, 'sessionExists=', sessionExists, 'totalSessions=', state.sessions.length);
      if (!sessionExists) {
        // Session was created by IM or another source, refresh the session list
        console.log('[CoworkService] onStreamMessage: session NOT found in Redux, calling loadSessions...');
        await this.loadSessions();
        const newState = store.getState().cowork;
        const nowExists = newState.sessions.some(s => s.id === sessionId);
        console.log('[CoworkService] onStreamMessage: after loadSessions, sessionExists=', nowExists, 'totalSessions=', newState.sessions.length);
      }

      // A new user turn means this session is actively running again
      // (especially important for IM-triggered turns that do not call continueSession from renderer).
      if (message.type === 'user') {
        store.dispatch(updateSessionStatus({ sessionId, status: 'running' }));
      }

      // Do not force status back to "running" on arbitrary messages.
      // Late stream chunks can arrive after an error/complete event.
      store.dispatch(addMessage({ sessionId, message }));
    });
    this.streamListenerCleanups.push(messageCleanup);

    // Message update listener (for streaming content updates)
    const messageUpdateCleanup = cowork.onStreamMessageUpdate(({ sessionId, messageId, content }) => {
      store.dispatch(updateMessageContent({ sessionId, messageId, content }));
    });
    this.streamListenerCleanups.push(messageUpdateCleanup);

    // Permission request listener
    const permissionCleanup = cowork.onStreamPermission(({ sessionId, request }) => {
      store.dispatch(enqueuePendingPermission({
        sessionId,
        toolName: request.toolName,
        toolInput: request.toolInput,
        requestId: request.requestId,
        toolUseId: request.toolUseId ?? null,
      }));
    });
    this.streamListenerCleanups.push(permissionCleanup);

    // Permission dismiss listener (timeout or server-side resolution)
    const permissionDismissCleanup = cowork.onStreamPermissionDismiss(({ requestId }) => {
      store.dispatch(dequeuePendingPermission({ requestId }));
    });
    this.streamListenerCleanups.push(permissionDismissCleanup);

    // Complete listener
    const completeCleanup = cowork.onStreamComplete(({ sessionId }) => {
      store.dispatch(updateSessionStatus({ sessionId, status: 'completed' }));
    });
    this.streamListenerCleanups.push(completeCleanup);

    // Error listener
    const errorCleanup = cowork.onStreamError(({ sessionId, error }) => {
      store.dispatch(updateSessionStatus({ sessionId, status: 'error' }));
      // Surface the error as a visible message so the user knows what happened.
      if (error) {
        store.dispatch(addMessage({
          sessionId,
          message: {
            id: `error-${Date.now()}`,
            type: 'system',
            content: classifyError(error),
            timestamp: Date.now(),
          },
        }));
      }
    });
    this.streamListenerCleanups.push(errorCleanup);

    // Sessions changed listener (new channel sessions discovered by polling)
    const sessionsChangedCleanup = cowork.onSessionsChanged(() => {
      const beforeState = store.getState().cowork;
      console.log('[CoworkService] onSessionsChanged: received IPC event, before sessions:', beforeState.sessions.length, 'sessionIds:', beforeState.sessions.map(s => s.id).slice(0, 5));
      void this.loadSessions().then(() => {
        const state = store.getState().cowork;
        console.log('[CoworkService] onSessionsChanged: loadSessions complete, total sessions:', state.sessions.length, 'sessionIds:', state.sessions.map(s => s.id).slice(0, 5));
      }).catch((err) => {
        console.error('[CoworkService] onSessionsChanged: loadSessions FAILED:', err);
      });
    });
    this.streamListenerCleanups.push(sessionsChangedCleanup);
  }

  private setupOpenClawEngineListeners(): void {
    if (this.openClawEngineListenerAttached) return;
    const engineApi = electronApi.openclaw?.engine;
    if (!engineApi?.onProgress) return;

    const statusCleanup = engineApi.onProgress((status) => {
      this.notifyOpenClawStatus(status);
    });
    this.streamListenerCleanups.push(statusCleanup);
    this.openClawEngineListenerAttached = true;
  }

  private notifyOpenClawStatus(status: OpenClawEngineStatus): void {
    this.openClawStatus = status;
    this.openClawStatusListeners.forEach((listener) => {
      listener(status);
    });
  }

  private cleanupListeners(): void {
    this.streamListenerCleanups.forEach(cleanup => cleanup());
    this.streamListenerCleanups = [];
    this.openClawEngineListenerAttached = false;
  }

  async loadSessions(agentId?: string): Promise<void> {
    const requestId = ++this.latestLoadSessionsRequestId;
    const result = await electronApi.cowork.listSessions(agentId);
    if (result?.success && result.sessions) {
      // High-frequency IM traffic can trigger overlapping list refreshes.
      // Ignore stale responses so an older snapshot does not hide newer sessions.
      if (requestId !== this.latestLoadSessionsRequestId) {
        return;
      }
      store.dispatch(setSessions(result.sessions));
    }
  }

  async loadConfig(): Promise<void> {
    const result = await electronApi.cowork.getConfig();
    if (result?.success && result.config) {
      store.dispatch(setConfig({
        ...result.config,
        workingDirectory: normalizeWorkingDirectory(result.config.workingDirectory),
      }));
    }
  }

  async loadOpenClawEngineStatus(): Promise<OpenClawEngineStatus | null> {
    this.setupOpenClawEngineListeners();
    const engineApi = electronApi.openclaw?.engine;
    if (!engineApi?.getStatus) {
      return null;
    }
    const result = await engineApi.getStatus();
    if (result?.success && result.status) {
      this.notifyOpenClawStatus(result.status);
      return result.status;
    }
    return this.openClawStatus;
  }

  async startSession(options: CoworkStartOptions): Promise<{ session: CoworkSession | null; error?: string }> {
    const cowork = electronApi.cowork;
    if (!cowork) {
      console.error('Cowork API not available');
      return { session: null, error: 'Cowork API not available' };
    }

    store.dispatch(setStreaming(true));

    const result = await cowork.startSession(options);
    console.log("startSession=result",result)
    if (result.success && result.session) {
      store.dispatch(addSession(result.session));
      if (result.session.status !== 'running') {
        store.dispatch(setStreaming(false));
      }
      return { session: result.session };
    }

    if (result.engineStatus) {
      this.notifyOpenClawStatus(result.engineStatus);
    }

    // Show a user-visible error when session start fails
    if (result.error) {
      const errorContent = result.code === 'ENGINE_NOT_READY'
        ? i18nService.t('coworkErrorEngineNotReady')
        : classifyError(result.error);
      window.dispatchEvent(new CustomEvent('app:showToast', { detail: errorContent }));
    }

    store.dispatch(setStreaming(false));
    console.error('Failed to start session:', result.error);
    return { session: null, error: result.error };
  }

  async continueSession(options: CoworkContinueOptions): Promise<boolean> {
    const cowork = electronApi.cowork;
    if (!cowork) {
      console.error('Cowork API not available');
      return false;
    }

    store.dispatch(setStreaming(true));
    store.dispatch(updateSessionStatus({ sessionId: options.sessionId, status: 'running' }));

    const result = await cowork.continueSession({
      sessionId: options.sessionId,
      prompt: options.prompt,
      systemPrompt: options.systemPrompt,
      activeSkillIds: options.activeSkillIds,
      imageAttachments: options.imageAttachments,
    });
    if (!result.success) {
      store.dispatch(setStreaming(false));
      if (result.engineStatus) {
        this.notifyOpenClawStatus(result.engineStatus);
      }
      if (result.code !== 'ENGINE_NOT_READY') {
        store.dispatch(updateSessionStatus({ sessionId: options.sessionId, status: 'error' }));
        if (result.error) {
          store.dispatch(addMessage({
            sessionId: options.sessionId,
            message: {
              id: `error-${Date.now()}`,
              type: 'system',
              content: i18nService.t('coworkErrorSessionContinueFailed').replace('{error}', result.error),
              timestamp: Date.now(),
            },
          }));
        }
      }
      // Show a user-visible error message in the session
      if (result.error) {
        const errorContent = result.code === 'ENGINE_NOT_READY'
          ? i18nService.t('coworkErrorEngineNotReady')
          : classifyError(result.error);
        store.dispatch(addMessage({
          sessionId: options.sessionId,
          message: {
            id: `error-${Date.now()}`,
            type: 'system',
            content: errorContent,
            timestamp: Date.now(),
          },
        }));
      }
      console.error('Failed to continue session:', result.error);
      return false;
    }

    return true;
  }

  async stopSession(sessionId: string): Promise<boolean> {
    const cowork = electronApi.cowork;
    if (!cowork) return false;

    const result = await cowork.stopSession(sessionId);
    if (result.success) {
      store.dispatch(setStreaming(false));
      store.dispatch(updateSessionStatus({ sessionId, status: 'idle' }));
      return true;
    }

    console.error('Failed to stop session:', result.error);
    return false;
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    const cowork = electronApi.cowork;
    if (!cowork) return false;

    const result = await cowork.deleteSession(sessionId);
    if (result.success) {
      store.dispatch(deleteSessionAction(sessionId));
      return true;
    }

    console.error('Failed to delete session:', result.error);
    return false;
  }

  async deleteSessions(sessionIds: string[]): Promise<boolean> {
    const cowork = electronApi.cowork;
    if (!cowork) return false;

    const result = await cowork.deleteSessions(sessionIds);
    if (result.success) {
      store.dispatch(deleteSessionsAction(sessionIds));
      return true;
    }

    console.error('Failed to batch delete sessions:', result.error);
    return false;
  }

  async setSessionPinned(sessionId: string, pinned: boolean): Promise<boolean> {
    const cowork = electronApi.cowork;
    if (!cowork?.setSessionPinned) return false;

    const result = await cowork.setSessionPinned({ sessionId, pinned });
    if (result.success) {
      store.dispatch(updateSessionPinned({ sessionId, pinned }));
      return true;
    }

    console.error('Failed to update session pin:', result.error);
    return false;
  }

  async renameSession(sessionId: string, title: string): Promise<boolean> {
    const cowork = electronApi.cowork;
    if (!cowork?.renameSession) return false;

    const normalizedTitle = title.trim();
    if (!normalizedTitle) return false;

    const result = await cowork.renameSession({ sessionId, title: normalizedTitle });
    if (result.success) {
      store.dispatch(updateSessionTitle({ sessionId, title: normalizedTitle }));
      return true;
    }

    console.error('Failed to rename session:', result.error);
    return false;
  }

  async exportSessionResultImage(options: {
    rect: { x: number; y: number; width: number; height: number };
    defaultFileName?: string;
  }): Promise<{ success: boolean; canceled?: boolean; path?: string; error?: string }> {
    const cowork = electronApi.cowork;
    if (!cowork?.exportResultImage) {
      return { success: false, error: 'Cowork export API not available' };
    }

    try {
      const result = await cowork.exportResultImage(options);
      return result ?? { success: false, error: 'Failed to export session image' };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to export session image',
      };
    }
  }

  async captureSessionImageChunk(options: {
    rect: { x: number; y: number; width: number; height: number };
  }): Promise<{ success: boolean; width?: number; height?: number; pngBase64?: string; error?: string }> {
    const cowork = electronApi.cowork;
    if (!cowork?.captureImageChunk) {
      return { success: false, error: 'Cowork capture API not available' };
    }

    try {
      const result = await cowork.captureImageChunk(options);
      return result ?? { success: false, error: 'Failed to capture session image chunk' };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to capture session image chunk',
      };
    }
  }

  async saveSessionResultImage(options: {
    pngBase64: string;
    defaultFileName?: string;
  }): Promise<{ success: boolean; canceled?: boolean; path?: string; error?: string }> {
    const cowork = electronApi.cowork;
    if (!cowork?.saveResultImage) {
      return { success: false, error: 'Cowork save image API not available' };
    }

    try {
      const result = await cowork.saveResultImage(options);
      return result ?? { success: false, error: 'Failed to save session image' };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to save session image',
      };
    }
  }

  async loadSession(sessionId: string): Promise<CoworkSession | null> {

    console.log('[CoworkService] loadSession called======', sessionId);
    const cowork = electronApi.cowork;
    if (!cowork) return null;
    const requestId = ++this.latestLoadSessionRequestId;

    const result = await cowork.getSession(sessionId);
    if (result.success && result.session) {
      // Keep only the latest session load result to avoid stale async overwrites.
      if (requestId !== this.latestLoadSessionRequestId) {
        return result.session;
      }
      store.dispatch(setCurrentSession(result.session));
      store.dispatch(setStreaming(result.session.status === 'running'));

      const imResult = await cowork.remoteManaged(sessionId);
      console.log( '[CoworkService] loadSession called==3====', imResult);
      if (requestId === this.latestLoadSessionRequestId) {
        store.dispatch(setRemoteManaged(imResult?.remoteManaged ?? false));
      }

      return result.session;
    }

    console.error('Failed to load session:', result.error);
    return null;
  }

  async respondToPermission(requestId: string, result: CoworkPermissionResult): Promise<boolean> {
    const cowork = electronApi.cowork;
    if (!cowork) return false;

    const response = await cowork.respondToPermission({ requestId, result });
    if (response.success) {
      store.dispatch(dequeuePendingPermission({ requestId }));
      return true;
    }

    console.error('Failed to respond to permission:', response.error);
    return false;
  }

  async updateConfig(config: CoworkConfigUpdate): Promise<boolean> {
    const cowork = electronApi.cowork;
    if (!cowork) return false;

    const currentConfig = store.getState().cowork.config;
    const normalizedConfig = config.workingDirectory === undefined
      ? config
      : {
        ...config,
        workingDirectory: normalizeWorkingDirectory(config.workingDirectory),
      };
    const engineChanged = config.agentEngine !== undefined
      && config.agentEngine !== currentConfig.agentEngine;
    const result = await cowork.setConfig(normalizedConfig);
    if (result.success) {
      store.dispatch(setConfig({ ...currentConfig, ...normalizedConfig }));
      if (engineChanged) {
        store.dispatch(clearPendingPermissions());
        store.dispatch(setStreaming(false));
      }
      return true;
    }

    console.error('Failed to update config:', result.error);
    return false;
  }

  async getApiConfig(): Promise<CoworkApiConfig | null> {
    if (!electronApi.getApiConfig) {
      return null;
    }
    return electronApi.getApiConfig();
  }

  async checkApiConfig(options?: { probeModel?: boolean }): Promise<{ hasConfig: boolean; config: CoworkApiConfig | null; error?: string } | null> {
    if (!electronApi.checkApiConfig) {
      return null;
    }
    return electronApi.checkApiConfig(options);
  }

  async saveApiConfig(config: CoworkApiConfig): Promise<{ success: boolean; error?: string } | null> {
    if (!electronApi.saveApiConfig) {
      return null;
    }
    return electronApi.saveApiConfig(config);
  }

  async listMemoryEntries(input: {
    query?: string;
    limit?: number;
    offset?: number;
  }): Promise<CoworkUserMemoryEntry[]> {
    const api = electronApi.cowork.listMemoryEntries;
    if (!api) return [];
    const result = await api(input);
    if (!result?.success || !result.entries) return [];
    return result.entries;
  }

  async createMemoryEntry(input: {
    text: string;
  }): Promise<CoworkUserMemoryEntry | null> {
    const api = electronApi.cowork.createMemoryEntry;
    if (!api) return null;
    const result = await api(input);
    if (!result?.success || !result.entry) return null;
    return result.entry;
  }

  async updateMemoryEntry(input: {
    id: string;
    text: string;
  }): Promise<CoworkUserMemoryEntry | null> {
    const api = electronApi.cowork.updateMemoryEntry;
    if (!api) return null;
    const result = await api(input);
    if (!result?.success || !result.entry) return null;
    return result.entry;
  }

  async deleteMemoryEntry(input: { id: string }): Promise<boolean> {
    const api = electronApi.cowork.deleteMemoryEntry;
    if (!api) return false;
    const result = await api(input);
    return Boolean(result?.success);
  }

  async getMemoryStats(): Promise<CoworkMemoryStats | null> {
    const api = electronApi.cowork.getMemoryStats;
    if (!api) return null;
    const result = await api();
    if (!result?.success || !result.stats) return null;
    return result.stats;
  }

  async readBootstrapFile(filename: string): Promise<string> {
    const api = electronApi.cowork.readBootstrapFile;
    if (!api) return '';
    const result = await api(filename);
    if (!result?.success) {
      console.warn(`[CoworkService] readBootstrapFile: failed to read ${filename}`, result?.error);
      return '';
    }
    return result.content || '';
  }

  async writeBootstrapFile(filename: string, content: string): Promise<boolean> {
    const api = electronApi.cowork.writeBootstrapFile;
    if (!api) return false;
    const result = await api(filename, content);
    return Boolean(result?.success);
  }

  onOpenClawEngineStatus(callback: (status: OpenClawEngineStatus) => void): () => void {
    this.setupOpenClawEngineListeners();
    this.openClawStatusListeners.add(callback);
    if (this.openClawStatus) {
      callback(this.openClawStatus);
    }
    return () => {
      this.openClawStatusListeners.delete(callback);
    };
  }

  async getOpenClawEngineStatus(): Promise<OpenClawEngineStatus | null> {
    return this.loadOpenClawEngineStatus();
  }

  async installOpenClawEngine(): Promise<OpenClawEngineStatus | null> {
    const engineApi = electronApi.openclaw?.engine;
    if (!engineApi?.install) {
      return null;
    }
    const result = await engineApi.install();
    if (result?.status) {
      this.notifyOpenClawStatus(result.status);
      return result.status;
    }
    return this.openClawStatus;
  }

  async retryOpenClawInstall(): Promise<OpenClawEngineStatus | null> {
    const engineApi = electronApi.openclaw?.engine;
    if (!engineApi?.retryInstall) {
      return null;
    }
    const result = await engineApi.retryInstall();
    if (result?.status) {
      this.notifyOpenClawStatus(result.status);
      return result.status;
    }
    return this.openClawStatus;
  }

  async restartOpenClawGateway(): Promise<OpenClawEngineStatus | null> {
    const engineApi = electronApi.openclaw?.engine;
    if (!engineApi?.restartGateway) {
      return null;
    }
    const result = await engineApi.restartGateway();
    if (result?.status) {
      this.notifyOpenClawStatus(result.status);
      return result.status;
    }
    return this.openClawStatus;
  }

  async generateSessionTitle(prompt: string | null): Promise<string | null> {
    if (!electronApi.generateSessionTitle) {
      return null;
    }
    return electronApi.generateSessionTitle(prompt);
  }

  async getRecentCwds(limit?: number): Promise<string[]> {
    if (!electronApi.getRecentCwds) {
      return [];
    }
    return electronApi.getRecentCwds(limit);
  }

  clearSession(): void {
    store.dispatch(clearCurrentSession());
  }

  destroy(): void {
    this.cleanupListeners();
    this.openClawStatusListeners.clear();
    this.initialized = false;
  }
}

// =========================
// OpenClaw gateway (browser) implementation
// =========================

const STORAGE_SESSIONS = 'openclaw-control-ui:sessions-blob';
const STORAGE_COWORK_CONFIG = 'openclaw-control-ui:cowork-config';

/** Read full session blob from localStorage (for merge on Gateway refresh). */
function readSessionsFromStorageBlob(): CoworkSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_SESSIONS);
    if (!raw) return [];
    const arr = JSON.parse(raw) as CoworkSession[];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/** Map Gateway sessions.list `status` string to CoworkSessionStatus. done/completed → done (UI: 已完成). */
function normalizeGatewayListStatus(raw: unknown): CoworkSessionStatus {
  if (typeof raw !== 'string') return 'idle';
  const g = raw.trim().toLowerCase();
  if (g === 'done' || g === 'completed') return 'done';
  if (g === 'running') return 'running';
  if (g === 'failed' || g === 'failure') return 'failed';
  if (g === 'killed' || g === 'aborted') return 'killed';
  if (g === 'timeout' || g === 'timedout') return 'timeout';
  if (g === 'error') return 'error';
  if (g === 'idle' || g === 'stopped') return 'idle';
  const allowed: CoworkSessionStatus[] = [
    'idle', 'running', 'completed', 'done', 'failed', 'killed', 'timeout', 'error',
  ];
  if (allowed.includes(g as CoworkSessionStatus)) return g as CoworkSessionStatus;
  return 'idle';
}

function buildKilledKeySet(
  fromRedux: { id: string; status: CoworkSessionStatus; sessionKey?: string }[],
  fromStored: CoworkSession[],
): Set<string> {
  const out = new Set<string>();
  const addIfKilled = (id: string | undefined, key: string | undefined, status: CoworkSessionStatus) => {
    if (status !== 'killed') return;
    if (id) out.add(id);
    if (key) {
      out.add(key);
      const tail = key.split(':').pop();
      if (tail) out.add(tail);
    }
  };
  for (const s of fromRedux) {
    addIfKilled(s.id, s.sessionKey, s.status);
  }
  for (const s of fromStored) {
    addIfKilled(s.id, s.sessionKey, s.status);
  }
  return out;
}

function isKilledInLookup(killedKeys: Set<string>, gatewaySessionId: string, gatewayKey: string): boolean {
  if (gatewaySessionId && killedKeys.has(gatewaySessionId)) return true;
  if (gatewayKey && killedKeys.has(gatewayKey)) return true;
  const tail = gatewayKey.split(':').pop();
  if (tail && killedKeys.has(tail)) return true;
  return false;
}

type OpenClawCoworkConfig = {
  workingDirectory?: string;
  systemPrompt?: string;
  executionMode?: 'local' | 'remote';
  agentEngine?: string;
};

class OpenClawGatewayCoworkService {
  private client: BrowserGatewayClient | null = null;
  private bridge: CoworkGatewayBridge | null = null;
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private connectPromise: Promise<void> | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempts = 0;
  private gatewayConnected = false;
  private gatewayPhase: OpenClawEnginePhase = 'starting';
  private gatewayStatusMessage = '\u6b63\u5728\u8fde\u63a5 OpenClaw \u7f51\u5173...';
  private gatewayProgressPercent = 8;
  private gatewayProgressTimer: number | null = null;
  private statusListeners = new Set<(s: OpenClawEngineStatus) => void>();
  private persistTimers = new Map<string, number>();

  private readSavedModelRef(): string | null {
    try {
      const raw = localStorage.getItem(MODEL_STORAGE_KEY);
      return raw && raw.trim() ? raw.trim() : null;
    } catch {
      return null;
    }
  }

  private buildGatewayModelsFromListResult(result: unknown): Model[] {
    const models = (result as any)?.models;
    if (!Array.isArray(models)) return [];
    const seen = new Set<string>();
    return models
      .map((m: any) => {
        const id = typeof m?.id === 'string' ? m.id.trim() : '';
        const name = typeof m?.name === 'string' ? m.name.trim() : id;
        const provider = typeof m?.provider === 'string' ? m.provider.trim() : '';
        if (!id || !provider) return null;
        // Use the actual gateway provider for both identity key and providerKey
        const key = `${provider}::${id}`;
        if (seen.has(key)) return null;
        seen.add(key);
        const supportsImage = typeof m?.supportsImage === 'boolean' ? m.supportsImage : undefined;
        return {
          id,
          name,
          providerKey: provider,
          provider,
          isServerModel: true,
          ...(supportsImage !== undefined ? { supportsImage } : {}),
        } satisfies Model;
      })
      .filter(Boolean) as Model[];
  }

  private async refreshGatewayModels(): Promise<void> {
    if (!this.client || !this.gatewayConnected) return;
    try {
      const result = await this.client.request('models.list', {});
      console.log('所有的模型:', result);
      const nextModels = this.buildGatewayModelsFromListResult(result);
      if (nextModels.length === 0) {
        return;
      }
      store.dispatch(setServerModels(nextModels));

      // 优先从 agents.list 获取默认 Agent 的模型配置
      let defaultModelRef: string | null = null;
      try {
        const agentsResult = await this.client.request('agents.list', {});
        console.log("agentsResult：：：", agentsResult);
        if (agentsResult) {
          // agents.list 返回格式可能是数组或 { defaultId, agents } 对象
          type AgentEntry = {
            id: string;
            model?: string | { primary?: string };
          };
          let agentsList: AgentEntry[] = [];
          let defaultAgentId = 'main';

          if (Array.isArray(agentsResult)) {
            // 直接返回数组格式: [{ id, workspace, model: { primary } }, ...]
            agentsList = agentsResult as AgentEntry[];
          } else if (typeof agentsResult === 'object') {
            // 对象格式: { defaultId, agents: [...] }
            const agentsPayload = agentsResult as {
              defaultId?: string;
              agents?: AgentEntry[];
            };
            agentsList = agentsPayload.agents ?? [];
            defaultAgentId = agentsPayload.defaultId || 'main';
          }

          // 查找默认 Agent（优先 main，其次第一个）
          const defaultAgent = agentsList.find(a => a.id === defaultAgentId) ?? agentsList[0];
          if (defaultAgent?.model) {
            defaultModelRef = typeof defaultAgent.model === 'string'
              ? defaultAgent.model.trim()
              : defaultAgent.model.primary?.trim() || null;
          }
        }
      } catch (err) {
        console.warn('[OpenClawGatewayCoworkService] agents.list failed:', err);
      }

      // 如果没有从 agents.list 获取到默认模型，回退到本地保存的模型
      const savedRef = defaultModelRef || this.readSavedModelRef();
      let found: Model | undefined;

      if (savedRef) {
        const slashIdx = savedRef.indexOf('/');
        if (slashIdx >= 1) {
          const savedProvider = savedRef.slice(0, slashIdx);
          const savedId = savedRef.slice(slashIdx + 1);
          if (savedProvider && savedId) {
            // Match against model.provider (the gateway alias, e.g. "yxai").
            found = nextModels.find(
              (m) => (m.provider ?? '') === savedProvider && m.id === savedId,
            );
          }
        }
      }

      // 如果没有找到匹配的模型，选中列表中的第一个模型作为默认
      if (!found && nextModels.length > 0) {
        found = nextModels[0];
        console.log('[OpenClawGatewayCoworkService] No matching default model found, using first model:', found);
      }

      if (found) {
        store.dispatch(setSelectedModel(found));
      }
    } catch (err) {
      console.warn('[OpenClawGatewayCoworkService] models.list failed:', err);
    }
  }

  async patchSessionModel(sessionKey: string, modelRef: string): Promise<boolean> {
    if (!this.client || !this.gatewayConnected) return false;
    const key = sessionKey?.trim();
    const ref = modelRef?.trim();
    if (!key || !ref) return false;
    try {
      await this.client.request('sessions.patch', { key, model: ref });
      return true;
    } catch (err) {
      console.warn(`[OpenClawGatewayCoworkService] sessions.patch(model) failed for key=${key}:`, err);
      return false;
    }
  }

  async requestGateway<T = unknown>(method: string, params: unknown): Promise<T> {
    if (!this.client || !this.gatewayConnected) {
      throw new Error('Gateway client not ready');
    }
    return this.client.request<T>(method, params as any);
  }

  // private sanitizeMessageForUi(message: CoworkMessage): CoworkMessage {
  //   if (message.type === 'assistant' || message.type === 'system') {
  //     const cleaned = sanitizeHistoryText(message.content, 'off');
  //     return cleaned === message.content ? message : { ...message, content: cleaned };
  //   }
  //   return message;
  // }

  // private sanitizeSessionForUi(session: CoworkSession): CoworkSession {
  //   const nextMessages = session.messages?.map((m) => this.sanitizeMessageForUi(m)) ?? [];
  //   // map() always allocates; still fine for safety, but keep referential equality when no change.
  //   const changed = session.messages?.some((m, i) => nextMessages[i] !== m) ?? false;
  //   return changed ? { ...session, messages: nextMessages } : session;
  // }

  private readStoredSessions(): CoworkSession[] {
    try {
      const raw = localStorage.getItem(STORAGE_SESSIONS);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as CoworkSession[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeStoredSessions(sessions: CoworkSession[]): void {
    try {
      localStorage.setItem(STORAGE_SESSIONS, JSON.stringify(sessions));
    } catch {
      // ignore
    }
  }

  private stopGatewayProgress(finalPercent?: number): void {
    if (this.gatewayProgressTimer !== null) {
      window.clearInterval(this.gatewayProgressTimer);
      this.gatewayProgressTimer = null;
    }
    if (typeof finalPercent === 'number') {
      this.gatewayProgressPercent = Math.max(0, Math.min(100, finalPercent));
    }
  }

  private startGatewayProgress(): void {
    this.stopGatewayProgress();
    this.gatewayProgressPercent = Math.max(8, this.gatewayProgressPercent || 8);
    this.gatewayProgressTimer = window.setInterval(() => {
      this.gatewayProgressPercent = Math.min(92, this.gatewayProgressPercent + 6);
      this.notifyStatus();
      if (this.gatewayProgressPercent >= 92) {
        this.stopGatewayProgress();
      }
    }, 260);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(reason?: string): void {
    if (this.reconnectTimer !== null || this.gatewayConnected) {
      return;
    }

    if (this.reconnectAttempts >= MAX_GATEWAY_RECONNECT_ATTEMPTS) {
      this.stopGatewayProgress();
      this.setGatewayStatus(
        'error',
        reason || '\u7f51\u5173\u5728\u591a\u6b21\u81ea\u52a8\u91cd\u8bd5\u540e\u4ecd\u672a\u8fde\u63a5\u6210\u529f\uff0c\u8bf7\u7a0d\u540e\u518d\u8bd5\u6216\u624b\u52a8\u91cd\u8fde\u3002',
      );
      return;
    }

    this.reconnectAttempts += 1;
    const delayMs = Math.min(1500 + Math.max(0, this.reconnectAttempts - 1) * 1000, 5000);
    const progressPercent = Math.min(92, 18 + this.reconnectAttempts * 8);
    const message = this.reconnectAttempts <= 1
      ? '\u6b63\u5728\u8fde\u63a5 OpenClaw \u7f51\u5173...'
      : `\u7f51\u5173\u542f\u52a8\u8f83\u6162\uff0c\u6b63\u5728\u81ea\u52a8\u91cd\u8bd5\u8fde\u63a5\uff08\u7b2c ${this.reconnectAttempts} \u6b21\uff09...`;

    this.setGatewayStatus('starting', reason ? `${message}` : message, progressPercent);
    this.startGatewayProgress();
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectGateway();
    }, delayMs);
  }

  private async waitForGatewayReady(timeoutMs = GATEWAY_READY_TIMEOUT_MS): Promise<boolean> {
    if (this.gatewayConnected) {
      return true;
    }

    await this.connectGateway();
    if (this.gatewayConnected) {
      return true;
    }

    return await new Promise<boolean>((resolve) => {
      const timeout = window.setTimeout(() => {
        unsubscribe();
        resolve(this.gatewayConnected);
      }, timeoutMs);

      const unsubscribe = this.onOpenClawEngineStatus((status) => {
        if (status.phase === 'running') {
          window.clearTimeout(timeout);
          unsubscribe();
          resolve(true);
        }
      });
    });
  }

  private setGatewayStatus(
    phase: OpenClawEnginePhase,
    message: string,
    progressPercent?: number,
  ): void {
    this.gatewayPhase = phase;
    this.gatewayStatusMessage = message;
    if (typeof progressPercent === 'number') {
      this.gatewayProgressPercent = Math.max(0, Math.min(100, progressPercent));
    } else if (phase !== 'starting') {
      this.gatewayProgressPercent = 0;
    }
    this.notifyStatus();
  }

  private mutateStoredSession(sessionId: string, mutate: (session: CoworkSession) => CoworkSession): void {
    const sessions = this.readStoredSessions();
    const next = sessions.map((session) => (session.id === sessionId ? mutate(session) : session));
    this.writeStoredSessions(next);
  }

  private appendStoredMessage(sessionId: string, message: CoworkMessage): void {
    this.mutateStoredSession(sessionId, (session) => {
      if (session.messages.some((item) => item.id === message.id)) {
        return session;
      }
      return {
        ...session,
        messages: [...session.messages, message],
        updatedAt: message.timestamp,
      };
    });
  }

  private updateStoredMessageContent(sessionId: string, messageId: string, content: string): void {
    this.mutateStoredSession(sessionId, (session) => ({
      ...session,
      messages: session.messages.map((message) =>
        message.id === messageId
          ? { ...message, content, metadata: { ...message.metadata, isStreaming: false, isFinal: true } }
          : message,
      ),
      updatedAt: Date.now(),
    }));
  }

  private updateStoredSessionStatus(sessionId: string, status: CoworkSessionStatus): void {
    this.mutateStoredSession(sessionId, (session) => ({
      ...session,
      status,
      updatedAt: Date.now(),
      messages: session.messages.map((message) =>
        message.type === 'assistant' && message.metadata?.isStreaming
          ? { ...message, metadata: { ...message.metadata, isStreaming: status === 'running', isFinal: status !== 'running' } }
          : message,
      ),
    }));
  }

  private handleGatewayDisconnected(reason: string): void {
    this.gatewayConnected = false;
    this.stopGatewayProgress();

    if (isGatewayOriginDeniedError(reason)) {
      this.clearReconnectTimer();
      this.reconnectAttempts = MAX_GATEWAY_RECONNECT_ATTEMPTS;
      this.setGatewayStatus('error', buildGatewayOriginDeniedMessage());
      return;
    }

    this.scheduleReconnect(reason || 'OpenClaw gateway connection failed.');

    const state = store.getState().cowork;
    if (state.isStreaming) {
      store.dispatch(setStreaming(false));
    }

    const runningSessionIds = state.sessions
      .filter((session) => session.status === 'running')
      .map((session) => session.id);

    for (const sessionId of runningSessionIds) {
      store.dispatch(updateSessionStatus({ sessionId, status: 'error' }));
      this.updateStoredSessionStatus(sessionId, 'error');
      this.bridge?.cleanupTurn(sessionId);
    }

    const currentSessionId = state.currentSession?.id;
    if (currentSessionId && runningSessionIds.includes(currentSessionId)) {
      store.dispatch(
        addMessage({
          sessionId: currentSessionId,
          message: {
            id: `gateway-disconnect-${Date.now()}`,
            type: 'system',
            content: classifyError(reason),
            timestamp: Date.now(),
          },
        }),
      );
      this.appendStoredMessage(currentSessionId, {
        id: `gateway-disconnect-${Date.now()}`,
        type: 'system',
        content: classifyError(reason),
        timestamp: Date.now(),
      });
      this.schedulePersist(currentSessionId, 'final');
    }
  }

  private notifyStatus(): void {
    const status = this.getSyntheticEngineStatus();
    this.statusListeners.forEach((fn) => fn(status));
  }

  private getSyntheticEngineStatus(): OpenClawEngineStatus {
    return {
      phase: this.gatewayPhase,
      version: 'gateway',
      progressPercent: this.gatewayPhase === 'starting' ? this.gatewayProgressPercent : undefined,
      message: this.gatewayStatusMessage,
      canRetry: true,
    } as OpenClawEngineStatus;
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) {
      await this.initPromise;
      return;
    }
    this.initPromise = (async () => {
      await this.loadConfig();
      // Load sessions from Gateway (sessions.list) instead of only localStorage
      // This ensures loadSessions() runs on startup and produces console logs
      await this.loadSessions();
      await this.connectGateway();
      this.initialized = true;
    })();
    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }
  private loadSessionsFromStorage(): void {
    try {
      const raw = localStorage.getItem(STORAGE_SESSIONS);
      if (!raw) return;
      const sessions = JSON.parse(raw) as CoworkSession[];
      if (!Array.isArray(sessions) || sessions.length === 0) return;
      store.dispatch(setSessions(
        sessions.map((s) => ({
          id: parseManagedSessionKey(s.sessionKey)?.sessionId ?? s.id,
          title: s.title,
          status: s.status,
          pinned: s.pinned,
          agentId: parseManagedSessionKey(s.sessionKey)?.agentId ?? s.agentId,
          sessionKey: s.sessionKey,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
        })),
      ));
    } catch {
      // ignore
    }
  }

  private persistSessions(): void {
    try {
      const { sessions, currentSession } = store.getState().cowork;
      let prev: CoworkSession[] = [];
      try {
        const raw = localStorage.getItem(STORAGE_SESSIONS);
        if (raw) prev = JSON.parse(raw) as CoworkSession[];
      } catch {
        prev = [];
      }
      const byId = new Map<string, CoworkSession>();
      for (const s of prev) byId.set(s.id, s);
      for (const sum of sessions) {
        if (currentSession?.id === sum.id) {
          byId.set(sum.id, currentSession);
        } else if (!byId.has(sum.id)) {
          byId.set(sum.id, {
            id: sum.id,
            title: sum.title,
            claudeSessionId: null,
            status: sum.status,
            pinned: sum.pinned,
            cwd: DEFAULT_COWORK_WORKSPACE,
            systemPrompt: '',
            executionMode: 'local',
            activeSkillIds: [],
            agentId: sum.agentId || 'main',
            ...(sum.sessionKey ? { sessionKey: sum.sessionKey } : {}),
            messages: [],
            createdAt: sum.createdAt,
            updatedAt: sum.updatedAt,
          });
        } else {
          const existing = byId.get(sum.id)!;
          byId.set(sum.id, {
            ...existing,
            title: sum.title,
            status: sum.status,
            pinned: sum.pinned,
            updatedAt: sum.updatedAt,
            ...(sum.sessionKey ? { sessionKey: sum.sessionKey } : {}),
          });
        }
      }
      localStorage.setItem(
        STORAGE_SESSIONS,
        JSON.stringify(sessions.map((s) => byId.get(s.id)).filter(Boolean)),
      );
    } catch {
      // ignore
    }
  }

  private snapshotSession(_session: CoworkSession): void {
    this.persistSessions();
  }

  private resolveSessionIdFromChatPayload(payload: unknown): string | null {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const p = payload as Record<string, unknown>;
    const sessionKey = typeof p.sessionKey === 'string' ? p.sessionKey.trim() : '';
    if (sessionKey) {
      const parsed = parseManagedSessionKey(sessionKey);
      if (parsed?.sessionId) return parsed.sessionId;
    }
    return null;
  }

  private schedulePersist(sessionId: string, reason: 'delta' | 'final'): void {
    const cur = store.getState().cowork.currentSession;
    if (!cur || cur.id !== sessionId) return;

    // Always persist immediately on final/error/aborted; throttle deltas.
    if (reason === 'final') {
      this.snapshotSession(cur);
      return;
    }

    if (this.persistTimers.has(sessionId)) return;
    const timerId = window.setTimeout(() => {
      this.persistTimers.delete(sessionId);
      const latest = store.getState().cowork.currentSession;
      if (latest && latest.id === sessionId) {
        this.snapshotSession(latest);
      }
    }, 800);
    this.persistTimers.set(sessionId, timerId);
  }

  async connectGateway(): Promise<void> {
    if (this.connectPromise) {
      await this.connectPromise;
      return;
    }

    this.connectPromise = (async () => {
      const { wsUrl, token } = loadGatewaySettings();
      const url = wsUrl.trim();
      const t = token.trim();
      if (!url || !t) {
        this.gatewayConnected = false;
        this.clearReconnectTimer();
        this.reconnectAttempts = 0;
        this.stopGatewayProgress();
        this.client?.stop();
        this.client = null;
        this.bridge = null;
        this.setGatewayStatus('error', '\u672a\u914d\u7f6e\u7f51\u5173\u5730\u5740\u6216\u8bbf\u95ee\u4ee4\u724c\uff0c\u8bf7\u5148\u68c0\u67e5\u8bbe\u7f6e\u3002');
        return;
      }

      this.client?.stop();
      this.gatewayConnected = false;
      this.setGatewayStatus('starting', i18nService.t('coworkOpenClawStarting'), 8);
      this.startGatewayProgress();
      this.bridge = new CoworkGatewayBridge(store.dispatch, () => store.getState(), {
        onAddMessage: (sessionId, message) => this.appendStoredMessage(sessionId, message),
        onUpdateMessageContent: (sessionId, messageId, content) =>
          this.updateStoredMessageContent(sessionId, messageId, content),
        onUpdateStatus: (sessionId, status) => {
          this.updateStoredSessionStatus(sessionId, status);
          if (status === 'completed') {
            window.setTimeout(() => {
              const current = store.getState().cowork.currentSession;
              if (current?.id === sessionId && current.status === 'completed') {
                void this.loadSession(sessionId);
              }
            }, 500);
          }
        },
      });

      const bridge = this.bridge;
      const client = new BrowserGatewayClient({
        url,
        token: t,
        clientDisplayName: 'Yanxue Web',
        clientVersion: '1.0.0',
        platform: 'web',
        mode: GATEWAY_CLIENT_MODES.UI,
        role: 'operator',
        scopes: ['operator.admin'],
        caps: [GATEWAY_CLIENT_CAPS.TOOL_EVENTS],
        connectChallengeTimeoutMs: 12_000,
        onHelloOk: async () => {
          this.clearReconnectTimer();
          this.reconnectAttempts = 0;
          this.gatewayConnected = true;
          this.stopGatewayProgress(100);
          this.setGatewayStatus('running', i18nService.t('coworkOpenClawRunning'), 100);

          // Refresh sessions from Gateway once fully connected
          console.log('[OpenClawGatewayCoworkService] Gateway connected, refreshing sessions via sessions.list...');
          try {
            await this.loadSessions();
          } catch (err) {
            console.warn('[OpenClawGatewayCoworkService] Failed to refresh sessions after connect:', err);
          }

          // Refresh gateway models for #web-cowork-direct
          try {
            await this.refreshGatewayModels();
          } catch (err) {
            console.warn('[OpenClawGatewayCoworkService] Failed to refresh models after connect:', err);
          }
        },
        onConnectError: (err) => {
          this.handleGatewayDisconnected(err.message || 'Gateway connection failed');
        },
        onClose: (_code, reason) => {
          this.handleGatewayDisconnected(reason || 'Gateway connection closed');
        },
        onEvent: (evt: GatewayEventFrame) => {

          // if (evt.event !== 'tick') {
          //   // const p = evt.payload as any;
          //   // console.log('[Gateway onEvent]', evt);
          // }
          bridge?.handleGatewayEvent(evt);
          if (evt.event !== 'chat') return;
          const sessionId = this.resolveSessionIdFromChatPayload(evt.payload);
          if (!sessionId) return;
          const payload = evt.payload as any;
          const state = typeof payload?.state === 'string' ? payload.state : '';
          if (state === 'final' || state === 'error' || state === 'aborted') {
            this.schedulePersist(sessionId, 'final');
          } else if (state === 'delta') {
            this.schedulePersist(sessionId, 'delta');
          }
        },
      });

      this.client = client;
      try {
        await client.start();
      } catch {
        // onConnectError/onClose already synchronize renderer state
      }
    })();

    try {
      await this.connectPromise;
    } finally {
      this.connectPromise = null;
    }
  }
  async loadSessions(agentId?: string): Promise<void> {
    console.log('[OpenClawGatewayCoworkService] loadSessions called', {
      agentId,
      clientReady: !!this.client,
      gatewayConnected: this.gatewayConnected,
    });

    if (!this.client || !this.gatewayConnected) {
      console.warn('[OpenClawGatewayCoworkService] Client not ready yet, using storage fallback');
      this.loadSessionsFromStorage();
      return;
    }

    try {
      // Call sessions.list with stable, supported parameters only
      const result = await this.client.request('sessions.list', {
        agentId: agentId || 'main',
        limit: 100,
        includeDerivedTitles: true,
        includeLastMessage: true,     // 用于提取标题和最后一条消息预览
        // includeGlobal: true,
        // includeUnknown: true,

      });

      console.log('[OpenClawGatewayCoworkService] sessions.list raw response:', result);

      if (result?.sessions && Array.isArray(result.sessions)) {
        const currentState = store.getState().cowork;

        // 输出 Redux 当前所有 sessions 的完整信息（帮助调试存了什么）
        console.log('[DEBUG Redux Sessions] Current Redux sessions:',
          currentState.sessions.map(s => ({
            id: s.id,
            sessionKey: s.sessionKey,
            title: s.title,
            hasLabel: !!s.label
          }))
        );

        // 标题：多键查找（id / sessionKey / UUID 尾段）
        const existingTitles = new Map<string, string>();
        currentState.sessions.forEach(s => {
          const title = s.title || '未命名任务';
          if (s.id) existingTitles.set(s.id, title);
          if (s.sessionKey) existingTitles.set(s.sessionKey, title);
          const parsed = parseManagedSessionKey(s.sessionKey);
          if (parsed?.sessionId) existingTitles.set(parsed.sessionId, title);
        });

        // 用户点击「终止」后存为 killed；Gateway 可能仍报 running。合并 localStorage + Redux 中的 killed，刷新后不丢。
        const storedBlob = readSessionsFromStorageBlob();
        const killedKeys = buildKilledKeySet(
          currentState.sessions.map((s) => ({ id: s.id, status: s.status, sessionKey: s.sessionKey })),
          storedBlob,
        );

        const summaries: CoworkSessionSummary[] = result.sessions
          .filter((s: any) => {
            const key = s.key || s.sessionKey || s.id;
            return key !== 'agent:main:main';
          })
          .map((s: any) => {

            const gatewayKey = s.key || s.sessionKey || '';
            const gatewaySessionId = s.sessionId || '';
            const parsedKey = parseManagedSessionKey(gatewayKey);
            const canonicalSessionId = parsedKey?.sessionId || gatewaySessionId || gatewayKey || `gw-${Date.now()}`;
            const canonicalAgentId = parsedKey?.agentId || s.agentId || agentId || 'main';

            // Gateway label (set via sessions.patch) is the authoritative title source.
            // Only fall back to Redux/formatter when no label is present.
            const gatewayLabel = typeof s.label === 'string' && s.label.trim()
              ? stripGatewayUniqueLabelSuffix(s.label)
              : null;

            let finalTitle: string;
            if (gatewayLabel) {
              finalTitle = gatewayLabel;
            } else {
              const reduxTitle = existingTitles.get(gatewayKey) ||
                existingTitles.get(canonicalSessionId) ||
                existingTitles.get(gatewaySessionId) ||
                existingTitles.get(gatewayKey.split(':').pop() || '');

              const formatterTitle = coworkMessageFormatter.extractTitle(s);
              finalTitle = reduxTitle && reduxTitle !== 'New Session' && reduxTitle !== '未命名任务'
                ? reduxTitle
                : formatterTitle;
            }

            const gatewayStatus = normalizeGatewayListStatus(s.status);
            let finalStatus: CoworkSessionStatus = gatewayStatus;
            if (isKilledInLookup(killedKeys, gatewaySessionId, gatewayKey) && gatewayStatus === 'running') {
              finalStatus = 'killed';
            }

            console.log('finalTitle:', finalTitle);

            return {
              // Canonicalize UI session id to the managed session id (tail of sessionKey).
              // Gateway's `sessionId` is not guaranteed to match our managed session id.
              id: canonicalSessionId,
              title: finalTitle,
              status: finalStatus,
              pinned: !!s.pinned,
              agentId: canonicalAgentId,
              sessionKey: gatewayKey,
              label: s.label,
              createdAt: typeof s.createdAt === 'number' ? s.createdAt : Date.now(),
              updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : Date.now(),
            };
          });

        // 合并而非替换：将 Gateway 返回的 sessions 叠加到现有 Redux sessions 上，
        // 保留其他 agent 的 session 数据，避免切换用户时数据消失。
        const mergedById = new Map<string, CoworkSessionSummary>();
        for (const s of currentState.sessions) {
          mergedById.set(s.id, s);
        }
        for (const s of summaries) {
          mergedById.set(s.id, s);
        }
        const mergedSessions = Array.from(mergedById.values());

        store.dispatch(setSessions(mergedSessions));
        this.persistSessions();
        console.log(`[OpenClawGatewayCoworkService] Successfully loaded ${summaries.length} sessions from Gateway, merged total ${mergedSessions.length}`);
        return;
      }
    } catch (error) {
      console.error('[OpenClawGatewayCoworkService] sessions.list request failed:', error);
    }

    // Only fallback to storage if the Gateway call completely fails
    console.log('[OpenClawGatewayCoworkService] Gateway call failed, falling back to local storage');
    this.loadSessionsFromStorage();
  }

  async loadConfig(): Promise<void> {
    const currentConfig = store.getState().cowork.config;
    try {
      const raw = localStorage.getItem(STORAGE_COWORK_CONFIG);
      if (!raw) {
        store.dispatch(setConfig({
          ...currentConfig,
          workingDirectory: normalizeWorkingDirectory(currentConfig.workingDirectory),
        } as any));
        return;
      }
      const cfg = JSON.parse(raw) as OpenClawCoworkConfig;
      if (!cfg || typeof cfg !== 'object') return;
      const nextConfig = {
        ...currentConfig,
        ...(cfg.systemPrompt !== undefined ? { systemPrompt: cfg.systemPrompt } : {}),
        ...(cfg.executionMode !== undefined ? { executionMode: cfg.executionMode } : {}),
        ...(cfg.agentEngine !== undefined ? { agentEngine: cfg.agentEngine as any } : {}),
        workingDirectory: normalizeWorkingDirectory(cfg.workingDirectory ?? currentConfig.workingDirectory),
      };
      store.dispatch(setConfig(nextConfig as any));

      if (cfg.workingDirectory !== nextConfig.workingDirectory) {
        const snapshot: OpenClawCoworkConfig = {
          workingDirectory: nextConfig.workingDirectory,
          systemPrompt: nextConfig.systemPrompt,
          executionMode: nextConfig.executionMode as 'local' | 'remote',
          agentEngine: nextConfig.agentEngine,
        };
        localStorage.setItem(STORAGE_COWORK_CONFIG, JSON.stringify(snapshot));
      }
    } catch {
      // ignore
    }
  }

  async loadOpenClawEngineStatus(): Promise<OpenClawEngineStatus | null> {
    return this.getSyntheticEngineStatus();
  }

  async getOpenClawEngineStatus(): Promise<OpenClawEngineStatus | null> {
    return this.getSyntheticEngineStatus();
  }

  onOpenClawEngineStatus(cb: (s: OpenClawEngineStatus) => void): () => void {
    this.statusListeners.add(cb);
    cb(this.getSyntheticEngineStatus());
    return () => this.statusListeners.delete(cb);
  }

  async restartOpenClawGateway(): Promise<OpenClawEngineStatus | null> {
    await this.connectGateway();
    return this.getSyntheticEngineStatus();
  }

  async getApiConfig(): Promise<CoworkApiConfig | null> {
    if (!electronApi.getApiConfig) {
      return null;
    }
    try {
      return await electronApi.getApiConfig();
    } catch {
      return null;
    }
  }

  async checkApiConfig(options?: { probeModel?: boolean }): Promise<{ hasConfig: boolean; config: CoworkApiConfig | null; error?: string } | null> {
    if (electronApi.checkApiConfig) {
      try {
        return await electronApi.checkApiConfig(options);
      } catch {
        // fall through
      }
    }
    const config = await this.getApiConfig();
    const hasConfig = Boolean(config?.baseURL?.trim() && config?.model?.trim());
    return {
      hasConfig,
      config,
      ...(hasConfig ? {} : { error: 'OpenClaw API config is incomplete.' }),
    };
  }

  async saveApiConfig(config: CoworkApiConfig): Promise<{ success: boolean; error?: string } | null> {
    if (!electronApi.saveApiConfig) {
      return null;
    }
    try {
      return await electronApi.saveApiConfig(config);
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to save API config',
      };
    }
  }

  async updateConfig(config: CoworkConfigUpdate): Promise<boolean> {
    const cur = store.getState().cowork.config;
    const normalizedConfig = config.workingDirectory === undefined
      ? config
      : {
        ...config,
        workingDirectory: normalizeWorkingDirectory(config.workingDirectory),
      };
    const next = { ...cur, ...normalizedConfig };
    store.dispatch(setConfig(next as any));
    try {
      const snapshot: OpenClawCoworkConfig = {
        workingDirectory: (next as any).workingDirectory,
        systemPrompt: (next as any).systemPrompt,
        executionMode: (next as any).executionMode,
        agentEngine: (next as any).agentEngine,
      };
      localStorage.setItem(STORAGE_COWORK_CONFIG, JSON.stringify(snapshot));
    } catch {
      // ignore
    }
    return true;
  }

  async startSession(options: CoworkStartOptions): Promise<{ session: CoworkSession | null; error?: string }> {
    if (!this.client || !this.gatewayConnected) {
      const ready = await this.waitForGatewayReady();
      if (!ready) {
        return { session: null, error: i18nService.t('coworkErrorEngineNotReady') };
      }
    }
    if (!this.client || !this.gatewayConnected) {
      return { session: null, error: i18nService.t('coworkErrorEngineNotReady') };
    }

    const sessionId = crypto.randomUUID();
    const agentId = options.agentId || 'main';
    const sessionKey = buildManagedSessionKey(sessionId, agentId);
    const idempotencyKey = crypto.randomUUID();
    const now = Date.now();

    // 计算干净的用户标题（前端优先方案：取用户第一条输入的前50字）
    const rawPrompt = options.prompt || '';
    const userTitle = options.title?.trim() || rawPrompt.trim().split('\n')[0].slice(0, 50) || 'New Session';

    const title = userTitle;

    const userMessage: CoworkMessage = {
      id: `msg-${now}`,
      type: 'user',
      content: options.prompt,
      timestamp: now,
      metadata:
        (options.activeSkillIds?.length || options.imageAttachments?.length)
          ? {
            ...(options.activeSkillIds?.length ? { skillIds: options.activeSkillIds } : {}),
            ...(options.imageAttachments?.length ? { imageAttachments: options.imageAttachments } : {}),
          }
          : undefined,
    };

    const session: CoworkSession = {
      id: sessionId,
      title,
      claudeSessionId: null,
      status: 'running',
      pinned: false,
      cwd: normalizeWorkingDirectory(options.cwd || (store.getState().cowork.config as any).workingDirectory),
      systemPrompt: options.systemPrompt || (store.getState().cowork.config as any).systemPrompt || '',
      executionMode: (store.getState().cowork.config as any).executionMode || 'local',
      activeSkillIds: options.activeSkillIds || [],
      agentId,
      sessionKey,                    // 关键：把完整 sessionKey 存入 Redux，便于后续 loadSessions 匹配
      messages: [userMessage],
      createdAt: now,
      updatedAt: now,
    };

    store.dispatch(addSession(session));
    store.dispatch(setCurrentSession(session));
    store.dispatch(setStreaming(true));

    this.bridge?.rememberSessionKey(sessionId, sessionKey);
    this.bridge?.startTurn({ sessionId, sessionKey, runId: idempotencyKey });
    console.log('[startSession] bridge setup:', { sessionId, sessionKey, idempotencyKey });

    try {
      // Resolve the selected model ref so sessions.create uses the correct model
      const currentModel = store.getState().model.selectedModel;
      const modelRef = currentModel ? buildModelRef(currentModel) : null;
      const gatewayTask = buildGatewayPrompt(session.systemPrompt, options.prompt);

      // Use sessions.create with model + task to atomically create the session
      // with the correct model and send the first message in one call.
      // This avoids the race condition where chat.send starts the run before
      // sessions.patch can set the model.
      console.log('sessions.create传参：:', {
        key: sessionKey,
        agentId,
        ...(modelRef ? { model: modelRef } : {}),
        task: gatewayTask,
      });
      const sendResult = (await this.client.request<Record<string, unknown>>('sessions.create', {
        key: sessionKey,
        agentId,
        ...(modelRef ? { model: modelRef } : {}),
        label: buildGatewayUniqueLabel(options.prompt, sessionId),
        task: gatewayTask,
      })) as { runId?: string; runStarted?: boolean };
      console.log('[startSession] sessions.create result:', sendResult);
      const returnedRunId = typeof sendResult?.runId === 'string' ? sendResult.runId.trim() : '';
      if (returnedRunId) {
        this.bridge?.applyGatewayRunId(sessionId, returnedRunId);
        console.log('[startSession] applied gateway runId:', { sessionId, returnedRunId, idempotencyKey });
      } else {
        console.warn('[startSession] sessions.create did not return runId, events may not route correctly');
      }

      // ==================== Redux Title 优先方案 (2026-04-22) ====================
      // 现在把存 Redux 的逻辑移到 patchSessionLabel 成功后（按用户要求）
      // startSession 只负责计算 userTitle 并传递给 patch

      // 保留 patch 作为主要入口（成功后会在 patchSessionLabel 内 dispatch updateSessionTitle）
      await this.patchSessionLabel(sessionKey, options.prompt, sessionId);
      // =================================================================
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      store.dispatch(updateSessionStatus({ sessionId, status: 'error' }));
      store.dispatch(
        addMessage({
          sessionId,
          message: {
            id: `error-${Date.now()}`,
            type: 'system',
            content: classifyError(msg),
            timestamp: Date.now(),
          },
        }),
      );
      store.dispatch(setStreaming(false));
      this.snapshotSession(store.getState().cowork.currentSession!);
      return { session: null, error: msg };
    }

    this.snapshotSession(store.getState().cowork.currentSession!);
    return { session };
  }

  async continueSession(options: CoworkContinueOptions): Promise<boolean> {
    if (!this.client || !this.gatewayConnected) {
      const ready = await this.waitForGatewayReady();
      if (!ready || !this.client || !this.gatewayConnected) {
        return false;
      }
    }
    const state = store.getState().cowork;
    const session = state.sessions.find((s) => s.id === options.sessionId);
    const full = state.currentSession?.id === options.sessionId ? state.currentSession : null;
    if (!session || !full) return false;

    const sessionKey = full.sessionKey || session.sessionKey || buildManagedSessionKey(full.id, full.agentId);
    const idempotencyKey = crypto.randomUUID();
    const now = Date.now();

    const userMessage: CoworkMessage = {
      id: `msg-${now}`,
      type: 'user',
      content: options.prompt,
      timestamp: now,
      metadata:
        (options.activeSkillIds?.length || options.imageAttachments?.length)
          ? {
            ...(options.activeSkillIds?.length ? { skillIds: options.activeSkillIds } : {}),
            ...(options.imageAttachments?.length ? { imageAttachments: options.imageAttachments } : {}),
          }
          : undefined,
    };

    store.dispatch(addMessage({ sessionId: options.sessionId, message: userMessage }));
    store.dispatch(updateSessionStatus({ sessionId: options.sessionId, status: 'running' }));
    store.dispatch(setStreaming(true));

    this.bridge?.rememberSessionKey(options.sessionId, sessionKey);
    this.bridge?.startTurn({ sessionId: options.sessionId, sessionKey, runId: idempotencyKey });
    console.log('[continueSession] bridge setup:', { sessionId: options.sessionId, sessionKey, idempotencyKey });

    try {
      // Patch the model BEFORE chat.send so the run uses the correct model.
      // chat.send is non-blocking and immediately starts the AI run, so the
      // model must already be set on the session before sending.
      const currentModel = store.getState().model.selectedModel;
      const modelRef = currentModel ? buildModelRef(currentModel) : null;
      if (modelRef) {
        console.log('[continueSession] patching model before send:', { sessionKey, modelRef });
        await this.patchSessionModel(sessionKey, modelRef);
      }

      console.log('对话继续的sendResult:', sessionKey);
      const gatewayMessage = buildGatewayPrompt(options.systemPrompt, options.prompt);
      const sendResult = (await this.client.request<Record<string, unknown>>('chat.send', {
        sessionKey,
        message: gatewayMessage,
        deliver: false,
        idempotencyKey,
      })) as { runId?: string };
      const returnedRunId = typeof sendResult?.runId === 'string' ? sendResult.runId.trim() : '';
      console.log('[continueSession] chat.send result:', { sendResult, returnedRunId, idempotencyKey });
      if (returnedRunId) {
        this.bridge?.applyGatewayRunId(options.sessionId, returnedRunId);
      } else {
        console.warn('[continueSession] chat.send did not return runId, events may not route correctly');
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      store.dispatch(updateSessionStatus({ sessionId: options.sessionId, status: 'error' }));
      store.dispatch(
        addMessage({
          sessionId: options.sessionId,
          message: {
            id: `error-${Date.now()}`,
            type: 'system',
            content: classifyError(msg),
            timestamp: Date.now(),
          },
        }),
      );
      store.dispatch(setStreaming(false));
      return false;
    }

    if (store.getState().cowork.currentSession) {
      this.snapshotSession(store.getState().cowork.currentSession!);
    }
    return true;
  }

  async stopSession(sessionId: string): Promise<boolean> {
    console.log(`[OpenClawGatewayCoworkService] stopSession called for id=${sessionId}`);

    if (!this.client) {
      console.warn('[Gateway] stopSession: client not ready');
      return false;
    }

    this.bridge?.markStopRequested(sessionId);

    const state = store.getState().cowork;
    const full = state.currentSession?.id === sessionId ? state.currentSession : null;
    if (!full) {
      console.warn(`[Gateway] stopSession: no full session found for ${sessionId}`);
      return false;
    }

    const sessionKey = full.sessionKey || buildManagedSessionKey(full.id, full.agentId);
    const runId = this.bridge?.getRunIdForSession(sessionId) || '';

    console.log(`[Gateway] Stopping session ${sessionId} with key=${sessionKey}, runId=${runId}`);

    let abortSuccess = false;
    try {
      await this.client.request('chat.abort', { sessionKey, runId });
      abortSuccess = true;
      console.log(`[Gateway] chat.abort request sent successfully for ${sessionId}`);
    } catch (error: any) {
      console.error(`[Gateway] chat.abort failed for ${sessionId}:`, error);
      // Fallback: try to reset the session if abort fails
      try {
        await this.client.request('sessions.reset', { key: sessionKey });
        console.log(`[Gateway] Fallback sessions.reset succeeded for ${sessionId}`);
        abortSuccess = true;
      } catch (resetError) {
        console.error(`[Gateway] sessions.reset fallback also failed:`, resetError);
      }
    }

    // Force status to 'killed' to clearly indicate user-initiated stop
    // This prevents the "done" flip after refresh
    store.dispatch(setStreaming(false));
    store.dispatch(updateSessionStatus({ sessionId, status: 'killed' as CoworkSessionStatus }));

    this.bridge?.cleanupTurn(sessionId);
    this.snapshotSession(full);

    console.log(`[OpenClawGatewayCoworkService] stopSession completed for ${sessionId}, abortSuccess=${abortSuccess}`);
    return true;
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    console.log(`[OpenClawGatewayCoworkService] deleteSession called for id=${sessionId}`);

    const state = store.getState().cowork;
    const summary = state.sessions.find((s: any) => s.id === sessionId);
    const sessionKey = summary?.sessionKey || buildManagedSessionKey(sessionId, summary?.agentId || 'main');
    const isCurrentSession = state.currentSession?.id === sessionId;

    // ==================== 主会话特殊处理 ====================
    // 主会话 (agent:main:main) 使用 sessions.reset 清空对话，而不是彻底删除
    // 其他普通会话使用 sessions.delete + deleteTranscript: true 彻底删除
    const isMainSession = (key: string) => key === 'agent:main:main';
    // =========================================================
    // state is used in isCurrentSession and for summary lookup

    let gatewaySuccess = false;

    // ==================== 主会话特殊处理 (2026-04-22 新增) ====================
    // 主会话 (agent:main:main) 使用 sessions.reset 清空对话记录
    // 其他普通会话使用 sessions.delete + deleteTranscript: true 彻底删除
    // 这符合 OpenClaw 的设计哲学：主会话是持久的工作空间
    if (this.client && this.gatewayConnected && sessionKey) {
      try {
        if (isMainSession(sessionKey)) {
          console.log(`[Gateway] Main session detected, using sessions.reset to clear conversation for key=${sessionKey}`);
          await this.client.request('sessions.reset', { key: sessionKey });
          store.dispatch(updateSessionStatus({ sessionId, status: 'idle' }));
        } else {
          console.log(`[Gateway] Normal session, using sessions.delete for key=${sessionKey}`);
          await this.client.request('sessions.delete', {
            key: sessionKey,
            deleteTranscript: true,
          });
        }
        gatewaySuccess = true;
      } catch (error: any) {
        console.error(`[Gateway] delete/reset failed for key=${sessionKey}:`, error);
        // 继续清理本地状态，避免单点失败阻塞用户操作
      }
    } else {
      console.warn('[Gateway] Cannot call sessions.delete/reset: client not ready or no sessionKey');
    }
    // =====================================================================

    // 2. 清理 Redux、localStorage 和当前打开的会话
    store.dispatch(deleteSessionAction(sessionId));
    this.persistSessions();

    if (isCurrentSession) {
      store.dispatch(clearCurrentSession());
    }

    console.log(`[OpenClawGatewayCoworkService] deleteSession completed for ${sessionId}, gatewaySuccess=${gatewaySuccess}`);
    return true;
  }

  async deleteSessions(sessionIds: string[]): Promise<boolean> {
    console.log(`[OpenClawGatewayCoworkService] deleteSessions called for ${sessionIds.length} sessions:`, sessionIds);

    let successCount = 0;
    let failedCount = 0;

    // 循环执行 sessions.delete，实现批量彻底删除
    for (const sessionId of sessionIds) {
      try {
        await this.deleteSession(sessionId);
        successCount++;
      } catch (err) {
        console.error(`Failed to delete session ${sessionId}:`, err);
        failedCount++;
      }
    }

    console.log(`[OpenClawGatewayCoworkService] Batch delete completed: ${successCount}/${sessionIds.length} successful`);

    // 触发全局刷新事件（可选，供其他组件监听）
    window.dispatchEvent(new CustomEvent('cowork:sessions-updated'));

    return successCount > 0;
  }

  async setSessionPinned(sessionId: string, pinned: boolean): Promise<boolean> {
    store.dispatch(updateSessionPinned({ sessionId, pinned }));
    this.persistSessions();
    return true;
  }

  async renameSession(sessionId: string, title: string): Promise<boolean> {
    const t = title.trim();
    if (!t) return false;
    store.dispatch(updateSessionTitle({ sessionId, title: t }));
    this.persistSessions();

    // 同步 label 到 Gateway 后端，刷新后不丢失
    const sessionKey = store.getState().cowork.sessions.find(s => s.id === sessionId)?.sessionKey;
    if (sessionKey) {
      await this.patchSessionLabel(sessionKey, t, sessionId);
    }

    return true;
  }

  /**
   * Best-effort: 使用 sessions.patch 尝试在后端记录 label
   * 成功后立即把干净标题存入 Redux（这是当前主要标题来源）
   */
  private async patchSessionLabel(sessionKey: string, label: string, sessionId?: string): Promise<void> {
    if (!this.client || !this.gatewayConnected || !sessionKey) {
      console.warn('[OpenClawGatewayCoworkService] Cannot patch label: client not ready or no sessionKey');
      return;
    }

    const displayLabel = label.trim().slice(0, GATEWAY_LABEL_MAX_LENGTH);
    const backendLabel = buildGatewayUniqueLabel(label, sessionId || sessionKey);
    if (!displayLabel) return;

    try {

      await this.client.request('sessions.patch', {
        key: sessionKey,
        label: backendLabel,
      });


      // 在 patch 成功后，立即把标题存入 Redux（用户要求的方案）
      if (sessionId && displayLabel !== 'New Session') {

        store.dispatch(updateSessionTitle({ sessionId, title: displayLabel }));
      }


    } catch (error: any) {
      console.error(`[Gateway] sessions.patch failed for key=${sessionKey}:`, error);
      // 不抛出错误，patch 失败不应该阻塞正常会话流程
    }
  }

  async loadSession(sessionId: string): Promise<CoworkSession | null> {
    try {
      const current = store.getState().cowork.currentSession;
      if (current) {
        this.snapshotSession(current);
      }

      // 1. Find session from current Redux state (has sessionKey from session.list)
      const state = store.getState().cowork;
      let targetSummary = state.sessions.find(s => s.id === sessionId);
      let sessionKey = targetSummary?.sessionKey;

      // 2. If we have sessionKey and are in Gateway mode, fetch full history
      if (sessionKey && this.client && this.gatewayConnected) {
        console.log(`[OpenClawGatewayCoworkService] Loading full history for session ${sessionId} using key: ${sessionKey}`);

        try {
          const historyResult = await this.client.request('chat.history', {
            sessionKey,
            limit: 200,
          });

          console.log('[OpenClawGatewayCoworkService] chat.history response:', historyResult);

          if (historyResult?.messages && Array.isArray(historyResult.messages)) {
            // Replay only user+assistant messages, with the same sanitization policy as streaming.
            const messages: CoworkMessage[] = coworkMessageFormatter.formatMessages(
              historyResult.messages,
              sessionId,
            );

            // If chat.history returned empty messages but we already have messages in Redux
            // (e.g. window focus triggered loadSession before gateway wrote the transcript),
            // keep the existing session data instead of overwriting with empty history.
            if (messages.length === 0 && current?.id === sessionId && current.messages.length > 0) {
              console.log('[OpenClawGatewayCoworkService] chat.history returned empty messages, keeping existing Redux session data');
              return current;
            }

            const fullSession: CoworkSession = {
              id: sessionId,
              // 优先使用 targetSummary（来自 sessions.list，已包含 label）或从 historyResult 提取
              title: targetSummary?.title
                || (historyResult?.label ? coworkMessageFormatter.extractTitle(historyResult) : undefined)
                || coworkMessageFormatter.extractTitle(historyResult),
              claudeSessionId: null,
              status: targetSummary?.status || 'completed',
              pinned: targetSummary?.pinned || false,
              cwd: '',
              systemPrompt: '',
              executionMode: 'local',
              activeSkillIds: [],
              agentId: targetSummary?.agentId || 'main',
              sessionKey,
              messages,
              createdAt: targetSummary?.createdAt || Date.now(),
              updatedAt: targetSummary?.updatedAt || Date.now(),
            };

            store.dispatch(setCurrentSession(fullSession));
            // Only reset streaming if the session is not actively running
            if (fullSession.status !== 'running') {
              store.dispatch(setStreaming(false));
            }
            // 允许从 chat.history 拉取的远端历史 session 也能继续对话
            store.dispatch(setRemoteManaged(false));
            console.log(`[OpenClawGatewayCoworkService] Loaded ${messages.length} messages via chat.history`);
            return fullSession;
          }
        } catch (historyError) {
          console.error('[OpenClawGatewayCoworkService] chat.history failed:', historyError);
          // Fall through to storage
        }
      }

      // 3. Fallback: load from localStorage (original behavior)
      const raw = localStorage.getItem(STORAGE_SESSIONS);
      if (!raw) return null;
      const arr = JSON.parse(raw) as CoworkSession[];
      const s = arr.find((x) => x.id === sessionId) ?? null;
      if (!s) return null;
      const normalizedSession = {
        ...s,
        cwd: normalizeWorkingDirectory(s.cwd),
      };
      store.dispatch(setCurrentSession(normalizedSession));
      store.dispatch(setStreaming(normalizedSession.status === 'running'));
      store.dispatch(setRemoteManaged(false));
      return normalizedSession;
    } catch {
      return null;
    }
  }

  async respondToPermission(requestId: string, result: CoworkPermissionResult): Promise<boolean> {
    if (!this.client) return false;
    const decision =
      result.behavior !== 'allow'
        ? 'deny'
        : 'allow-once';
    try {
      await this.client.request('exec.approval.resolve', {
        id: requestId,
        decision,
      });
      store.dispatch(dequeuePendingPermission({ requestId }));
      return true;
    } catch {
      return false;
    }
  }

  async generateSessionTitle(_prompt: string | null): Promise<string | null> {
    return null;
  }

  async getRecentCwds(_limit?: number): Promise<string[]> {
    return [];
  }

  async listMemoryEntries(_input: { query?: string; limit?: number; offset?: number }): Promise<CoworkUserMemoryEntry[]> {
    return [];
  }

  async createMemoryEntry(_input: { text: string }): Promise<CoworkUserMemoryEntry | null> {
    return null;
  }

  async updateMemoryEntry(_input: { id: string; text: string }): Promise<CoworkUserMemoryEntry | null> {
    return null;
  }

  async deleteMemoryEntry(_input: { id: string }): Promise<boolean> {
    return false;
  }

  async getMemoryStats(): Promise<CoworkMemoryStats | null> {
    return null;
  }

  async readBootstrapFile(_filename: string): Promise<string> {
    return '';
  }

  async writeBootstrapFile(_filename: string, _content: string): Promise<boolean> {
    return false;
  }

  async captureSessionImageChunk(_options: {
    rect: { x: number; y: number; width: number; height: number };
  }): Promise<{ success: boolean; width?: number; height?: number; pngBase64?: string; error?: string }> {
    return { success: false, error: 'Session image export is not available in gateway web mode.' };
  }

  async saveSessionResultImage(_options: {
    pngBase64: string;
    defaultFileName?: string;
  }): Promise<{ success: boolean; canceled?: boolean; path?: string; error?: string }> {
    return { success: false, error: 'Session image export is not available in gateway web mode.' };
  }

  clearSession(): void {
    store.dispatch(clearCurrentSession());
  }

  destroy(): void {
    this.clearReconnectTimer();
    this.stopGatewayProgress();
    this.client?.stop();
    this.statusListeners.clear();
    this.initialized = false;
    this.initPromise = null;
    this.connectPromise = null;
  }
}

const electronCoworkService = new ElectronCoworkService();
const openclawCoworkService = new OpenClawGatewayCoworkService();
console.log('[CoworkService] isOpenClawGatewayMode()====', isOpenClawGatewayMode());
console.log('[CoworkService] Using OpenClawGatewayCoworkService with sessions.list support');
export const coworkService = isOpenClawGatewayMode() ? openclawCoworkService : electronCoworkService;
