import { describe, expect, it } from 'vitest';
import {
  AUTOCOMPLETE_MAX_LIMIT,
  AUTOCOMPLETE_MAX_QUERY_LEN,
  accountSearchSuggestQuerySchema,
  doctorSearchSuggestQuerySchema,
  escapeLikePattern,
  opsSearchSuggestQuerySchema,
  publicSearchSuggestQuerySchema,
} from '../src/schemas/index.js';

describe('Wave rc2-2 Search Autocomplete shared schemas & LIKE escaping', () => {
  it('escapes SQL LIKE wildcards and backslashes safely', () => {
    expect(escapeLikePattern('100% pure_test\\foo')).toBe('100\\% pure\\_test\\\\foo');
    expect(escapeLikePattern('paracetamol')).toBe('paracetamol');
  });

  it('validates query length and caps limit at 8', () => {
    expect(AUTOCOMPLETE_MAX_LIMIT).toBe(8);
    expect(AUTOCOMPLETE_MAX_QUERY_LEN).toBe(80);

    expect(publicSearchSuggestQuerySchema.safeParse({ q: 'pa', scope: 'drugs', limit: '6' }).success).toBe(true);
    expect(publicSearchSuggestQuerySchema.safeParse({ q: 'a'.repeat(81) }).success).toBe(false);
    expect(publicSearchSuggestQuerySchema.safeParse({ q: 'pa', limit: '9' }).success).toBe(false);
    expect(publicSearchSuggestQuerySchema.safeParse({ q: '   ' }).success).toBe(false);

    expect(accountSearchSuggestQuerySchema.safeParse({ q: 'ORD', scope: 'orders' }).success).toBe(true);
    expect(doctorSearchSuggestQuerySchema.safeParse({ q: 'para', scope: 'prescriptions' }).success).toBe(true);
    expect(opsSearchSuggestQuerySchema.safeParse({ q: 'LOT', scope: 'batches' }).success).toBe(true);
    expect(opsSearchSuggestQuerySchema.safeParse({ q: 'cat', scope: 'master_data', masterType: 'categories' }).success).toBe(true);
    expect(opsSearchSuggestQuerySchema.safeParse({ q: 'abc', scope: 'unknown_scope' }).success).toBe(false);
  });
});
