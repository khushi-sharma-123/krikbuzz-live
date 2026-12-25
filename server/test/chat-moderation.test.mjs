import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModerationContent } from '../src/chat.ts';

test('chat moderation accepts a permitted cricket message', () => {
  assert.deepEqual(parseModerationContent('{"allowed":true}'), { allowed: true, reason: undefined });
});

test('chat moderation preserves the rejection reason for a blocked message', () => {
  assert.deepEqual(
    parseModerationContent('{"allowed":false,"reason":"Targeted harassment"}'),
    { allowed: false, reason: 'Targeted harassment' },
  );
});

test('chat moderation rejects malformed or ambiguous provider responses', () => {
  assert.throws(() => parseModerationContent('not-json'));
  assert.throws(() => parseModerationContent('{"allowed":"false"}'), /Invalid moderation response/);
});
