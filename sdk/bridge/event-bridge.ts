import {
  DEFAULT_IFRAME_SELECTOR,
  DEFAULT_REQUEST_TIMEOUT,
  DEFAULT_TARGET_ORIGIN,
  DEFAULT_TIMEOUT_MESSAGE,
} from './constants';
import type {
  BridgeAction,
  BridgeListener,
  BridgeOptions,
  BridgePacket,
  BridgeRequestOptions,
  BridgeTimeoutResult,
  PendingEntry,
} from './types';
import { createRequestId, resolveIframeWindow } from './utils';

export class EventBridge {
  private readonly listeners = new Map<string, Set<BridgeListener>>();
  private readonly pending = new Map<string, PendingEntry>();
  private readonly iframeSelector: string;
  private readonly requestTimeout: number;
  private readonly targetOrigin: string;
  private isDestroyed = false;
  private readonly messageHandler: (event: MessageEvent) => void;

  constructor(options: BridgeOptions = {}) {
    this.targetOrigin = options.targetOrigin ?? DEFAULT_TARGET_ORIGIN;
    this.iframeSelector = options.iframeSelector ?? DEFAULT_IFRAME_SELECTOR;
    this.requestTimeout = options.requestTimeout ?? DEFAULT_REQUEST_TIMEOUT;

    this.messageHandler = (event) => {
      void this.handleMessage(event);
    };

    window.addEventListener('message', this.messageHandler);
  }

  $on<T = unknown, R = unknown>(message: string, listener: BridgeListener<T, R>): void {
    if (this.isDestroyed) {
      return;
    }

    if (!this.listeners.has(message)) {
      this.listeners.set(message, new Set());
    }

    this.listeners.get(message)!.add(listener as BridgeListener);
  }

  $off<T = unknown, R = unknown>(message: string, listener?: BridgeListener<T, R>): void {
    const bucket = this.listeners.get(message);
    if (!bucket) {
      return;
    }

    if (listener) {
      bucket.delete(listener as BridgeListener);
      if (bucket.size === 0) {
        this.listeners.delete(message);
      }
      return;
    }

    this.listeners.delete(message);
  }

  $broadcast<T = unknown, R = unknown>(
    message: string,
    params?: T,
    options?: BridgeRequestOptions
  ): Promise<R | BridgeTimeoutResult> {
    return this.send<R>(message, params, 'dispatch', options);
  }

  $dispatch<T = unknown, R = unknown>(
    message: string,
    params?: T,
    options?: BridgeRequestOptions
  ): Promise<R | BridgeTimeoutResult> {
    return this.send<R>(message, params, 'broadcast', options);
  }

  destroy(): void {
    if (this.isDestroyed) {
      return;
    }

    this.isDestroyed = true;
    window.removeEventListener('message', this.messageHandler);

    for (const [requestId, entry] of this.pending.entries()) {
      clearTimeout(entry.timeoutId);
      entry.reject(new Error(`EventBridge destroyed before reply: ${requestId}`));
    }

    this.pending.clear();
    this.listeners.clear();
  }

  private send<R>(
    message: string,
    params: unknown,
    action: BridgeAction,
    options?: BridgeRequestOptions
  ): Promise<R | BridgeTimeoutResult> {
    const requestId = createRequestId();
    const timeout = options?.timeout ?? this.requestTimeout;
    const targetWindow = this.resolveTargetWindow(action);
    const packet: BridgePacket = {
      message,
      params,
      action,
      requestId,
      isReply: false,
    };

    if (!targetWindow) {
      return Promise.reject(new Error(`EventBridge target window not found for action: ${action}`));
    }

    return new Promise<R | BridgeTimeoutResult>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        this.pending.delete(requestId);
        resolve({
          code: -1,
          message: DEFAULT_TIMEOUT_MESSAGE,
        });
      }, timeout);

      this.pending.set(requestId, { resolve, reject, timeoutId });

      try {
        targetWindow.postMessage(packet, this.targetOrigin);
      } catch (error) {
        clearTimeout(timeoutId);
        this.pending.delete(requestId);
        reject(error);
      }
    });
  }

  private async handleMessage(event: MessageEvent): Promise<void> {
    if (this.isDestroyed) {
      return;
    }

    const packet = event.data as BridgePacket | undefined;
    if (!packet || !packet.message || !packet.action || !packet.requestId) {
      return;
    }

    if (packet.isReply) {
      this.resolvePending(packet.requestId, packet.params);
      return;
    }

    const result = await this.runListeners(packet.message, packet.params);
    const reply: BridgePacket = {
      message: packet.message,
      params: result,
      action: packet.action === 'broadcast' ? 'dispatch' : 'broadcast',
      requestId: packet.requestId,
      isReply: true,
    };

    const targetWindow = this.resolveTargetWindow(reply.action);
    targetWindow?.postMessage(reply, this.targetOrigin);
  }

  private resolvePending(requestId: string, payload: unknown): void {
    const entry = this.pending.get(requestId);
    if (!entry) {
      return;
    }

    clearTimeout(entry.timeoutId);
    this.pending.delete(requestId);
    entry.resolve(payload);
  }

  private async runListeners(message: string, params: unknown): Promise<unknown> {
    const bucket = this.listeners.get(message);
    if (!bucket || bucket.size === 0) {
      return undefined;
    }

    const results = await Promise.allSettled(
      [...bucket].map((listener) => Promise.resolve(listener(params)))
    );

    for (const result of results) {
      if (result.status === 'fulfilled' && typeof result.value !== 'undefined') {
        return result.value;
      }
    }

    return undefined;
  }

  private resolveTargetWindow(action: BridgeAction): Window | null {
    if (action === 'dispatch') {
      return resolveIframeWindow(this.iframeSelector);
    }

    return window.parent ?? null;
  }
}
