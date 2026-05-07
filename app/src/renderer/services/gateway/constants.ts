export const GatewayEvent = {
  Connected: 'gateway:connected',
  Disconnected: 'gateway:disconnected',
  Reconnecting: 'gateway:reconnecting',
  Notification: 'gateway:notification',
} as const;

export type GatewayEvent = typeof GatewayEvent[keyof typeof GatewayEvent];

export const JsonRpcVersion = '2.0' as const;

