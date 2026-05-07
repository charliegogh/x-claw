const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));

const NON_TEXT_BLOCK_TYPES = new Set([
  'toolcall',
  'tool_call',
  'tool-use',
  'tool_use',
  'toolresult',
  'tool_result',
  'server_tool_use',
  'server_tool_result',
  'mcp_call',
  'mcp_result',
]);

const isNonTextBlock = (value: Record<string, unknown>): boolean => {
  const rawType = typeof value.type === 'string'
    ? value.type
    : typeof value.kind === 'string'
      ? value.kind
      : '';
  if (!rawType) return false;

  const normalizedType = rawType.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (NON_TEXT_BLOCK_TYPES.has(normalizedType)) {
    return true;
  }

  if ((normalizedType.includes('tool') || normalizedType.endsWith('call') || normalizedType.endsWith('result'))
    && typeof value.text !== 'string'
    && typeof value.output_text !== 'string') {
    return true;
  }

  return false;
};

const collectTextChunks = (value: unknown): string[] => {
  if (typeof value === 'string') {
    return value ? [value] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectTextChunks(item));
  }
  if (!isRecord(value)) return [];
  if (isNonTextBlock(value)) return [];

  const chunks: string[] = [];
  if (typeof value.text === 'string') {
    if (value.text) chunks.push(value.text);
  }
  if (typeof value.output_text === 'string') {
    if (value.output_text) chunks.push(value.output_text);
  }
  if (value.content !== undefined) chunks.push(...collectTextChunks(value.content));
  if (value.parts !== undefined) chunks.push(...collectTextChunks(value.parts));
  if (value.candidates !== undefined) chunks.push(...collectTextChunks(value.candidates));
  if (value.response !== undefined) chunks.push(...collectTextChunks(value.response));
  return chunks;
};

/** Mirrors OpenClaw extractGatewayMessageText (openclawHistory). */
export function extractGatewayMessageText(message: unknown): string {
  if (typeof message === 'string') return message;
  if (!isRecord(message)) return '';
  const content = message.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const chunks = collectTextChunks(content);
    if (chunks.length > 0) return chunks.join('\n');
  }
  if (isRecord(content)) {
    const chunks = collectTextChunks(content);
    if (chunks.length > 0) return chunks.join('\n');
  }
  if (typeof message.text === 'string') return message.text;
  return '';
}

