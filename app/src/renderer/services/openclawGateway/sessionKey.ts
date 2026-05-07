/** LobsterAI / OpenClaw managed session keys (see openclawChannelSessionSync). */
export const DEFAULT_MANAGED_AGENT_ID = 'main';

export function buildManagedSessionKey(sessionId: string, agentId = DEFAULT_MANAGED_AGENT_ID): string {
  const normalizedSessionId = sessionId.trim();
  const normalizedAgentId = agentId.trim() || DEFAULT_MANAGED_AGENT_ID;
  return `agent:${normalizedAgentId}:yanxue:${normalizedSessionId}`;
}

export function parseManagedSessionKey(sessionKey: string | undefined | null): { agentId: string; sessionId: string } | null {
  const raw = (sessionKey ?? '').trim();
  if (!raw.startsWith('agent:')) return null;
  const parts = raw.split(':');
  if (parts.length < 4 || parts[0] !== 'agent' || parts[2] !== 'yanxue') return null;
  const agentId = parts[1]?.trim();
  const sessionId = parts.slice(3).join(':').trim();
  if (!agentId || !sessionId) return null;
  return { agentId, sessionId };
}

export function isManagedSessionKey(sessionKey: string | undefined | null): boolean {
  return parseManagedSessionKey(sessionKey) !== null;
}

