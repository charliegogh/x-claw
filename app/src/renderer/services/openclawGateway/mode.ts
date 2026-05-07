import { loadGatewaySettings } from '../gateway/gatewaySettings';

/**
 * Heuristic: the default OpenClaw gateway listens on 18789 and uses the frame protocol
 * (req/res/event). This web build targets that gateway.
 */
export function isOpenClawGatewayMode(): boolean {
  try {
    const { wsUrl } = loadGatewaySettings();
    const u = wsUrl.trim();
    if (!u) return false;
    // Normalize: ws://host:port or wss://...
    if (!u.startsWith('ws://') && !u.startsWith('wss://')) return false;
    return u.includes(':18789');
  } catch {
    return false;
  }
}

