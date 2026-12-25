import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatRateLimiter } from '../src/chat.ts';

test('chat rate limiter blocks after five requests and unlocks after one minute', () => {
  let now = 1_000;
  const limit = createChatRateLimiter(() => now);

  for (let i = 0; i < 5; i++) {
    assert.deepEqual(limit('fan-1'), { allowed: true, retryAfterSeconds: 0 });
  }

  assert.deepEqual(limit('fan-1'), { allowed: false, retryAfterSeconds: 60 });
  now += 30_000;
  assert.deepEqual(limit('fan-1'), { allowed: false, retryAfterSeconds: 30 });
  now += 30_000;
  assert.deepEqual(limit('fan-1'), { allowed: true, retryAfterSeconds: 0 });
});

test('chat rate limits are tracked separately for each user', () => {
  let now = 1_000;
  const limit = createChatRateLimiter(() => now);
  for (let i = 0; i < 5; i++) limit('fan-1');
  assert.equal(limit('fan-1').allowed, false);
  assert.equal(limit('fan-2').allowed, true);
});
