/** Align with OpenClaw gateway protocol. */
export const PROTOCOL_VERSION = 3;

export const GATEWAY_CLIENT_IDS = {
  CONTROL_UI: 'openclaw-control-ui',
} as const;

export const GATEWAY_CLIENT_MODES = {
  UI: 'ui',
  BACKEND: 'backend',
} as const;

export const GATEWAY_CLIENT_CAPS = {
  TOOL_EVENTS: 'tool-events',
} as const;

