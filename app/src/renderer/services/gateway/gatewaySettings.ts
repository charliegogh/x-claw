import { rpcClient } from './rpcClient';

export const GatewayStorageKey = {
  WsUrl: 'lobsterai.gateway.wsUrl',
  Token: 'lobsterai.gateway.token',
} as const;

const DEFAULT_WS_URL = 'ws://127.0.0.1:18789';
const DEFAULT_TOKEN = '0babec681f3846f0eb4200d2e9087fdb40467e6b4b136ce6';

export function loadGatewaySettings(): { wsUrl: string; token: string } {
  let wsUrl = DEFAULT_WS_URL;
  let token = DEFAULT_TOKEN;
  try {
    const u = localStorage.getItem(GatewayStorageKey.WsUrl);
    if (u?.trim()) wsUrl = u.trim();
    const t = localStorage.getItem(GatewayStorageKey.Token);
    if (t?.trim()) token = t.trim();
  } catch {
    // ignore
  }
  return { wsUrl, token };
}

export function saveGatewaySettings(wsUrl: string, token: string): void {
  try {
    localStorage.setItem(GatewayStorageKey.WsUrl, (wsUrl || '').trim() || DEFAULT_WS_URL);
    localStorage.setItem(GatewayStorageKey.Token, (token || '').trim() || DEFAULT_TOKEN);
  } catch {
    // ignore
  }
}

export function ensureGatewaySettingsDefaults(): { wsUrl: string; token: string } {
  const settings = loadGatewaySettings();
  try {
    if (!localStorage.getItem(GatewayStorageKey.WsUrl)?.trim()) {
      localStorage.setItem(GatewayStorageKey.WsUrl, settings.wsUrl);
    }
    if (!localStorage.getItem(GatewayStorageKey.Token)?.trim()) {
      localStorage.setItem(GatewayStorageKey.Token, settings.token);
    }
  } catch {
    // ignore
  }
  return settings;
}

/**
 * Persist URL and token, apply to the shared client, disconnect, and connect again.
 */
export async function applyGatewaySettingsAndConnect(wsUrl: string, token: string): Promise<void> {
  saveGatewaySettings(wsUrl, token);
  const url = (wsUrl || '').trim() || DEFAULT_WS_URL;
  rpcClient.setUrl(url);
  rpcClient.setToken(token);
  rpcClient.disconnect();
  await rpcClient.connect();
}

/**
 * Load stored settings into `rpcClient` and open the WebSocket (non-throwing; reconnect loop handles failures).
 */
export async function initGatewayConnection(): Promise<void> {
  const { wsUrl, token } = ensureGatewaySettingsDefaults();
  rpcClient.setUrl(wsUrl);
  rpcClient.setToken(token);
  try {
    await rpcClient.connect();
  } catch {
    // reconnect scheduler will retry when applicable
  }
}
