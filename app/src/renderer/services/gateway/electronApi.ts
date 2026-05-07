import type { ElectronApi } from '../../types/electronApi';
import { eventBus } from './eventBus';
import { rpcClient } from './rpcClient';
import { isOpenClawGatewayMode } from '../openclawGateway/mode';
import { openclawTransport } from './openclawTransport';

const getPlatform = (): string => {
  // If not running under Electron, treat as web and avoid invoking window controls APIs.
  try {
    const p: any = (window as any).process;
    if (!p?.versions?.electron) {
      return 'web';
    }
  } catch {
    return 'web';
  }
  const ua = navigator.userAgent || '';
  const navPlatform = (navigator as any).userAgentData?.platform || navigator.platform || '';
  const platform = `${navPlatform} ${ua}`.toLowerCase();
  if (platform.includes('win')) return 'win32';
  if (platform.includes('mac')) return 'darwin';
  if (platform.includes('linux')) return 'linux';
  return 'web';
};

const getArch = (): string => {
  try {
    const p: any = (window as any).process;
    if (!p?.versions?.electron) {
      return 'unknown';
    }
  } catch {
    return 'unknown';
  }
  const ua = (navigator.userAgent || '').toLowerCase();
  if (ua.includes('arm') || ua.includes('aarch64')) return 'arm64';
  if (ua.includes('x86_64') || ua.includes('win64') || ua.includes('wow64') || ua.includes('amd64')) return 'x64';
  return 'unknown';
};

const on = <T>(event: string, cb: (payload: T) => void): (() => void) => {
  return eventBus.on<T>(event, cb);
};

const mapGatewayMethod = (method: string): string => {
  switch (method) {
    case 'electron.agents.list':
      return 'agents.list';
    case 'electron.agents.create':
      return 'agents.create';
    case 'electron.agents.update':
      return 'agents.update';
    case 'electron.agents.delete':
      return 'agents.delete';
    default:
      return method;
  }
};

let openclawEventWired = false;
const ensureOpenClawEventBridge = (): void => {
  if (openclawEventWired) return;
  if (!isOpenClawGatewayMode()) return;
  openclawEventWired = true;
  openclawTransport.onEvent((evt) => {
    // Expose raw gateway events via eventBus for code paths still expecting `eventBus` events.
    eventBus.emit('gateway:event', evt);
    eventBus.emit(evt.event, evt.payload ?? null);
  });
};

const call = <T>(method: string, params?: unknown): Promise<T> => {
  if (isOpenClawGatewayMode()) {
    ensureOpenClawEventBridge();
    return openclawTransport.request<T>(mapGatewayMethod(method), params);
  }
  return rpcClient.call<T>(method, params);
};

const notify = (method: string, params?: unknown): void => {
  if (isOpenClawGatewayMode()) {
    ensureOpenClawEventBridge();
    // OpenClaw protocol does not support JSON-RPC notifications; best-effort.
    void openclawTransport.request(mapGatewayMethod(method), params).catch(() => {});
    return;
  }
  rpcClient.notify(method, params);
};

// JSON-RPC method naming (as requested): `electron.<group>.<method>`
const m = (path: string) => `electron.${path}`;

export const electronApi: ElectronApi = {
  platform: getPlatform(),
  arch: getArch(),

  store: {
    get: (key) => call(m('store.get'), { key }),
    set: (key, value) => call(m('store.set'), { key, value }),
    remove: (key) => call(m('store.remove'), { key }),
  },

  skills: {
    list: () => call(m('skills.list')),
    setEnabled: (options) => call(m('skills.setEnabled'), options),
    delete: (id) => call(m('skills.delete'), { id }),
    download: (source) => call(m('skills.download'), { source }),
    upgrade: (skillId, downloadUrl) => call(m('skills.upgrade'), { skillId, downloadUrl }),
    confirmInstall: (pendingId, action) => call(m('skills.confirmInstall'), { pendingId, action }),
    getRoot: () => call(m('skills.getRoot')),
    autoRoutingPrompt: () => call(m('skills.autoRoutingPrompt')),
    getConfig: (skillId) => call(m('skills.getConfig'), { skillId }),
    setConfig: (skillId, config) => call(m('skills.setConfig'), { skillId, config }),
    testEmailConnectivity: (skillId, config) => call(m('skills.testEmailConnectivity'), { skillId, config }),
    onChanged: (callback) => on(m('skills.changed'), () => callback()),
  },

  mcp: {
    list: () => call(m('mcp.list')),
    create: (data) => call(m('mcp.create'), { data }),
    update: (id, data) => call(m('mcp.update'), { id, data }),
    delete: (id) => call(m('mcp.delete'), { id }),
    setEnabled: (options) => call(m('mcp.setEnabled'), options),
    fetchMarketplace: () => call(m('mcp.fetchMarketplace')),
    refreshBridge: () => call(m('mcp.refreshBridge')),
    onBridgeSyncStart: (callback) => on(m('mcp.bridge.syncStart'), () => callback()),
    onBridgeSyncDone: (callback) => on(m('mcp.bridge.syncDone'), (data) => callback(data as any)),
  },

  agents: {
    list: () => call(m('agents.list')),
    get: (id) => call(m('agents.get'), { id }),
    create: (request) => call(m('agents.create'), request),
    update: (id, updates) => call(m('agents.update'), { id, updates }),
    delete: (id) => call(m('agents.delete'), { id }),
    presets: () => call(m('agents.presets')),
    addPreset: (presetId) => call(m('agents.addPreset'), { presetId }),
  },

  api: {
    fetch: (options) => call(m('api.fetch'), options),
    stream: (options) => call(m('api.stream'), options),
    cancelStream: (requestId) => call(m('api.cancelStream'), { requestId }),
    onStreamData: (requestId, callback) => on(m(`api.stream.${requestId}.data`), callback),
    onStreamDone: (requestId, callback) => on(m(`api.stream.${requestId}.done`), callback),
    onStreamError: (requestId, callback) => on(m(`api.stream.${requestId}.error`), callback),
    onStreamAbort: (requestId, callback) => on(m(`api.stream.${requestId}.abort`), callback),
  },

  getApiConfig: () => call(m('getApiConfig')),
  checkApiConfig: (options) => call(m('checkApiConfig'), options ?? {}),
  saveApiConfig: (config) => call(m('saveApiConfig'), config),
  generateSessionTitle: (userInput) => call(m('generateSessionTitle'), { userInput }),
  getRecentCwds: (limit) => call(m('getRecentCwds'), { limit }),

  openclaw: {
    engine: {
      getStatus: () => call(m('openclaw.engine.getStatus')),
      install: () => call(m('openclaw.engine.install')),
      retryInstall: () => call(m('openclaw.engine.retryInstall')),
      restartGateway: () => call(m('openclaw.engine.restartGateway')),
      onProgress: (callback) => on(m('openclaw.engine.progress'), (status) => callback(status as any)),
    },
  },

  ipcRenderer: {
    send: (channel: string, ...args: any[]) => {
      notify(m('ipcRenderer.send'), { channel, args });
    },
    on: (channel: string, func: (...args: any[]) => void) => {
      // Allow backend to publish either raw `channel` OR prefixed `electron.ipc.<channel>`.
      const unsubA = on(channel, (payload) => func(...(Array.isArray(payload) ? payload : [payload])));
      const unsubB = on(m(`ipc.${channel}`), (payload) => func(...(Array.isArray(payload) ? payload : [payload])));
      return () => { unsubA(); unsubB(); };
    },
  },

  window: {
    minimize: () => { notify(m('window.minimize')); },
    toggleMaximize: () => { notify(m('window.toggleMaximize')); },
    close: () => { notify(m('window.close')); },
    isMaximized: async () => {
      try {
        return await call<boolean>(m('window.isMaximized'));
      } catch {
        return false;
      }
    },
    showSystemMenu: (position) => { notify(m('window.showSystemMenu'), position); },
    onStateChanged: (callback) => on(m('window.stateChanged'), (state) => callback(state as any)),
  },

  cowork: {
    startSession: (options) => call(m('cowork.startSession'), options),
    continueSession: (options) => call(m('cowork.continueSession'), options),
    stopSession: (sessionId) => call(m('cowork.stopSession'), { sessionId }),
    deleteSession: (sessionId) => call(m('cowork.deleteSession'), { sessionId }),
    deleteSessions: (sessionIds) => call(m('cowork.deleteSessions'), { sessionIds }),
    setSessionPinned: (options) => call(m('cowork.setSessionPinned'), options),
    renameSession: (options) => call(m('cowork.renameSession'), options),
    getSession: (sessionId) => call(m('cowork.getSession'), { sessionId }),
    remoteManaged: (sessionId) => call(m('cowork.remoteManaged'), { sessionId }),
    listSessions: (agentId) => call(m('cowork.listSessions'), { agentId }),
    exportResultImage: (options) => call(m('cowork.exportResultImage'), options),
    captureImageChunk: (options) => call(m('cowork.captureImageChunk'), options),
    saveResultImage: (options) => call(m('cowork.saveResultImage'), options),
    exportSessionText: (options) => call(m('cowork.exportSessionText'), options),
    respondToPermission: (options) => call(m('cowork.respondToPermission'), options),
    getConfig: () => call(m('cowork.getConfig')),
    setConfig: (config) => call(m('cowork.setConfig'), config),
    listMemoryEntries: (input) => call(m('cowork.listMemoryEntries'), input),
    createMemoryEntry: (input) => call(m('cowork.createMemoryEntry'), input),
    updateMemoryEntry: (input) => call(m('cowork.updateMemoryEntry'), input),
    deleteMemoryEntry: (input) => call(m('cowork.deleteMemoryEntry'), input),
    getMemoryStats: () => call(m('cowork.getMemoryStats')),
    readBootstrapFile: (filename) => call(m('cowork.readBootstrapFile'), { filename }),
    writeBootstrapFile: (filename, content) => call(m('cowork.writeBootstrapFile'), { filename, content }),
    onStreamMessage: (callback) => on(m('cowork.streamMessage'), (data) => callback(data as any)),
    onStreamMessageUpdate: (callback) => on(m('cowork.streamMessageUpdate'), (data) => callback(data as any)),
    onStreamPermission: (callback) => on(m('cowork.streamPermission'), (data) => callback(data as any)),
    onStreamPermissionDismiss: (callback) => on(m('cowork.streamPermissionDismiss'), (data) => callback(data as any)),
    onStreamComplete: (callback) => on(m('cowork.streamComplete'), (data) => callback(data as any)),
    onStreamError: (callback) => on(m('cowork.streamError'), (data) => callback(data as any)),
    onSessionsChanged: (callback) => on(m('cowork.sessionsChanged'), () => callback()),
  },

  dialog: {
    selectDirectory: () => call(m('dialog.selectDirectory')),
    selectFile: (options) => call(m('dialog.selectFile'), options ?? {}),
    selectFiles: (options) => call(m('dialog.selectFiles'), options ?? {}),
    saveInlineFile: (options) => call(m('dialog.saveInlineFile'), options),
    readFileAsDataUrl: (filePath) => call(m('dialog.readFileAsDataUrl'), { filePath }),
  },

  shell: {
    openPath: (filePath) => call(m('shell.openPath'), { filePath }),
    showItemInFolder: (filePath) => call(m('shell.showItemInFolder'), { filePath }),
    openExternal: (url) => call(m('shell.openExternal'), { url }),
  },

  autoLaunch: {
    get: () => call(m('autoLaunch.get')),
    set: (enabled) => call(m('autoLaunch.set'), { enabled }),
  },

  preventSleep: {
    get: () => call(m('preventSleep.get')),
    set: (enabled) => call(m('preventSleep.set'), { enabled }),
  },

  appInfo: {
    getVersion: () => call(m('appInfo.getVersion')),
    getSystemLocale: () => call(m('appInfo.getSystemLocale')),
  },

  appUpdate: {
    download: (url) => call(m('appUpdate.download'), { url }),
    cancelDownload: () => call(m('appUpdate.cancelDownload')),
    install: (filePath) => call(m('appUpdate.install'), { filePath }),
    onDownloadProgress: (callback) => on(m('appUpdate.downloadProgress'), (data) => callback(data as any)),
  },

  log: {
    getPath: () => call(m('log.getPath')),
    openFolder: () => call(m('log.openFolder')),
    exportZip: () => call(m('log.exportZip')),
  },

  im: {
    getConfig: () => call(m('im.getConfig')),
    setConfig: (config, options) => call(m('im.setConfig'), { config, options }),
    syncConfig: () => call(m('im.syncConfig')),
    startGateway: (platform) => call(m('im.startGateway'), { platform }),
    stopGateway: (platform) => call(m('im.stopGateway'), { platform }),
    testGateway: (platform, configOverride) => call(m('im.testGateway'), { platform, configOverride }),
    getStatus: () => call(m('im.getStatus')),
    getLocalIp: () => call(m('im.getLocalIp')),
    getOpenClawConfigSchema: () => call(m('im.getOpenClawConfigSchema')),
    weixinQrLoginStart: () => call(m('im.weixinQrLoginStart')),
    weixinQrLoginWait: (accountId) => call(m('im.weixinQrLoginWait'), { accountId }),
    listPairingRequests: (platform) => call(m('im.listPairingRequests'), { platform }),
    approvePairingCode: (platform, code) => call(m('im.approvePairingCode'), { platform, code }),
    rejectPairingRequest: (platform, code) => call(m('im.rejectPairingRequest'), { platform, code }),
    addQQInstance: (name) => call(m('im.addQQInstance'), { name }),
    deleteQQInstance: (instanceId) => call(m('im.deleteQQInstance'), { instanceId }),
    setQQInstanceConfig: (instanceId, config, options) => call(m('im.setQQInstanceConfig'), { instanceId, config, options }),
    addFeishuInstance: (name) => call(m('im.addFeishuInstance'), { name }),
    deleteFeishuInstance: (instanceId) => call(m('im.deleteFeishuInstance'), { instanceId }),
    setFeishuInstanceConfig: (instanceId, config, options) => call(m('im.setFeishuInstanceConfig'), { instanceId, config, options }),
    addDingTalkInstance: (name) => call(m('im.addDingTalkInstance'), { name }),
    deleteDingTalkInstance: (instanceId) => call(m('im.deleteDingTalkInstance'), { instanceId }),
    setDingTalkInstanceConfig: (instanceId, config, options) => call(m('im.setDingTalkInstanceConfig'), { instanceId, config, options }),
    onStatusChange: (callback) => on(m('im.statusChange'), (status) => callback(status as any)),
    onMessageReceived: (callback) => on(m('im.messageReceived'), (message) => callback(message as any)),
  },

  // Keep the remaining large groups typed but implemented as passthrough.
  scheduledTasks: new Proxy({}, {
    get: (_t, prop: string) => (...args: any[]) => call(m(`scheduledTasks.${prop}`), { args }),
  }) as any,
  permissions: new Proxy({}, {
    get: (_t, prop: string) => (...args: any[]) => call(m(`permissions.${prop}`), { args }),
  }) as any,
  enterprise: {
    getConfig: () => call(m('enterprise.getConfig')),
  },
  networkStatus: {
    send: (status) => notify(m('networkStatus.send'), { status }),
  },
  auth: {
    login: (loginUrl?: string) => call(m('auth.login'), { loginUrl }),
    exchange: (code: string) => call(m('auth.exchange'), { code }),
    getUser: () => call(m('auth.getUser')),
    getQuota: () => call(m('auth.getQuota')),
    logout: () => call(m('auth.logout')),
    refreshToken: () => call(m('auth.refreshToken')),
    getAccessToken: () => call(m('auth.getAccessToken')),
    getModels: () => call(m('auth.getModels')),
    getProfileSummary: () => call(m('auth.getProfileSummary')),
    onCallback: (callback: (data: { code: string }) => void) => on(m('auth.callback'), (data) => callback(data as any)),
    onQuotaChanged: (callback: () => void) => on(m('auth.quotaChanged'), () => callback()),
  } as any,
  qwen: {
    oauthLogin: () => call(m('qwen.oauthLogin')),
    oauthRefresh: (refreshToken: string) => call(m('qwen.oauthRefresh'), { refreshToken }),
    onOAuthProgress: (callback: (message: string) => void) => on(m('qwen.oauthProgress'), (message) => callback(message as any)),
  } as any,
  feishu: new Proxy({}, {
    get: (_t, prop: string) => call(m(`feishu.${prop}`)),
  }) as any,
  githubCopilot: new Proxy({}, {
    get: (_t, prop: string) => (...args: any[]) => call(m(`githubCopilot.${prop}`), { args }),
  }) as any,
};

