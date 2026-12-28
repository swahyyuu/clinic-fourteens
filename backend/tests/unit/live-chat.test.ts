import { describe, expect, it } from 'vitest';
import {
  buildChatMessageAad,
  computeChatFeeIdr,
  isInBreakWindowWib,
  isRegularHoursWib,
  sanitizeChatMessageText,
} from '../../src/modules/live-chat/helpers.js';

describe('Wave 1.5 live-chat helpers', () => {
  it('sanitizes control characters while keeping newlines and tabs', () => {
    expect(sanitizeChatMessageText('  Hello\x00\x07 world\nLine 2\tOK  ')).toBe(
      'Hello world\nLine 2\tOK',
    );
    expect(sanitizeChatMessageText('   \x00\x08   ')).toBe('');
  });

  it('evaluates regular hours (09:00-16:00 WIB) and break window (11:30-13:00 WIB)', () => {
    // 09:00 WIB = 02:00 UTC
    expect(isRegularHoursWib(new Date('2026-12-29T02:00:00Z'))).toBe(true);
    expect(isInBreakWindowWib(new Date('2026-12-29T02:00:00Z'))).toBe(false);

    // 11:30 WIB = 04:30 UTC
    expect(isInBreakWindowWib(new Date('2026-12-29T04:30:00Z'))).toBe(true);
    // 12:59 WIB = 05:59 UTC
    expect(isInBreakWindowWib(new Date('2026-12-29T05:59:00Z'))).toBe(true);
    // 13:00 WIB = 06:00 UTC
    expect(isInBreakWindowWib(new Date('2026-12-29T06:00:00Z'))).toBe(false);

    // 16:00 WIB = 09:00 UTC (outside regular hours -> LEMBUR)
    expect(isRegularHoursWib(new Date('2026-12-29T09:00:00Z'))).toBe(false);
    // 20:00 WIB = 13:00 UTC (outside regular hours -> LEMBUR)
    expect(isRegularHoursWib(new Date('2026-12-29T13:00:00Z'))).toBe(false);
  });

  it('computes exact normal IDR fees without overtime surcharge', () => {
    expect(
      computeChatFeeIdr(
        { generalChatFeeIdr: 85000n, obatKerasChatFeeIdr: 60000n },
        'GENERAL_SPECIALIST',
      ),
    ).toBe(85000n);
    expect(
      computeChatFeeIdr(
        { generalChatFeeIdr: 85000n, obatKerasChatFeeIdr: 60000n },
        'OBAT_KERAS_PRODUCT',
      ),
    ).toBe(60000n);
  });

  it('binds sessionId, messageId, and senderId into deterministic AEAD AAD', () => {
    expect(buildChatMessageAad('s1', 'm1', 'u1')).toBe('chat-msg:s1:m1:u1');
  });
});
