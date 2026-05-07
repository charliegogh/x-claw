import { buildDeviceAuthPayloadV3 } from './deviceAuth';
import {
  loadOrCreateDeviceIdentity,
  publicKeyRawBase64UrlFromSpki,
  signDevicePayloadUtf8,
  type WebDeviceIdentity,
} from './deviceIdentity.web';
import {
  GATEWAY_CLIENT_CAPS,
  GATEWAY_CLIENT_IDS,
  GATEWAY_CLIENT_MODES,
  PROTOCOL_VERSION,
} from './protocolConstants';

export type GatewayEventFrame = {
  type: 'event';
  event: string;
  payload?: unknown;
  seq?: number;
};

type HelloOk = Record<string, unknown>;

type GatewayClientOptions = {
  url: string;
  token: string;
  clientDisplayName?: string;
  clientVersion?: string;
  platform?: string;
  mode?: string;
  role?: string;
  scopes?: string[];
  caps?: string[];
  connectChallengeTimeoutMs?: number;
  requestTimeoutMs?: number;
  onHelloOk?: (hello: HelloOk) => void;
  onConnectError?: (err: Error) => void;
  onClose?: (code: number, reason: string) => void;
  onEvent?: (evt: GatewayEventFrame) => void;
};

type Pending = {
  resolve: (value: unknown) => void;
  reject: (err: unknown) => void;
  expectFinal: boolean;
  timeout: ReturnType<typeof setTimeout> | null;
};

export class GatewayClientRequestError extends Error {
  readonly gatewayCode: string;
  readonly details?: unknown;

  constructor(error: { code?: string; message?: string; details?: unknown }) {
    super(error.message ?? 'gateway request failed');
    this.name = 'GatewayClientRequestError';
    this.gatewayCode = error.code ?? 'UNAVAILABLE';
    this.details = error.details;
  }
}

export class BrowserGatewayClient {
  private ws: WebSocket | null = null;
  private opts: GatewayClientOptions;
  private pending = new Map<string, Pending>();
  private connectNonce: string | null = null;
  private connectSent = false;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private socketOpened = false;
  private identity: WebDeviceIdentity | null = null;
  private readonly requestTimeoutMs: number;
  private connectReady:
    | {
        promise: Promise<void>;
        resolve: () => void;
        reject: (err: Error) => void;
        settled: boolean;
      }
    | null = null;

  constructor(opts: GatewayClientOptions) {
    this.opts = opts;
    this.requestTimeoutMs =
      typeof opts.requestTimeoutMs === 'number' && Number.isFinite(opts.requestTimeoutMs)
        ? Math.max(1, Math.min(Math.floor(opts.requestTimeoutMs), 2_147_483_647))
        : 30_000;
  }

  start(): Promise<void> {
    this.connectNonce = null;
    this.connectSent = false;
    this.connectReady = this.createConnectReady();
    const url = this.opts.url;
    const ws = new WebSocket(url);
    this.ws = ws;
    this.socketOpened = false;

    ws.onopen = () => {
      this.socketOpened = true;
      this.beginPreauthHandshake();
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') this.handleMessage(ev.data);
    };
    ws.onclose = (ev) => {
      const reasonText = ev.reason || '';
      if (this.ws === ws) this.ws = null;
      this.socketOpened = false;
      this.rejectConnectReady(new Error(`gateway closed (${ev.code}): ${reasonText}`));
      this.flushPendingErrors(new Error(`gateway closed (${ev.code}): ${reasonText}`));
      this.opts.onClose?.(ev.code, reasonText);
    };
    ws.onerror = () => {
      if (!this.connectSent) {
        const err = new Error('WebSocket error');
        this.rejectConnectReady(err);
        this.opts.onConnectError?.(err);
      }
    };
    return this.connectReady.promise;
  }

  stop(): void {
    this.clearConnectChallengeTimeout();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.rejectConnectReady(new Error('gateway client stopped'));
    this.flushPendingErrors(new Error('gateway client stopped'));
  }

  isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN && this.connectSent;
  }

  async request<T = Record<string, unknown>>(
    method: string,
    params?: unknown,
    opts?: { expectFinal?: boolean; timeoutMs?: number | null },
  ): Promise<T> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('gateway not connected');
    }
    const id = crypto.randomUUID();
    const frame = { type: 'req' as const, id, method, params };
    const expectFinal = opts?.expectFinal === true;
    const timeoutMs =
      opts?.timeoutMs === null
        ? null
        : typeof opts?.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs)
          ? Math.max(1, Math.min(Math.floor(opts.timeoutMs), 2_147_483_647))
          : expectFinal
            ? null
            : this.requestTimeoutMs;

    const p = new Promise<T>((resolve, reject) => {
      const timeout =
        timeoutMs === null
          ? null
          : setTimeout(() => {
              this.pending.delete(id);
              reject(new Error(`gateway request timeout for ${method}`));
            }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => resolve(v as T),
        reject,
        expectFinal,
        timeout,
      });
    });
    this.ws.send(JSON.stringify(frame));
    return p;
  }

  private shouldDebugStream(): boolean {
    try {
      return localStorage.getItem('openclaw:debugStream') === '1';
    } catch {
      return false;
    }
  }

  private flushPendingErrors(err: Error): void {
    for (const [, p] of this.pending) {
      if (p.timeout) clearTimeout(p.timeout);
      p.reject(err);
    }
    this.pending.clear();
  }

  private createConnectReady(): {
    promise: Promise<void>;
    resolve: () => void;
    reject: (err: Error) => void;
    settled: boolean;
  } {
    let resolveRef!: () => void;
    let rejectRef!: (err: Error) => void;
    const state = {
      promise: new Promise<void>((resolve, reject) => {
        resolveRef = resolve;
        rejectRef = reject;
      }),
      resolve: () => {
        if (state.settled) return;
        state.settled = true;
        resolveRef();
      },
      reject: (err: Error) => {
        if (state.settled) return;
        state.settled = true;
        rejectRef(err);
      },
      settled: false,
    };
    return state;
  }

  private resolveConnectReady(): void {
    this.connectReady?.resolve();
  }

  private rejectConnectReady(err: Error): void {
    this.connectReady?.reject(err);
  }

  private clearConnectChallengeTimeout(): void {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private armConnectChallengeTimeout(): void {
    const connectChallengeTimeoutMs =
      typeof this.opts.connectChallengeTimeoutMs === 'number' && Number.isFinite(this.opts.connectChallengeTimeoutMs)
        ? Math.max(1000, this.opts.connectChallengeTimeoutMs)
        : 30_000;
    this.clearConnectChallengeTimeout();
    const armedAt = Date.now();
    this.connectTimer = setTimeout(() => {
      if (this.connectSent || this.ws?.readyState !== WebSocket.OPEN) return;
      const elapsedMs = Date.now() - armedAt;
      this.opts.onConnectError?.(
        new Error(`gateway connect challenge timeout (waited ${elapsedMs}ms, limit ${connectChallengeTimeoutMs}ms)`),
      );
      this.closeSocket('connect challenge timeout');
    }, connectChallengeTimeoutMs);
  }

  private closeSocket(reason: string): void {
    // Browser WebSocket clients may only send close code 1000 or 3000-4999.
    // Use a private application code for policy/handshake failures.
    this.ws?.close(4008, reason);
  }

  private beginPreauthHandshake(): void {
    if (this.connectSent) return;
    if (this.connectNonce && !this.connectSent) {
      void this.sendConnect();
      return;
    }
    this.armConnectChallengeTimeout();
  }

  private async sendConnect(): Promise<void> {
    if (this.connectSent) return;
    const nonce = (this.connectNonce ?? '').trim();
    if (!nonce) {
      this.opts.onConnectError?.(new Error('gateway connect challenge missing nonce'));
      this.closeSocket('connect challenge missing nonce');
      return;
    }
    this.connectSent = true;
    this.clearConnectChallengeTimeout();

    if (!this.identity) {
      this.identity = await loadOrCreateDeviceIdentity();
    }
    const id = this.identity;
    const role = this.opts.role ?? 'operator';
    const scopes = this.opts.scopes?.length ? this.opts.scopes : ['operator.admin'];
    const signedAtMs = Date.now();
    const authToken = this.opts.token;
    const payload = buildDeviceAuthPayloadV3({
      deviceId: id.deviceId,
      clientId: GATEWAY_CLIENT_IDS.CONTROL_UI,
      clientMode: this.opts.mode ?? GATEWAY_CLIENT_MODES.UI,
      role,
      scopes,
      signedAtMs,
      token: authToken ?? null,
      nonce,
      platform: this.opts.platform ?? 'web',
      deviceFamily: 'browser',
    });
    const signature = await signDevicePayloadUtf8(id.privateKeyPkcs8, payload);
    const publicKey = publicKeyRawBase64UrlFromSpki(id.publicKeySpki);

    const params = {
      minProtocol: PROTOCOL_VERSION,
      maxProtocol: PROTOCOL_VERSION,
      client: {
        id: GATEWAY_CLIENT_IDS.CONTROL_UI,
        displayName: this.opts.clientDisplayName ?? 'OpenClaw Control UI',
        version: this.opts.clientVersion ?? '1.0.0',
        platform: this.opts.platform ?? 'web',
        deviceFamily: 'browser',
        mode: this.opts.mode ?? GATEWAY_CLIENT_MODES.UI,
      },
      caps: Array.isArray(this.opts.caps) ? this.opts.caps : [GATEWAY_CLIENT_CAPS.TOOL_EVENTS],
      auth: { token: authToken },
      role,
      scopes,
      device: {
        id: id.deviceId,
        publicKey,
        signature,
        signedAt: signedAtMs,
        nonce,
      },
      locale: typeof navigator !== 'undefined' ? navigator.language : 'en-US',
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'lobsterai-web',
    };

    try {
      const helloOk = await this.request<HelloOk>('connect', params, { timeoutMs: null });
      this.resolveConnectReady();
      this.opts.onHelloOk?.(helloOk);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.rejectConnectReady(error);
      this.opts.onConnectError?.(error);
      this.closeSocket('connect failed');
    }
  }

  private handleMessage(raw: string): void {
    // console.log('对话handleMessage的raw:', raw);
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed.type === 'event') {
        const evt = parsed as unknown as GatewayEventFrame;

        if (evt.event === 'connect.challenge') {
          const p = evt.payload as { nonce?: string } | undefined;
          const n = p && typeof p.nonce === 'string' ? p.nonce.trim() : '';
          if (!n) {
            this.opts.onConnectError?.(new Error('gateway connect challenge missing nonce'));
            this.closeSocket('connect challenge missing nonce');
            return;
          }
          this.connectNonce = n;
          if (this.socketOpened) void this.sendConnect();
          return;
        }
        if (this.shouldDebugStream() && evt.event === 'chat') {
          
        
          const payload = evt.payload as Record<string, unknown> | undefined;
          const state = payload && typeof payload.state === 'string' ? payload.state : '';
          const runId = payload && typeof payload.runId === 'string' ? payload.runId : '';
          const sessionKey = payload && typeof payload.sessionKey === 'string' ? payload.sessionKey : '';
          // Avoid dumping full payload; preview only.
          console.log('[Gateway-DIAG] ws event chat', {
            state,
            runId,
            sessionKey,
            rawLen: raw.length,
            rawPreview: raw.slice(0, 360),
          });
        }
        this.opts.onEvent?.(evt);
        return;
      }
      if (parsed.type === 'res') {
        const id = typeof parsed.id === 'string' ? parsed.id : '';
        const pending = id ? this.pending.get(id) : undefined;
        if (!pending) return;
        const ok = parsed.ok === true;
        if (ok) {
          const payload = parsed.payload;
          const st = pending.expectFinal
            && payload
            && typeof payload === 'object'
            && (payload as { status?: string }).status === 'accepted';
          if (pending.expectFinal && st) return;
          this.pending.delete(id);
          if (pending.timeout) clearTimeout(pending.timeout);
          pending.resolve(payload);
        } else {
          const errObj = parsed.error as { code?: string; message?: string; details?: unknown } | undefined;
          this.pending.delete(id);
          if (pending.timeout) clearTimeout(pending.timeout);
          pending.reject(
            new GatewayClientRequestError({
              code: errObj?.code,
              message: errObj?.message ?? 'unknown error',
              details: errObj?.details,
            }),
          );
        }
      }
    } catch {
      // ignore parse errors
    }
  }
}

