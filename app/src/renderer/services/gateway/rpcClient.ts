import { eventBus } from './eventBus';
import { GatewayEvent, JsonRpcVersion } from './constants';

type JsonRpcId = string;

export type JsonRpcRequest = {
  jsonrpc: typeof JsonRpcVersion;
  id: JsonRpcId;
  method: string;
  params?: unknown;
};

export type JsonRpcNotification = {
  jsonrpc: typeof JsonRpcVersion;
  method: string;
  params?: unknown;
};

export type JsonRpcSuccess = {
  jsonrpc: typeof JsonRpcVersion;
  id: JsonRpcId;
  result: unknown;
};

export type JsonRpcErrorObject = {
  code: number;
  message: string;
  data?: unknown;
};

export type JsonRpcError = {
  jsonrpc: typeof JsonRpcVersion;
  id: JsonRpcId;
  error: JsonRpcErrorObject;
};

type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcSuccess | JsonRpcError;

const DEFAULT_WS_URL = 'ws://127.0.0.1:18789';

type Pending = {
  resolve: (value: any) => void;
  reject: (reason: any) => void;
  timeoutId: number | null;
};

export class JsonRpcClient {
  private ws: WebSocket | null = null;
  private wsUrl: string;
  /** Optional bearer token sent as `token` query parameter on the WebSocket URL (browser cannot set WS headers). */
  private authToken: string | null = null;
  private pending = new Map<JsonRpcId, Pending>();
  private connectPromise: Promise<void> | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempts = 0;
  private closedByUser = false;

  constructor(wsUrl: string = DEFAULT_WS_URL) {
    this.wsUrl = wsUrl.trim() || DEFAULT_WS_URL;
  }

  setUrl(wsUrl: string): void {
    const next = (wsUrl || '').trim() || DEFAULT_WS_URL;
    this.wsUrl = next;
  }

  getUrl(): string {
    return this.wsUrl;
  }

  setToken(token: string | null | undefined): void {
    const t = (token ?? '').trim();
    this.authToken = t.length > 0 ? t : null;
  }

  getToken(): string | null {
    return this.authToken;
  }

  /** Base WebSocket URL plus optional `token` query (for display/debug). */
  getEffectiveWsUrl(): string {
    return this.buildConnectUrl();
  }

  private buildConnectUrl(): string {
    const base = this.wsUrl.trim() || DEFAULT_WS_URL;
    if (!this.authToken) return base;
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}token=${encodeURIComponent(this.authToken)}`;
  }

  isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  async connect(): Promise<void> {
    if (this.isConnected()) return;
    if (this.connectPromise) return this.connectPromise;

    this.closedByUser = false;
    const connectUrl = this.buildConnectUrl();
    this.connectPromise = new Promise<void>((resolve, reject) => {
      try {
        const ws = new WebSocket(connectUrl);
        this.ws = ws;

        ws.onopen = () => {
          this.reconnectAttempts = 0;
          eventBus.emit(GatewayEvent.Connected, { url: this.wsUrl });
          resolve();
        };

        ws.onmessage = (evt) => {
          this.handleMessage(evt.data);
        };

        ws.onerror = () => {
          // onclose will handle reconnection
        };

        ws.onclose = () => {
          this.ws = null;
          eventBus.emit(GatewayEvent.Disconnected, { url: this.wsUrl });
          if (!this.closedByUser) {
            this.scheduleReconnect();
          }
        };
      } catch (error) {
        reject(error);
      }
    }).finally(() => {
      this.connectPromise = null;
    });

    return this.connectPromise;
  }

  disconnect(): void {
    this.closedByUser = true;
    if (this.reconnectTimer != null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }

  async call<T = unknown>(
    method: string,
    params?: unknown,
    options?: { timeoutMs?: number }
  ): Promise<T> {
    await this.connect();
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      throw new Error('Gateway is not connected');
    }

    const id = this.nextId();
    const request: JsonRpcRequest = { jsonrpc: JsonRpcVersion, id, method, params };

    const timeoutMs = options?.timeoutMs ?? 30_000;
    const payload = JSON.stringify(request);

    return new Promise<T>((resolve, reject) => {
      const pending: Pending = { resolve, reject, timeoutId: null };
      if (timeoutMs > 0) {
        pending.timeoutId = window.setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`JSON-RPC timeout after ${timeoutMs}ms: ${method}`));
        }, timeoutMs);
      }

      this.pending.set(id, pending);

      try {
        ws.send(payload);
      } catch (error) {
        this.pending.delete(id);
        if (pending.timeoutId != null) window.clearTimeout(pending.timeoutId);
        reject(error);
      }
    });
  }

  notify(method: string, params?: unknown): void {
    // best-effort, do not await connect
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const msg: JsonRpcNotification = { jsonrpc: JsonRpcVersion, method, params };
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // ignore
    }
  }

  private handleMessage(raw: any): void {
    let msg: JsonRpcMessage | null = null;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : String(raw));
    } catch {
      console.warn('[JsonRpcClient] received non-JSON message, ignored');
      return;
    }

    if (!msg || (msg as any).jsonrpc !== JsonRpcVersion) {
      console.warn('[JsonRpcClient] received invalid JSON-RPC message, ignored');
      return;
    }

    // Notification
    if ((msg as any).id == null && typeof (msg as any).method === 'string') {
      const notification = msg as JsonRpcNotification;
      eventBus.emit(GatewayEvent.Notification, notification);
      eventBus.emit(notification.method, notification.params ?? null);
      return;
    }

    // Response
    const id = (msg as any).id as JsonRpcId | undefined;
    if (!id) return;
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    if (pending.timeoutId != null) window.clearTimeout(pending.timeoutId);

    if ((msg as any).error) {
      const err = msg as JsonRpcError;
      const e = new Error(err.error.message);
      (e as any).code = err.error.code;
      (e as any).data = err.error.data;
      pending.reject(e);
      return;
    }

    pending.resolve((msg as JsonRpcSuccess).result);
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer != null) return;
    const attempt = this.reconnectAttempts++;
    const delay = Math.min(10_000, 300 + attempt * 700);
    eventBus.emit(GatewayEvent.Reconnecting, { url: this.wsUrl, attempt, delayMs: delay });
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect().catch(() => {
        // keep retrying
      });
    }, delay);
  }

  private nextId(): JsonRpcId {
    return `rpc_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  }
}

export const rpcClient = new JsonRpcClient();

