import type { CoworkMessage } from '../types/cowork';
import { sanitizeHistoryText } from './openclawGateway/visibleText';

/**
 * 统一的消息和标题格式化工具
 * 这是长期推荐的架构方案：把所有 Gateway 数据清洗逻辑集中到这里
 * 便于未来维护和统一处理各种嵌套结构
 */
export const coworkMessageFormatter = {
  /**
   * 提取干净的会话标题
   */
  extractTitle(raw: any): string {
    if (typeof raw === 'string' && raw.trim()) return raw.trim();

    // Redux title 现在是主要来源。这里作为 Gateway 响应格式化器的 fallback
    // 优先尝试从 label、derivedTitle、firstMessage 提取用户意图
    const titleCandidates = [
      raw?.label,
      // derivedTitle 可能被 gateway 污染为 "Sender (untrusted metadata): ..." 格式，
      // 这种情况下跳过，让后面的候选项提供标题
      typeof raw?.derivedTitle === 'string' && !/^Sender\s*\(untrusted/i.test(raw.derivedTitle)
        ? raw.derivedTitle
        : null,
      raw?.firstMessage?.content || raw?.firstMessage,
      // lastMessagePreview 经常是 AI 回复，尝试提取第一句（用户输入通常在前）
      typeof raw?.lastMessagePreview === 'string'
        ? raw.lastMessagePreview.split('\n')[0].split('。')[0].slice(0, 60)
        : raw?.lastMessagePreview,
      raw?.displayName,
      raw?.title,
      raw?.key,
      raw?.sessionId,
      '未命名任务'
    ];

    for (const candidate of titleCandidates) {
      let text = this.extractContent(candidate);

      // 清理常见无用前缀和 JSON 结构
      text = text
        .replace(/^Sender \(untrusted metadata\):\s*```json\s*/i, '')
        .replace(/```\s*$/, '')
        .replace(/^好的，我已经了解了.*?(?=你可以告诉我：)/s, '') // 清理典型 AI 开场白
        .trim();

      // 尝试提取 JSON label
      const labelMatch = text.match(/"label"\s*:\s*"([^"]+)"/i);
      if (labelMatch && labelMatch[1]) {
        text = labelMatch[1];
      }

      text = text
        .replace(/^\s*\{.*?\}\s*$/, '')
        .trim();

      if (text && text.length > 2 && text !== '[无内容]' && text !== '未命名任务') {
        return text.length > 45 ? text.substring(0, 42) + '...' : text;
      }
    }

    console.warn('[coworkMessageFormatter] No meaningful title found for session:', raw?.key || raw?.id);
    return '未命名任务';
  },

  /**
   * 彻底清理单条消息内容，返回纯字符串
   */
  extractContent(rawContent: any): string {
    if (typeof rawContent === 'string') return sanitizeHistoryText(rawContent, 'off');
    if (!rawContent) return '';

    // 处理最外层数组结构（如 [[{"type":"text","text":"你好"}]] ）
    if (Array.isArray(rawContent)) {
      return rawContent
        .flatMap(item => this.extractContent(item))
        .filter(Boolean)
        .join('\n')
        .trim();
    }

    // 常见 Gateway 结构 1: { type: 'text', text: 'xxx' }
    if (rawContent.type === 'text' && typeof rawContent.text === 'string') {
      return rawContent.text.trim();
    }

    // 常见结构 2: { content: 'xxx' } 或 { content: [...] }
    if (typeof rawContent.content === 'string') {
      return rawContent.content.trim();
    }
    if (Array.isArray(rawContent.content)) {
      return this.extractContent(rawContent.content); // 递归处理
    }

    // 常见结构 3: 直接有 text 字段
    if (typeof rawContent.text === 'string') {
      return rawContent.text.trim();
    }

    // 兜底：限制长度，避免界面显示过长JSON
    try {
      const str = JSON.stringify(rawContent);
      return str.length > 300 ? str.substring(0, 297) + '...' : str;
    } catch {
      return String(rawContent).substring(0, 300);
    }
  },

  /**
   * 格式化单条消息为 CoworkMessage
   */
  formatMessage(raw: any, index: number, sessionId: string): CoworkMessage[] {
    const rawRole = typeof raw?.role === 'string'
      ? raw.role
      : typeof raw?.type === 'string'
        ? raw.type
        : '';
    const role = rawRole.trim().toLowerCase();
    const baseId = raw?.id || `msg-${sessionId}-${Date.now()}-${index}`;
    const timestamp = typeof raw?.timestamp === 'number' ? raw.timestamp : Date.now();

    if (role === 'user') {
      return [{
        id: baseId,
        type: 'user',
        content: this.extractContent(raw.content || raw.text || raw),
        timestamp,
        metadata: raw?.metadata,
      }];
    }

    if (role === 'assistant') {
      // If assistant content is a structured array, split into text + toolCall blocks.
      const content = raw?.content;
      if (Array.isArray(content)) {
        const out: CoworkMessage[] = [];
        let textIndex = 0;
        let toolIndex = 0;
        let toolResultIndex = 0;
        for (const item of content) {
          const t = item && typeof item === 'object' ? (item as any).type : '';
          if (t === 'text') {
            const text = typeof (item as any).text === 'string' ? (item as any).text : '';
            const cleaned = sanitizeHistoryText(text, 'off');
            if (cleaned.trim()) {
              out.push({
                id: `${baseId}-text-${textIndex++}`,
                type: 'assistant',
                content: cleaned,
                timestamp,
                metadata: {
                  thinkingLevel: raw?.thinkingLevel,
                  verboseLevel: raw?.verboseLevel,
                  isThinking: !!raw?.thinking,
                  ...raw?.metadata,
                },
              });
            }
            continue;
          }

          if (t === 'toolCall') {
            // Show tool call as tool row style (tool_use), but do not reveal raw JSON.
            const toolUseId = typeof (item as any).id === 'string' ? (item as any).id : `${baseId}-tool-${toolIndex}`;
            const toolName = typeof (item as any).name === 'string' && (item as any).name.trim()
              ? (item as any).name.trim()
              : 'Tool';
            const args = (item as any).arguments;
            const toolInput = args && typeof args === 'object' ? args as Record<string, unknown> : {};
            out.push({
              id: `${baseId}-tool-${toolIndex++}`,
              type: 'tool_use',
              content: '',
              timestamp,
              metadata: {
                toolName,
                toolInput,
                toolUseId,
              },
            });
            continue;
          }

          if (t === 'toolResult' || t === 'tool_result') {
            const toolUseId =
              (typeof (item as any).toolUseId === 'string' ? (item as any).toolUseId : null)
              ?? (typeof (item as any).tool_use_id === 'string' ? (item as any).tool_use_id : null)
              ?? (typeof (item as any).toolCallId === 'string' ? (item as any).toolCallId : null)
              ?? (typeof (item as any).tool_call_id === 'string' ? (item as any).tool_call_id : null)
              ?? (typeof (item as any).id === 'string' ? (item as any).id : null);

            const rawText =
              (typeof (item as any).content === 'string' ? (item as any).content : null)
              ?? (typeof (item as any).text === 'string' ? (item as any).text : null)
              ?? (typeof (item as any).result === 'string' ? (item as any).result : null)
              ?? '';

            const cleaned = sanitizeHistoryText(rawText, 'off');
            const isError = Boolean((item as any).isError || (item as any).error);
            const errorText = typeof (item as any).error === 'string' ? (item as any).error : undefined;

            out.push({
              id: `${baseId}-tool-result-${toolResultIndex++}`,
              type: 'tool_result',
              content: cleaned,
              timestamp,
              metadata: {
                ...(toolUseId ? { toolUseId } : {}),
                ...(cleaned ? { toolResult: cleaned } : {}),
                ...(errorText ? { error: errorText } : {}),
                ...(isError ? { isError: true } : {}),
                isFinal: true,
                isStreaming: false,
              },
            });
            continue;
          }
        }

        if (out.length > 0) return out;
      }

      return [{
        id: baseId,
        type: 'assistant',
        content: this.extractContent(raw.content || raw.text || raw),
        timestamp,
        metadata: {
          thinkingLevel: raw?.thinkingLevel,
          verboseLevel: raw?.verboseLevel,
          isThinking: !!raw?.thinking,
          ...raw?.metadata,
        },
      }];
    }

    // Tool result frames from history: render as tool_result so UI can show status + details.
    if (role === 'toolresult' || role === 'tool_result') {
      const toolUseId =
        (typeof raw?.toolUseId === 'string' ? raw.toolUseId : null)
        ?? (typeof raw?.tool_use_id === 'string' ? raw.tool_use_id : null)
        ?? (typeof raw?.toolCallId === 'string' ? raw.toolCallId : null)
        ?? (typeof raw?.tool_call_id === 'string' ? raw.tool_call_id : null)
        ?? (typeof raw?.id === 'string' ? raw.id : null);

      const rawText =
        (typeof raw?.content === 'string' ? raw.content : null)
        ?? (typeof raw?.text === 'string' ? raw.text : null)
        ?? (typeof raw?.result === 'string' ? raw.result : null)
        ?? '';

      const cleaned = sanitizeHistoryText(rawText, 'off');
      const isError = Boolean(raw?.isError || raw?.error);
      const errorText = typeof raw?.error === 'string' ? raw.error : undefined;

      return [{
        id: baseId,
        type: 'tool_result',
        content: cleaned,
        timestamp,
        metadata: {
          ...(toolUseId ? { toolUseId } : {}),
          ...(cleaned ? { toolResult: cleaned } : {}),
          ...(errorText ? { error: errorText } : {}),
          ...(isError ? { isError: true } : {}),
          isFinal: true,
          isStreaming: false,
        },
      }];
    }

    // Allow toolCall frames that come as separate messages to render as tool rows.
    if (role === 'toolcall' || role === 'tool_call' || role === 'tool_use') {
      const toolUseId = typeof raw?.id === 'string' ? raw.id : (typeof raw?.toolCallId === 'string' ? raw.toolCallId : null);
      const toolName = typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Tool';
      const toolInput =
        raw?.arguments && typeof raw.arguments === 'object'
          ? raw.arguments
          : raw?.args && typeof raw.args === 'object'
            ? raw.args
            : {};
      return [{
        id: baseId,
        type: 'tool_use',
        content: '',
        timestamp,
        metadata: { toolName, toolInput, toolUseId },
      }];
    }

    return [];
  },

  /**
   * 批量格式化消息列表
   */
  formatMessages(messages: any[], sessionId: string): CoworkMessage[] {
    if (!Array.isArray(messages)) return [];
    return messages
      .flatMap((msg, index) => this.formatMessage(msg, index, sessionId))
      .filter((m) => {
        if (m.type === 'tool_use') return true;
        if (m.type === 'tool_result') return true;
        if (m.type === 'user' || m.type === 'assistant') return Boolean(m.content?.trim());
        return false;
      });
  },
};

export default coworkMessageFormatter;
