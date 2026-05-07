import { describe, expect, it } from 'vitest';
import { extractGatewayMessageText } from './messageText';

describe('extractGatewayMessageText', () => {
  it('extracts plain text content blocks', () => {
    expect(
      extractGatewayMessageText({
        content: [{ type: 'text', text: 'hello world' }],
      })
    ).toBe('hello world');
  });

  it('skips tool call blocks inside content arrays', () => {
    expect(
      extractGatewayMessageText({
        content: [
          { type: 'text', text: 'First line' },
          { type: 'toolCall', name: 'browser', arguments: { action: 'open' } },
          { type: 'text', text: 'Second line' },
        ],
      })
    ).toBe('First line\nSecond line');
  });

  it('extracts output_text style content blocks', () => {
    expect(
      extractGatewayMessageText({
        content: [{ type: 'output_text', text: 'gemini output' }],
      })
    ).toBe('gemini output');
  });
});
