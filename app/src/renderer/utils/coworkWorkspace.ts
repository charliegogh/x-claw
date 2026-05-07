export const DEFAULT_COWORK_WORKSPACE = '~/.openclaw/workspace';

export const normalizeWorkingDirectory = (value?: string | null): string => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : DEFAULT_COWORK_WORKSPACE;
};
