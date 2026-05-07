import type { AppDispatch, RootState } from '../../store';
import {
  addMessage,
  dequeuePendingPermission,
  enqueuePendingPermission,
  updateMessageContent,
  updateSessionStatus,
} from '../../store/slices/coworkSlice';
import type { CoworkMessage, CoworkPermissionRequest, CoworkSessionStatus } from '../../types/cowork';
import type { GatewayEventFrame } from './browserGatewayClient';
import { extractGatewayMessageText } from './messageText';
import { mergeStreamingText } from './streamingText';
import { createStreamingVisibleTextExtractor, sanitizeHistoryText } from './visibleText';
import { buildManagedSessionKey, parseManagedSessionKey } from './sessionKey';

type TextStreamMode = 'unknown' | 'delta' | 'snapshot';
type TurnTextSource = 'none' | 'chat' | 'agent';

type ActiveTurn = {
  sessionId: string;
  sessionKey: string;
  runId: string;
  assistantMessageId: string | null;
  committedAssistantText: string;
  currentAssistantSegmentText: string;
  agentAssistantTextLength: number;
  currentText: string;
  currentContentText: string;
  visibleText: ReturnType<typeof createStreamingVisibleTextExtractor>;
  textStreamMode: TextStreamMode;
  textSource: TurnTextSource;
  toolUseMessageIdByToolCallId: Map<string, string>;
  toolResultMessageIdByToolCallId: Map<string, string>;
  toolResultTextByToolCallId: Map<string, string>;
  stopRequested: boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));

const extractToolText = (payload: unknown): string => {
  if (typeof payload === 'string') {
    return payload;
  }

  if (Array.isArray(payload)) {
    const lines = payload
      .map((item) => extractToolText(item).trim())
      .filter(Boolean);
    if (lines.length > 0) {
      return lines.join('\n');
    }
  }

  if (!isRecord(payload)) {
    if (payload === undefined || payload === null) return '';
    try {
      return JSON.stringify(payload, null, 2);
    } catch {
      return String(payload);
    }
  }

  if (typeof payload.text === 'string' && payload.text.trim()) {
    return payload.text;
  }
  if (typeof payload.output === 'string' && payload.output.trim()) {
    return payload.output;
  }
  if (typeof payload.stdout === 'string' || typeof payload.stderr === 'string') {
    const chunks = [
      typeof payload.stdout === 'string' ? payload.stdout : '',
      typeof payload.stderr === 'string' ? payload.stderr : '',
    ].filter(Boolean);
    if (chunks.length > 0) {
      return chunks.join('\n');
    }
  }

  const content = payload.content;
  if (typeof content === 'string' && content.trim()) {
    return content;
  }
  if (Array.isArray(content)) {
    const chunks: string[] = [];
    for (const item of content) {
      if (typeof item === 'string' && item.trim()) {
        chunks.push(item);
        continue;
      }
      if (!isRecord(item)) continue;
      if (typeof item.text === 'string' && item.text.trim()) {
        chunks.push(item.text);
        continue;
      }
      if (typeof item.content === 'string' && item.content.trim()) {
        chunks.push(item.content);
      }
    }
    if (chunks.length > 0) {
      return chunks.join('\n');
    }
  }

  try {
    return JSON.stringify(payload, null, 2);
  } catch {
    return String(payload);
  }
};

const toToolInputRecord = (value: unknown): Record<string, unknown> => {
  if (isRecord(value)) {
    return value;
  }
  if (value === undefined || value === null) {
    return {};
  }
  return { value };
};

const resolveAssistantSegmentText = (turn: ActiveTurn, fullText: string): string => {
  const normalizedFullText = fullText.trim();
  const committed = turn.committedAssistantText;
  if (!normalizedFullText) {
    return '';
  }
  if (!committed) {
    return normalizedFullText;
  }
  if (normalizedFullText.startsWith(committed)) {
    return normalizedFullText.slice(committed.length).trimStart();
  }
  return normalizedFullText;
};

const extractAssistantStreamText = (payload: unknown): string => {
  if (typeof payload === 'string') {
    return payload.trim();
  }
  if (!isRecord(payload)) {
    return '';
  }

  if (typeof payload.delta === 'string' && payload.delta.trim()) return payload.delta.trim();
  if (typeof payload.text === 'string' && payload.text.trim()) return payload.text.trim();
  if (typeof payload.output_text === 'string' && payload.output_text.trim()) return payload.output_text.trim();

  const nestedText = extractGatewayMessageText(payload);
  if (nestedText.trim()) return nestedText.trim();

  return '';
};

const shouldDebugStream = (): boolean => {
  try {
    return localStorage.getItem('openclaw:debugStream') === '1';
  } catch {
    return false;
  }
};

type CoworkGatewayBridgePersistence = {
  onAddMessage?: (sessionId: string, message: CoworkMessage) => void;
  onUpdateMessageContent?: (sessionId: string, messageId: string, content: string) => void;
  onUpdateStatus?: (sessionId: string, status: CoworkSessionStatus) => void;
};

export class CoworkGatewayBridge {
  private dispatch: AppDispatch;
  private sessionIdByRunId = new Map<string, string>();
  private sessionIdBySessionKey = new Map<string, string>();
  private activeTurns = new Map<string, ActiveTurn>();
  private lastChatSeqByRunId = new Map<string, number>();
  private lastAgentSeqByRunId = new Map<string, number>();
  private persistence: CoworkGatewayBridgePersistence;

  constructor(dispatch: AppDispatch, getState: () => RootState, persistence: CoworkGatewayBridgePersistence = {}) {
    this.dispatch = dispatch;
    this.persistence = persistence;
    void getState;
  }

  rememberSessionKey(sessionId: string, sessionKey: string): void {
    const k = sessionKey.trim();
    if (!k) return;
    this.sessionIdBySessionKey.set(k, sessionId);
  }

  bindRunIdToSession(sessionId: string, runId: string): void {
    const r = runId.trim();
    if (!r) return;
    this.sessionIdByRunId.set(r, sessionId);
  }

  startTurn(params: { sessionId: string; sessionKey: string; runId: string }): void {
    this.rememberSessionKey(params.sessionId, params.sessionKey);
    this.bindRunIdToSession(params.sessionId, params.runId);
    this.activeTurns.set(params.sessionId, {
      sessionId: params.sessionId,
      sessionKey: params.sessionKey,
      runId: params.runId,
      assistantMessageId: null,
      committedAssistantText: '',
      currentAssistantSegmentText: '',
      agentAssistantTextLength: 0,
      currentText: '',
      currentContentText: '',
      visibleText: createStreamingVisibleTextExtractor('off'),
      textStreamMode: 'unknown',
      textSource: 'none',
      toolUseMessageIdByToolCallId: new Map(),
      toolResultMessageIdByToolCallId: new Map(),
      toolResultTextByToolCallId: new Map(),
      stopRequested: false,
    });
  }

  markStopRequested(sessionId: string): void {
    const t = this.activeTurns.get(sessionId);
    if (t) t.stopRequested = true;
  }

  cleanupTurn(sessionId: string): void {
    this.activeTurns.delete(sessionId);
  }

  getRunIdForSession(sessionId: string): string | null {
    return this.activeTurns.get(sessionId)?.runId ?? null;
  }

  /** After `chat.send`, bind gateway run id to this session for event routing. */
  applyGatewayRunId(sessionId: string, gatewayRunId: string): void {
    const g = gatewayRunId.trim();
    if (!g) return;
    this.bindRunIdToSession(sessionId, g);
    const turn = this.activeTurns.get(sessionId);
    if (turn) turn.runId = g;
  }

  handleGatewayEvent(frame: GatewayEventFrame): void {
    if (frame.event === 'tick') return;
    if (frame.event === 'agent') {
      this.processAgentAssistantText(frame.payload);
      this.handleAgentEvent(frame.payload, typeof frame.seq === 'number' ? frame.seq : null);
      return;
    }
    if (frame.event === 'chat') {
      this.handleChatEvent(frame.payload, typeof frame.seq === 'number' ? frame.seq : null);
      return;
    }
    if (frame.event === 'exec.approval.requested') {
      this.handleApprovalRequested(frame.payload);
      return;
    }
    if (frame.event === 'exec.approval.resolved') {
      const payload = frame.payload as { id?: string };
      const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
      if (id) this.dispatch(dequeuePendingPermission({ requestId: id }));
    }
  }

  private resolveSessionIdFromChat(payload: Record<string, unknown>): string | null {
    const runId = typeof payload.runId === 'string' ? payload.runId.trim() : '';
    if (runId && this.sessionIdByRunId.has(runId)) {
      return this.sessionIdByRunId.get(runId) ?? null;
    }
    const sessionKey = typeof payload.sessionKey === 'string' ? payload.sessionKey.trim() : '';
    if (sessionKey) {
      const mapped = this.sessionIdBySessionKey.get(sessionKey);
      if (mapped) return mapped;
      const parsed = parseManagedSessionKey(sessionKey);
      if (parsed?.sessionId) return parsed.sessionId;
    }
    return null;
  }

  private resolveSessionIdForRun(runId: string, sessionKey: unknown): string | null {
    const normalizedRunId = runId.trim();
    if (normalizedRunId && this.sessionIdByRunId.has(normalizedRunId)) {
      return this.sessionIdByRunId.get(normalizedRunId) ?? null;
    }
    const normalizedSessionKey = typeof sessionKey === 'string' ? sessionKey.trim() : '';
    if (normalizedSessionKey) {
      const mapped = this.sessionIdBySessionKey.get(normalizedSessionKey);
      if (mapped) {
        // 动态绑定 runId 到 session，解决竞态条件问题
        // （gateway 事件可能在 sessions.create 返回之前到达）
        if (normalizedRunId) {
          this.bindRunIdToSession(mapped, normalizedRunId);
        }
        return mapped;
      }
      const parsed = parseManagedSessionKey(normalizedSessionKey);
      if (parsed?.sessionId) {
        // 同样动态绑定 runId
        if (normalizedRunId) {
          this.bindRunIdToSession(parsed.sessionId, normalizedRunId);
        }
        return parsed.sessionId;
      }
    }
    // 回退：如果只有一个活跃的 turn，假设事件属于它（处理 sessionKey 缺失的情况）
    if (normalizedRunId && this.activeTurns.size === 1) {
      const [sessionId] = this.activeTurns.keys();
      this.bindRunIdToSession(sessionId, normalizedRunId);
      return sessionId;
    }
    return null;
  }

  private resolveSessionIdForPayload(payload: Record<string, unknown>): string | null {
    const runId = typeof payload.runId === 'string' ? payload.runId.trim() : '';
    if (runId && this.sessionIdByRunId.has(runId)) {
      return this.sessionIdByRunId.get(runId) ?? null;
    }

    const sessionKey = typeof payload.sessionKey === 'string' ? payload.sessionKey.trim() : '';
    if (sessionKey) {
      const mapped = this.sessionIdBySessionKey.get(sessionKey);
      if (mapped) return mapped;
      const parsed = parseManagedSessionKey(sessionKey);
      if (parsed?.sessionId) {
        this.rememberSessionKey(parsed.sessionId, sessionKey);
        return parsed.sessionId;
      }
    }

    return null;
  }

  private ensureActiveTurn(sessionId: string, sessionKey: string, runId: string): ActiveTurn {
    const existing = this.activeTurns.get(sessionId);
    if (existing) {
      if (runId) {
        existing.runId = runId;
        this.bindRunIdToSession(sessionId, runId);
      }
      if (sessionKey) {
        existing.sessionKey = sessionKey;
        this.rememberSessionKey(sessionId, sessionKey);
      }
      return existing;
    }

    const effectiveSessionKey = sessionKey || buildManagedSessionKey(sessionId);
    const effectiveRunId = runId || crypto.randomUUID();
    this.startTurn({ sessionId, sessionKey: effectiveSessionKey, runId: effectiveRunId });
    return this.activeTurns.get(sessionId)!;
  }

  private handleChatEvent(payload: unknown, frameSeq: number | null): void {
    if (!isRecord(payload)) return;
    const state = payload.state;
    if (typeof state !== 'string') return;
    const sessionId = this.resolveSessionIdFromChat(payload);
    if (!sessionId) {
      console.warn('[CoworkGatewayBridge] handleChatEvent: could not resolve sessionId', {
        state,
        runId: payload.runId,
        sessionKey: payload.sessionKey,
        knownRunIds: [...this.sessionIdByRunId.keys()],
        knownSessionKeys: [...this.sessionIdBySessionKey.keys()],
      });
      return;
    }

    const turn = this.activeTurns.get(sessionId);
    if (!turn) {
      console.warn('[CoworkGatewayBridge] handleChatEvent: no active turn for sessionId', sessionId, 'state:', state);
      return;
    }

    const payloadSeq = typeof (payload as { seq?: unknown }).seq === 'number' ? (payload as { seq: number }).seq : null;
    const seq = frameSeq ?? payloadSeq;
    const runId = typeof payload.runId === 'string' ? payload.runId.trim() : '';
    if (typeof seq === 'number' && Number.isFinite(seq) && runId) {
      const last = this.lastChatSeqByRunId.get(runId);
      if (last !== undefined && seq <= last) return;
      this.lastChatSeqByRunId.set(runId, seq);
    }
    if (state === 'delta') {
      this.handleChatDelta(sessionId, turn, payload);
      return;
    }
    if (state === 'final') {
      this.handleChatFinal(sessionId, turn, payload);
      return;
    }
    if (state === 'aborted') {
      this.dispatch(updateSessionStatus({ sessionId, status: 'idle' }));
      this.persistence.onUpdateStatus?.(sessionId, 'idle');
      this.cleanupTurn(sessionId);
      return;
    }
    if (state === 'error') {
      const err =
        typeof (payload as { errorMessage?: string }).errorMessage === 'string'
          ? (payload as { errorMessage: string }).errorMessage
          : 'OpenClaw run failed';
      this.dispatch(updateSessionStatus({ sessionId, status: 'error' }));
      this.persistence.onUpdateStatus?.(sessionId, 'error');
      this.dispatch(
        addMessage({
          sessionId,
          message: {
            id: `err-${Date.now()}`,
            type: 'system',
            content: err,
            timestamp: Date.now(),
          },
        }),
      );
      this.cleanupTurn(sessionId);
    }
  }

  private handleChatDelta(sessionId: string, turn: ActiveTurn, payload: Record<string, unknown>): void {

    if (turn.textSource === 'agent') return;

    const msg = payload.message;
    console.log('[CoworkGatewayBridge] chat.delta raw message:', msg);
    const contentText = extractGatewayMessageText(msg);
    if (!contentText) {
      console.warn('[CoworkGatewayBridge] chat.delta: extractGatewayMessageText returned empty', { sessionId, msg });
      return;
    }
    const merged = mergeStreamingText(turn.currentContentText, contentText, turn.textStreamMode);
    turn.currentContentText = merged.text;
    turn.textStreamMode = merged.mode;

    // Never render raw stream chunks directly; extract only visible text.
    const visibleSnapshot = turn.visibleText.push(turn.currentContentText);
    console.log('[CoworkGatewayBridge] chat.delta visibility check:', {
      sessionId,
      contentTextLen: contentText.length,
      mergedLen: merged.text.length,
      mergedMode: merged.mode,
      visibleLen: visibleSnapshot.length,
      visiblePreview: visibleSnapshot.slice(0, 200),
      hasFinalTag: turn.currentContentText.includes('<final>'),
    });
    if (shouldDebugStream()) {
      console.log('[Gateway-DIAG] bridge chat.delta', {
        sessionId,
        incomingLen: contentText.length,
        incomingPreview: contentText.slice(0, 220),
        mergedLen: turn.currentContentText.length,
        visibleLen: visibleSnapshot.length,
        visiblePreview: visibleSnapshot.slice(0, 220),
        mode: turn.textStreamMode,
      });
    }
    if (!visibleSnapshot) return;
    if (turn.textSource === 'none') {
      turn.textSource = 'chat';
    }

    turn.currentText = visibleSnapshot;
    const segmentText = resolveAssistantSegmentText(turn, visibleSnapshot);
    turn.currentAssistantSegmentText = segmentText;

    if (!turn.assistantMessageId && segmentText) {
      const m = this.makeAssistantMessage(segmentText, true);
      turn.assistantMessageId = m.id;
      this.dispatch(addMessage({ sessionId, message: m }));
      this.persistence.onAddMessage?.(sessionId, m);
    } else if (turn.assistantMessageId && segmentText) {
      this.dispatch(
        updateMessageContent({
          sessionId,
          messageId: turn.assistantMessageId,
          content: segmentText,
        }),
      );
      this.persistence.onUpdateMessageContent?.(sessionId, turn.assistantMessageId, segmentText);
    }
  }

  private handleChatFinal(sessionId: string, turn: ActiveTurn, payload: Record<string, unknown>): void {
    const msg = payload.message;
    const rawFinalText = extractGatewayMessageText(msg);

    if (turn.textSource === 'agent') {
      if (rawFinalText) {
        const merged = mergeStreamingText(turn.currentText, rawFinalText, turn.textStreamMode);
        turn.currentText = merged.text;
        turn.currentContentText = merged.text;
        turn.textStreamMode = merged.mode;
      }
      const finalSegmentText = resolveAssistantSegmentText(turn, turn.currentText);
      if (turn.assistantMessageId && finalSegmentText) {
        this.dispatch(
          updateMessageContent({
            sessionId,
            messageId: turn.assistantMessageId,
            content: finalSegmentText,
          }),
        );
        this.persistence.onUpdateMessageContent?.(sessionId, turn.assistantMessageId, finalSegmentText);
      } else if (!turn.assistantMessageId && finalSegmentText) {
        const m = this.makeAssistantMessage(finalSegmentText, false);
        this.dispatch(addMessage({ sessionId, message: m }));
        this.persistence.onAddMessage?.(sessionId, m);
      }
      this.dispatch(updateSessionStatus({ sessionId, status: 'completed' }));
      this.persistence.onUpdateStatus?.(sessionId, 'completed');
      this.cleanupTurn(sessionId);
      return;
    }

    const finalText = rawFinalText || turn.currentText;
    console.log('[CoworkGatewayBridge] chat.final:', {
      sessionId,
      textSource: turn.textSource,
      finalTextLen: finalText.length,
      finalTextPreview: finalText.slice(0, 300),
      currentTextLen: turn.currentText.length,
      hasFinalTag: finalText.includes('<final>'),
      assistantMessageId: turn.assistantMessageId,
    });
    if (turn.textSource === 'none' && finalText) {
      turn.textSource = 'chat';
    }
    // visibleText.push may return empty when the text has no <final> tag
    // (e.g. error messages from the server). Fall back to raw sanitized text.
    let visibleFinal = turn.visibleText.push(finalText) || turn.currentText;
    if (!visibleFinal && finalText) {
      visibleFinal = sanitizeHistoryText(finalText, 'off');
      console.log('[CoworkGatewayBridge] chat.final: visibleText push returned empty, fallback to sanitized text', {
        sessionId,
        fallbackLen: visibleFinal.length,
        fallbackPreview: visibleFinal.slice(0, 300),
      });
    }
    if (shouldDebugStream()) {
      console.log('[Gateway-DIAG] bridge chat.final', {
        sessionId,
        finalLen: finalText.length,
        finalPreview: finalText.slice(0, 220),
        visibleLen: visibleFinal.length,
        visiblePreview: visibleFinal.slice(0, 220),
        assistantMessageId: turn.assistantMessageId,
      });
    }
    const finalSegmentText = resolveAssistantSegmentText(turn, visibleFinal);
    turn.currentAssistantSegmentText = finalSegmentText;

    if (turn.assistantMessageId && finalSegmentText) {
      this.dispatch(
        updateMessageContent({
          sessionId,
          messageId: turn.assistantMessageId,
          content: finalSegmentText,
        }),
      );
      this.persistence.onUpdateMessageContent?.(sessionId, turn.assistantMessageId, finalSegmentText);
    } else if (!turn.assistantMessageId && finalSegmentText) {
      const m = this.makeAssistantMessage(finalSegmentText, false);
      this.dispatch(addMessage({ sessionId, message: m }));
      this.persistence.onAddMessage?.(sessionId, m);
    }

    this.dispatch(updateSessionStatus({ sessionId, status: 'completed' }));
    this.persistence.onUpdateStatus?.(sessionId, 'completed');
    this.cleanupTurn(sessionId);
  }

  private processAgentAssistantText(payload: unknown): void {
    if (!isRecord(payload)) return;
    if (payload.stream !== 'assistant') return;

    const data = isRecord(payload.data) ? payload.data : payload;
    const text = extractAssistantStreamText(data) || extractAssistantStreamText(payload);
    const runId = typeof payload.runId === 'string' ? payload.runId.trim() : '';
    const sessionKey = typeof payload.sessionKey === 'string' ? payload.sessionKey.trim() : '';
    const sessionId = this.resolveSessionIdForPayload(payload);

    if (!text || !sessionId) {
      if (text && shouldDebugStream()) {
        console.log('[Gateway-DIAG] processAgentAssistantText skipped', {
          textLen: text.length,
          runId,
          sessionKey,
          hasSessionId: !!sessionId,
        });
      }
      return;
    }

    const turn = this.ensureActiveTurn(sessionId, sessionKey, runId);

    turn.textSource = 'agent';
    const merged = mergeStreamingText(turn.currentText, text, turn.textStreamMode);
    turn.currentText = merged.text;
    turn.currentContentText = merged.text;
    turn.textStreamMode = merged.mode;
    turn.agentAssistantTextLength = Math.max(turn.agentAssistantTextLength, turn.currentText.length);
    turn.currentAssistantSegmentText = resolveAssistantSegmentText(turn, turn.currentText);

    const segmentText = turn.currentAssistantSegmentText;
    if (!segmentText) return;

    if (!turn.assistantMessageId) {
      const message = this.makeAssistantMessage(segmentText, true);
      turn.assistantMessageId = message.id;
      this.dispatch(addMessage({ sessionId, message }));
      this.persistence.onAddMessage?.(sessionId, message);
      return;
    }

    this.dispatch(
      updateMessageContent({
        sessionId,
        messageId: turn.assistantMessageId,
        content: segmentText,
      }),
    );
    this.persistence.onUpdateMessageContent?.(sessionId, turn.assistantMessageId, segmentText);
  }

  private handleAgentEvent(payload: unknown, frameSeq: number | null): void {
    if (!isRecord(payload)) return;
    const stream = typeof payload.stream === 'string' ? payload.stream : '';
    const runId = typeof payload.runId === 'string' ? payload.runId.trim() : '';
    if (!runId) return;

    const sessionId = this.resolveSessionIdForRun(runId, payload.sessionKey);
    if (!sessionId) {
      console.warn('[CoworkGatewayBridge] handleAgentEvent: could not resolve sessionId', {
        stream,
        runId,
        sessionKey: payload.sessionKey,
        knownRunIds: [...this.sessionIdByRunId.keys()],
      });
      return;
    }

    const seq = frameSeq;
    if (typeof seq === 'number' && Number.isFinite(seq)) {
      const last = this.lastAgentSeqByRunId.get(runId);
      if (last !== undefined && seq <= last) return;
      this.lastAgentSeqByRunId.set(runId, seq);
    }

    if (stream === 'assistant') return;

    const turn = this.activeTurns.get(sessionId);
    if (!turn) return;

    const hasToolShape = isRecord(payload.data) && typeof payload.data.toolCallId === 'string';
    if (stream === 'tool' || stream === 'tools' || (!stream && hasToolShape)) {
      if (Array.isArray(payload.data)) {
        for (const entry of payload.data) {
          this.handleAgentToolEvent(sessionId, turn, entry);
        }
      } else {
        this.handleAgentToolEvent(sessionId, turn, payload.data);
      }
      return;
    }

    if (stream === 'lifecycle') {
      const data = isRecord(payload.data) ? payload.data : null;
      const phase = typeof data?.phase === 'string' ? data.phase : '';
      if (phase === 'error') {
        const err = typeof data?.error === 'string' ? data.error : 'OpenClaw run failed';
        this.dispatch(updateSessionStatus({ sessionId, status: 'error' }));
        this.persistence.onUpdateStatus?.(sessionId, 'error');
        this.dispatch(
          addMessage({
            sessionId,
            message: {
              id: `err-${Date.now()}`,
              type: 'system',
              content: err,
              timestamp: Date.now(),
            },
          }),
        );
        this.cleanupTurn(sessionId);
        return;
      }

      if (phase === 'end') {
        const finalSegmentText = resolveAssistantSegmentText(turn, turn.currentText);
        turn.currentAssistantSegmentText = finalSegmentText;
        if (turn?.assistantMessageId && finalSegmentText) {
          this.dispatch(
            updateMessageContent({
              sessionId,
              messageId: turn.assistantMessageId,
              content: finalSegmentText,
            }),
          );
          this.persistence.onUpdateMessageContent?.(sessionId, turn.assistantMessageId, finalSegmentText);
        } else if (!turn?.assistantMessageId && finalSegmentText) {
          const message = this.makeAssistantMessage(finalSegmentText, false);
          this.dispatch(addMessage({ sessionId, message }));
          this.persistence.onAddMessage?.(sessionId, message);
        }
        this.dispatch(updateSessionStatus({ sessionId, status: 'completed' }));
        this.persistence.onUpdateStatus?.(sessionId, 'completed');
        this.cleanupTurn(sessionId);
      }
    }
  }

  private handleAgentToolEvent(sessionId: string, turn: ActiveTurn, data: unknown): void {
    if (!isRecord(data)) return;

    const rawPhase = typeof data.phase === 'string' ? data.phase.trim() : '';
    const phase = rawPhase === 'end' ? 'result' : rawPhase;
    const toolCallId = typeof data.toolCallId === 'string' ? data.toolCallId.trim() : '';
    if (!toolCallId) return;
    if (phase !== 'start' && phase !== 'update' && phase !== 'result') return;

    const toolNameRaw = typeof data.name === 'string' ? data.name.trim() : '';
    const toolName = toolNameRaw || 'Tool';

    if (!turn.toolUseMessageIdByToolCallId.has(toolCallId)) {
      this.splitAssistantSegmentBeforeTool(turn);
      const toolUseMessage: CoworkMessage = {
        id: `tool-use-${crypto.randomUUID()}`,
        type: 'tool_use',
        content: `Using tool: ${toolName}`,
        timestamp: Date.now(),
        metadata: {
          toolName,
          toolInput: toToolInputRecord(data.args),
          toolUseId: toolCallId,
        },
      };
      turn.toolUseMessageIdByToolCallId.set(toolCallId, toolUseMessage.id);
      this.dispatch(addMessage({ sessionId, message: toolUseMessage }));
      this.persistence.onAddMessage?.(sessionId, toolUseMessage);
    }

    if (phase === 'update') {
      const incoming = extractToolText(data.partialResult);
      if (!incoming.trim()) return;

      const previous = turn.toolResultTextByToolCallId.get(toolCallId) ?? '';
      const merged = mergeStreamingText(previous, incoming, 'unknown').text;
      const existingResultMessageId = turn.toolResultMessageIdByToolCallId.get(toolCallId);

      if (!existingResultMessageId) {
        const resultMessage: CoworkMessage = {
          id: `tool-result-${crypto.randomUUID()}`,
          type: 'tool_result',
          content: merged,
          timestamp: Date.now(),
          metadata: {
            toolResult: merged,
            toolUseId: toolCallId,
            isError: false,
            isStreaming: true,
            isFinal: false,
          },
        };
        turn.toolResultMessageIdByToolCallId.set(toolCallId, resultMessage.id);
        turn.toolResultTextByToolCallId.set(toolCallId, merged);
        this.dispatch(addMessage({ sessionId, message: resultMessage }));
        this.persistence.onAddMessage?.(sessionId, resultMessage);
        return;
      }

      if (merged !== previous) {
        turn.toolResultTextByToolCallId.set(toolCallId, merged);
        this.dispatch(
          updateMessageContent({
            sessionId,
            messageId: existingResultMessageId,
            content: merged,
          }),
        );
        this.persistence.onUpdateMessageContent?.(sessionId, existingResultMessageId, merged);
      }
      return;
    }

    if (phase === 'result') {
      const incoming = extractToolText(data.result);
      const previous = turn.toolResultTextByToolCallId.get(toolCallId) ?? '';
      const isError = Boolean(data.isError);
      const finalContent = incoming.trim() ? incoming : previous;
      const existingResultMessageId = turn.toolResultMessageIdByToolCallId.get(toolCallId);

      if (existingResultMessageId) {
        turn.toolResultTextByToolCallId.set(toolCallId, finalContent);
        this.dispatch(
          updateMessageContent({
            sessionId,
            messageId: existingResultMessageId,
            content: finalContent,
          }),
        );
        this.persistence.onUpdateMessageContent?.(sessionId, existingResultMessageId, finalContent);
        return;
      }

      const resultMessage: CoworkMessage = {
        id: `tool-result-${crypto.randomUUID()}`,
        type: 'tool_result',
        content: finalContent,
        timestamp: Date.now(),
        metadata: {
          toolResult: finalContent,
          toolUseId: toolCallId,
          error: isError ? (finalContent || 'Tool execution failed') : undefined,
          isError,
          isStreaming: false,
          isFinal: true,
        },
      };
      turn.toolResultMessageIdByToolCallId.set(toolCallId, resultMessage.id);
      turn.toolResultTextByToolCallId.set(toolCallId, finalContent);
      this.dispatch(addMessage({ sessionId, message: resultMessage }));
      this.persistence.onAddMessage?.(sessionId, resultMessage);
    }
  }

  private splitAssistantSegmentBeforeTool(turn: ActiveTurn): void {
    if (!turn.assistantMessageId) return;
    const segmentText = turn.currentAssistantSegmentText.trim();
    if (segmentText) {
      turn.committedAssistantText = `${turn.committedAssistantText}${segmentText}`;
    }
    turn.assistantMessageId = null;
    turn.currentAssistantSegmentText = '';
    turn.agentAssistantTextLength = 0;
  }

  private makeAssistantMessage(content: string, streaming: boolean): CoworkMessage {
    return {
      id: `asst-${crypto.randomUUID()}`,
      type: 'assistant',
      content,
      timestamp: Date.now(),
      metadata: { isStreaming: streaming, isFinal: !streaming },
    };
  }

  private handleApprovalRequested(payload: unknown): void {
    if (!isRecord(payload)) return;
    const requestId = typeof payload.id === 'string' ? payload.id.trim() : '';
    const req = payload.request;
    if (!requestId || !isRecord(req)) return;

    const sessionKey = typeof req.sessionKey === 'string' ? req.sessionKey.trim() : '';
    let sessionId = sessionKey ? this.sessionIdBySessionKey.get(sessionKey) ?? null : null;
    if (!sessionId && sessionKey) {
      const parsed = parseManagedSessionKey(sessionKey);
      sessionId = parsed?.sessionId ?? null;
    }
    if (!sessionId) return;

    const command = typeof req.command === 'string' ? req.command : '';

    const permission: CoworkPermissionRequest = {
      sessionId,
      toolName: 'Bash',
      toolInput: {
        command,
        cwd: req.cwd ?? null,
        host: req.host ?? null,
        security: req.security ?? null,
        ask: req.ask ?? null,
        resolvedPath: req.resolvedPath ?? null,
        sessionKey: req.sessionKey ?? null,
        agentId: req.agentId ?? null,
      },
      requestId,
      toolUseId: requestId,
    };

    this.dispatch(enqueuePendingPermission(permission));
  }
}

