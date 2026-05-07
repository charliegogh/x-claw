export type ReasoningMode = 'off' | 'on' | 'stream';

type StreamingFinalState = {
  mode: ReasoningMode;
  buffer: string;
  inFinal: boolean;
  done: boolean;
};

const FINAL_OPEN = '<final>';
const FINAL_CLOSE = '</final>';

const isLikelyToolJsonLine = (line: string): boolean => {
  const t = line.trim();
  if (!t.startsWith('{') || !t.endsWith('}')) return false;
  return /"type"\s*:\s*"(toolCall|tool_call|toolResult|tool_result)"/i.test(t)
    || /"toolCallId"\s*:\s*"/i.test(t)
    || /"name"\s*:\s*"(read|exec|bash|shell|web_fetch|webFetch|todo_write|todowrite)"/i.test(t)
    || /"tool"\s*:\s*"(read|exec|bash|shell|web_fetch|webFetch)"/i.test(t);
};

const isLikelyToolErrorJsonBlock = (text: string): boolean => {
  const t = text.trim();
  if (!t.startsWith('{') || !t.endsWith('}')) return false;
  return /"status"\s*:\s*"(error|failed)"/i.test(t) && /"tool"\s*:\s*"/i.test(t);
};

const isReasoningLevelLine = (line: string): boolean =>
  /^\s*Current reasoning level:\s*(on|off|stream)\.\s*Options:\s*on,\s*off,\s*stream\.\s*$/i.test(line.trim());

const isLikelySkillHeaderLine = (line: string): boolean => {
  const t = line.trim();
  if (!t) return false;
  if (/^name:\s*\S+/i.test(t) && /\bversion:\s*[\d.]+/i.test(t)) return true;
  if (/^command-dispatch:\s*/i.test(t)) return true;
  if (/^command-tool:\s*/i.test(t)) return true;
  if (/^command-script:\s*/i.test(t)) return true;
  if (/^metadata:\s*\{/i.test(t) && /"openclaw"\s*:\s*\{/i.test(t)) return true;
  return false;
};

/**
 * Remove internal protocol/tool lines from history-like assistant content.
 * Conservative: only removes very likely internal lines/blocks.
 */
export function sanitizeHistoryText(raw: string, mode: ReasoningMode = 'off'): string {
  if (!raw) return '';
  let text = raw.replace(/\r\n/g, '\n');

  // If a full <final> block exists, prefer it in reasoning-off mode.
  if (mode === 'off') {
    const open = text.indexOf(FINAL_OPEN);
    const close = text.indexOf(FINAL_CLOSE);
    if (open !== -1 && close !== -1 && close > open) {
      const inside = text.slice(open + FINAL_OPEN.length, close);
      return inside.trim();
    }
  }

  // Hide leaked SKILL.md yaml frontmatter blocks.
  if (mode === 'off') {
    const frontmatterMatch = text.match(/^---\s*\n[\s\S]*?\n---\s*\n/m);
    if (frontmatterMatch) {
      const fm = frontmatterMatch[0];
      if (/^\s*name\s*:\s*\S+/im.test(fm) && /^\s*command-tool\s*:\s*\S+/im.test(fm)) {
        const before = text.slice(0, frontmatterMatch.index ?? 0).trim();
        text = before;
      }
    }
  }

  const lines = text.split('\n');
  const kept: string[] = [];
  for (const line of lines) {
    if (isReasoningLevelLine(line)) continue;
    if (mode === 'off' && isLikelyToolJsonLine(line)) continue;
    if (mode === 'off' && isLikelySkillHeaderLine(line)) continue;
    kept.push(line);
  }
  text = kept.join('\n');

  if (mode === 'off' && isLikelyToolErrorJsonBlock(text)) {
    return '';
  }

  return text.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Streaming extractor that only emits <final> inner text when mode is 'off'.
 * Handles tag boundaries across chunks by buffering.
 */
export function createStreamingVisibleTextExtractor(mode: ReasoningMode = 'off') {
  const state: StreamingFinalState = { mode, buffer: '', inFinal: false, done: false };

  const push = (chunk: string): string => {
    if (!chunk || state.done) return '';
    state.buffer += chunk;

    if (state.mode !== 'off') {
      const out = sanitizeHistoryText(state.buffer, state.mode);
      state.buffer = out;
      return out;
    }

    let output = '';
    while (state.buffer.length) {
      if (!state.inFinal) {
        const idx = state.buffer.indexOf(FINAL_OPEN);
        if (idx === -1) {
          state.buffer = state.buffer.slice(-Math.max(0, FINAL_OPEN.length - 1));
          break;
        }
        state.buffer = state.buffer.slice(idx + FINAL_OPEN.length);
        state.inFinal = true;
        continue;
      }

      const closeIdx = state.buffer.indexOf(FINAL_CLOSE);
      if (closeIdx === -1) {
        const safeEmitLen = Math.max(0, state.buffer.length - (FINAL_CLOSE.length - 1));
        if (safeEmitLen > 0) {
          output += state.buffer.slice(0, safeEmitLen);
          state.buffer = state.buffer.slice(safeEmitLen);
        }
        break;
      }

      output += state.buffer.slice(0, closeIdx);
      state.buffer = state.buffer.slice(closeIdx + FINAL_CLOSE.length);
      state.inFinal = false;
      state.done = true;
      break;
    }

    return sanitizeHistoryText(output, 'off');
  };

  const reset = (): void => {
    state.buffer = '';
    state.inFinal = false;
    state.done = false;
  };

  return { push, reset };
}

