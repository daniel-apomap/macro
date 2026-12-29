import assert from 'node:assert/strict';
import { test } from 'node:test';
import { followUpReason } from '../shared/follow-up.ts';

const today = '2027-01-15';
const quote = (more: object = {}) => ({
  status: 'sent' as const,
  validUntil: '2027-01-29',
  views: 0,
  lastViewedAt: null,
  ...more,
});

test('a quote is worth a call near its end and after repeated visits', () => {
  const seen = { views: 2, lastViewedAt: '2027-01-14T10:00:00Z' };
  assert.equal(
    followUpReason(quote({ validUntil: '2027-01-18' }), today),
    'ending'
  );
  assert.equal(followUpReason(quote(seen), today), 'interested');
  assert.equal(followUpReason(quote({ ...seen, views: 1 }), today), undefined);
  assert.equal(
    followUpReason(
      quote({ ...seen, lastViewedAt: '2027-01-10T10:00:00Z' }),
      today
    ),
    undefined
  );
});

test('a decided, expired or unsent quote needs no follow-up', () => {
  for (const more of [
    { validUntil: '2027-01-14' },
    { status: 'draft' as const, validUntil: today },
    { status: 'accepted' as const, validUntil: today },
  ])
    assert.equal(followUpReason(quote(more), today), undefined);
});
