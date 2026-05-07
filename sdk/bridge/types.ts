export type BridgeAction = 'broadcast' | 'dispatch';

export type BridgeListener<T = unknown, R = unknown> = (payload?: T) => R | Promise<R>;

export interface PendingEntry {
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
  timeoutId: ReturnType<typeof setTimeout>;
}

export interface BridgePacket<T = unknown> {
  message: string;
  params?: T;
  action: BridgeAction;
  requestId: string;
  isReply?: boolean;
}

export interface BridgeOptions {
  targetOrigin?: string;
  iframeSelector?: string;
  requestTimeout?: number;
}

export interface BridgeRequestOptions {
  timeout?: number;
}

export interface BridgeTimeoutResult {
  code: -1;
  message: string;
}

export interface BridgeLike {
  $on: <T = unknown, R = unknown>(message: string, listener: BridgeListener<T, R>) => void;
  $off: <T = unknown, R = unknown>(message: string, listener?: BridgeListener<T, R>) => void;
  $broadcast: <T = unknown, R = unknown>(message: string, params?: T, options?: BridgeRequestOptions) => Promise<R | BridgeTimeoutResult>;
  $dispatch: <T = unknown, R = unknown>(message: string, params?: T, options?: BridgeRequestOptions) => Promise<R | BridgeTimeoutResult>;
  destroy: () => void;
}
