import { BrowserGatewayClient, type GatewayEventFrame } from '../openclawGateway/browserGatewayClient';
import { loadGatewaySettings } from './gatewaySettings';
import { GATEWAY_CLIENT_CAPS, GATEWAY_CLIENT_MODES } from '../openclawGateway/protocolConstants';

type Listener = (evt: GatewayEventFrame) => void;

class OpenClawTransport {
  private client: BrowserGatewayClient | null = null;
  private started = false;
  private listeners = new Set<Listener>();
  private startPromise: Promise<void> | null = null;

  private buildClient(): BrowserGatewayClient {
    const { wsUrl, token } = loadGatewaySettings();
    const url = wsUrl.trim();
    const t = token.trim();
    if (!url) {
      throw new Error('Missing gateway wsUrl');
    }
    if (!t) {
      throw new Error('Missing gateway token');
    }
    return new BrowserGatewayClient({
      url,
      token: t,
      clientDisplayName: 'Yanxue transport',
      clientVersion: '1.0.0',
      platform: 'web',
      mode: GATEWAY_CLIENT_MODES.UI,
      role: 'operator',
      scopes: ['operator.admin'],
      caps: [GATEWAY_CLIENT_CAPS.TOOL_EVENTS],
      onEvent: (evt) => {
        this.listeners.forEach((fn) => fn(evt));
      },
    });
  }

  async ensureStarted(): Promise<void> {
    if (this.started) return;
    if (this.startPromise) {
      await this.startPromise;
      return;
    }
    this.client?.stop();
    this.client = this.buildClient();
    this.startPromise = this.client.start();
    try {
      await this.startPromise;
      this.started = true;
    } finally {
      this.startPromise = null;
    }
  }

  stop(): void {
    this.client?.stop();
    this.client = null;
    this.started = false;
    this.startPromise = null;
  }

  onEvent(cb: Listener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async request<T = unknown>(method: string, params?: unknown): Promise<T> {
    await this.ensureStarted();
    if (!this.client) throw new Error('Gateway client not available');
    return await this.client.request<T>(method, params);
  }
}

export const openclawTransport = new OpenClawTransport();

