export type OpenxMcpMode = 'tools-call' | 'jsonrpc' | 'gateway';

export type OpenxMcpBridgePayload = {
  tool: string;
  arguments?: Record<string, unknown>;
  timeout?: number;
};

export type OpenxMcpCallPayload = OpenxMcpBridgePayload & {
  endpoint: string;
  mode: OpenxMcpMode;
};

export type OpenxMcpBridgeRequest = {
  id: string;
  payload: OpenxMcpBridgePayload;
};

export type OpenxMcpBridgeResponse = {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
};

export type OpenxHostBridge = {
  onOpenxMcpCall: (
    callback: (request: OpenxMcpBridgeRequest) => void
  ) => () => void;
  replyOpenxMcpCall: (response: OpenxMcpBridgeResponse) => void;
};
