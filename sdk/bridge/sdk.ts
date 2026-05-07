import { EventBridge } from './event-bridge';
import type {
  BridgeLike,
  BridgeListener,
  BridgeOptions,
  BridgeRequestOptions,
  BridgeTimeoutResult,
} from './types';

export class OpenXBridgeSdk implements BridgeLike {
  private static defaultInstance: OpenXBridgeSdk | null = null;

  private readonly bridge: EventBridge;

  constructor(options: BridgeOptions = {}) {
    this.bridge = new EventBridge(options);
  }

  static getDefaultInstance(options: BridgeOptions = {}): OpenXBridgeSdk {
    if (!OpenXBridgeSdk.defaultInstance) {
      OpenXBridgeSdk.defaultInstance = new OpenXBridgeSdk(options);
    }

    return OpenXBridgeSdk.defaultInstance;
  }

  static create(options: BridgeOptions = {}): OpenXBridgeSdk {
    return new OpenXBridgeSdk(options);
  }

  $on<T = unknown, R = unknown>(message: string, listener: BridgeListener<T, R>): void {
    this.bridge.$on(message, listener);
  }

  $off<T = unknown, R = unknown>(message: string, listener?: BridgeListener<T, R>): void {
    this.bridge.$off(message, listener);
  }

  $broadcast<T = unknown, R = unknown>(
    message: string,
    params?: T,
    options?: BridgeRequestOptions
  ): Promise<R | BridgeTimeoutResult> {
    return this.bridge.$broadcast(message, params, options);
  }

  $dispatch<T = unknown, R = unknown>(
    message: string,
    params?: T,
    options?: BridgeRequestOptions
  ): Promise<R | BridgeTimeoutResult> {
    return this.bridge.$dispatch(message, params, options);
  }

  destroy(): void {
    this.bridge.destroy();

    if (OpenXBridgeSdk.defaultInstance === this) {
      OpenXBridgeSdk.defaultInstance = null;
    }
  }
}

export const createOpenXBridgeSdk = (options: BridgeOptions = {}): OpenXBridgeSdk => {
  return OpenXBridgeSdk.create(options);
};
