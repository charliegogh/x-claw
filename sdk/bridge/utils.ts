import { DEFAULT_IFRAME_SELECTOR } from './constants';

export const createRequestId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return `${Date.now()}_${Math.random().toString(36).slice(2)}`;
};

export const resolveIframeWindow = (selector = DEFAULT_IFRAME_SELECTOR): Window | null => {
  const iframe = document.querySelector(selector) as HTMLIFrameElement | null;
  return iframe?.contentWindow ?? null;
};
